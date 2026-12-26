import { describe, expect, it, vi } from 'vitest';
import { bootstrapInvoiceRegistry, registerAllocatedInvoice, updateAllocatedInvoice, voidAllocatedInvoice } from '../../server/invoice-registry.mjs';

function fixture() {
  const inventory = {
    products: [{ id: 'product', precision: 0 }], invoiceEntries: [],
    documents: [{ id: 'doc', kind: 'purchase', status: 'confirmed', version: 3, supplierId: 'supplier', lines: ['one', 'two'].map(id => ({ id, productId: 'product', amount: 10000, quantity: 10, invoiceStatus: 'included' })) }],
  };
  const command = { operationId: 'op', version: 1, data: {
    direction: 'purchase', number: ' INV-1 ', amountMinor: 15000,
    date: '2026-11-21', invoiceType: 'vat13Special', note: 'Invoice information',
    allocations: ['one', 'two'].map(sourceId => ({ sourceType: 'purchaseLine', sourceId, documentId: 'doc', version: 3, amountMinor: 7500, quantityUnits: 5000, quantityPrecision: 3 })),
  } };
  return { inventory, command, helpers: { requirePermission: vi.fn() } };
}

describe('Versioned invoice registry candidate transitions', () => {
  it('corrects the master and allocations with before/after audit, exact retry and independent permission', () => {
    const { inventory, command, helpers } = fixture();
    const saved = registerAllocatedInvoice(inventory, 'actor', command, helpers);
    const input = structuredClone(saved.inventory);
    const request = { operationId: 'edit', version: 2, data: { ...command.data, invoiceId: saved.result.invoice.id, invoiceVersion: 1, reason: 'Correct amount', amountMinor: 12000, allocations: command.data.allocations.map(item => ({ ...item, amountMinor: 6000 })) } };
    const editHelpers = { requirePermission: permission => { if (permission === 'invoiceLedgerCreate') throw new Error('FORBIDDEN'); } };
    const updated = updateAllocatedInvoice(input, 'editor', request, editHelpers);
    expect(input).toEqual(saved.inventory);
    expect(updated.result.invoice).toMatchObject({ id: saved.result.invoice.id, version: 2, amountMinor: 12000, createdBy: 'actor', updatedBy: 'editor' });
    expect(updated.result.allocations.map(item => item.id)).toEqual(saved.result.allocations.map(item => item.id));
    expect(updated.inventory.invoiceRegistry.audit.at(-1)).toMatchObject({ actorId: 'editor', reason: 'Correct amount', before: { invoice: { amountMinor: 15000 } }, snapshot: { invoice: { amountMinor: 12000 } } });
    expect(updateAllocatedInvoice(JSON.parse(JSON.stringify(updated.inventory)), 'editor', request, editHelpers).replay).toBe(true);
    expect(() => updateAllocatedInvoice(updated.inventory, 'editor', { ...request, data: { ...request.data, reason: 'different' } }, editHelpers)).toThrow('不同请求');
    expect(() => updateAllocatedInvoice(updated.inventory, 'editor', request, { requirePermission: permission => { if (permission === 'invoiceLedgerEdit') throw new Error('FORBIDDEN'); } })).toThrow('FORBIDDEN');
    expect(() => updateAllocatedInvoice(updated.inventory, 'editor', request, { requirePermission: permission => { if (permission === 'inventoryCost') throw new Error('FORBIDDEN'); } })).toThrow('FORBIDDEN');
  });

  it('rejects invalid corrections atomically and excludes only the edited invoice from limits', () => {
    const { inventory, command, helpers } = fixture();
    const saved = registerAllocatedInvoice(inventory, 'actor', command, helpers);
    const before = structuredClone(saved.inventory);
    const request = { operationId: 'edit', version: 2, data: { ...command.data, invoiceId: saved.result.invoice.id, invoiceVersion: 1, reason: 'Correction' } };
    // 票 27：更正原因不再必填，空原因可以通过校验（其余非法输入仍须拒绝）。
    for (const data of [{ invoiceVersion: 2 }, { amountMinor: 25000, allocations: command.data.allocations.map(item => ({ ...item, amountMinor: 12500 })) }, { date: '2026-02-30' }]) {
      expect(() => updateAllocatedInvoice(saved.inventory, 'actor', { ...request, data: { ...request.data, ...data } }, helpers)).toThrow();
      expect(saved.inventory).toEqual(before);
    }
    const noReason = updateAllocatedInvoice(saved.inventory, 'actor', { ...request, operationId: 'edit-no-reason', data: { ...request.data, reason: '' } }, helpers);
    expect(noReason.result.invoice.version).toBe(2);
    expect(() => updateAllocatedInvoice(saved.inventory, 'actor', { ...request, version: 1 }, helpers)).toThrow('版本已变化');
    const second = registerAllocatedInvoice(saved.inventory, 'actor', { ...command, operationId: 'second', version: 2, data: { ...command.data, number: 'INV-2', amountMinor: 5000, allocations: command.data.allocations.map(item => ({ ...item, amountMinor: 2500, quantityUnits: 1000 })) } }, helpers);
    expect(() => updateAllocatedInvoice(second.inventory, 'actor', { ...request, version: 3, data: { ...request.data, number: 'INV-2' } }, helpers)).toThrow('已登记');
    expect(() => updateAllocatedInvoice(second.inventory, 'actor', { ...request, version: 3, data: { ...request.data, amountMinor: 18000, allocations: command.data.allocations.map(item => ({ ...item, amountMinor: 9000 })) } }, helpers)).toThrow('不能超过业务金额');
  });
  it('voids a whole master atomically, retains allocations and permits number reuse', () => {
    const { inventory, command, helpers } = fixture();
    const saved = registerAllocatedInvoice(inventory, 'actor', command, helpers);
    const request = { operationId: 'void', version: 2, data: { invoiceId: saved.result.invoice.id, reason: 'Correction' } };
    const voidHelpers = { requirePermission: permission => { if (permission === 'invoiceLedgerCreate') throw new Error('FORBIDDEN'); } };
    const voided = voidAllocatedInvoice(saved.inventory, 'actor', request, voidHelpers);
    expect(saved.inventory.invoiceRegistry.model.invoices[0].status).toBe('active');
    expect(voided.result.invoice).toMatchObject({ status: 'voided', voidedBy: 'actor', voidReason: 'Correction', version: 2 });
    expect(voided.inventory.invoiceRegistry.model.allocations).toHaveLength(2);
    expect(voided.inventory.invoiceRegistry.audit).toHaveLength(2);
    expect(voidAllocatedInvoice(JSON.parse(JSON.stringify(voided.inventory)), 'actor', request, voidHelpers).replay).toBe(true);
    expect(() => voidAllocatedInvoice(voided.inventory, 'actor', request, { requirePermission: () => { throw new Error('FORBIDDEN'); } })).toThrow('FORBIDDEN');
    expect(registerAllocatedInvoice(voided.inventory, 'actor', { ...command, operationId: 'replacement', version: 3 }, helpers).result.invoice.number).toBe('INV-1');
  });

  it('rejects void failures without changing state', () => {
    const { inventory, command, helpers } = fixture();
    const saved = registerAllocatedInvoice(inventory, 'actor', command, helpers);
    const before = structuredClone(saved.inventory);
    const request = { operationId: 'void', version: 2, data: { invoiceId: saved.result.invoice.id, reason: '' } };
    expect(() => voidAllocatedInvoice(saved.inventory, 'actor', request, helpers)).toThrow('作废原因');
    expect(() => voidAllocatedInvoice(saved.inventory, 'actor', { ...request, version: 1 }, helpers)).toThrow('版本已变化');
    expect(saved.inventory).toEqual(before);
  });
  it('bootstraps without changing original history', () => {
    const { inventory } = fixture();
    const before = structuredClone(inventory);
    const store = bootstrapInvoiceRegistry(inventory);
    expect(store).toMatchObject({ schemaVersion: 1, version: 1, legacyEntries: [], operations: {}, audit: [] });
    expect(inventory).toEqual(before);
    expect(() => bootstrapInvoiceRegistry({ ...inventory, invoiceRegistry: store })).toThrow();
  });

  it('creates one main invoice with two allocations and one audit atomically', () => {
    const { inventory, command, helpers } = fixture();
    const before = structuredClone(inventory);
    const saved = registerAllocatedInvoice(inventory, 'actor', command, helpers);
    expect(saved.replay).toBe(false);
    expect(saved.result).toMatchObject({ version: 2, invoice: { number: 'INV-1', amountMinor: 15000, createdBy: 'actor' } });
    expect(saved.inventory.invoiceRegistry.model.invoices).toHaveLength(1);
    expect(saved.inventory.invoiceRegistry.model.allocations).toHaveLength(2);
    expect(saved.inventory.invoiceRegistry.audit).toHaveLength(1);
    expect(saved.result.allocations.every(item => item.invoiceId === saved.result.invoice.id)).toBe(true);
    expect(saved.inventory.invoiceEntries).toEqual([]);
    expect(inventory).toEqual(before);
  });

  it('replays after serialization without duplicate records', () => {
    const { inventory, command, helpers } = fixture();
    const first = registerAllocatedInvoice(inventory, 'actor', command, helpers);
    const restored = JSON.parse(JSON.stringify(first.inventory));
    restored.documents[0].version++;
    const retry = registerAllocatedInvoice(restored, 'actor', command, helpers);
    expect(retry.replay).toBe(true);
    expect(retry.result).toEqual(first.result);
    expect(retry.inventory).toBe(restored);
    expect(restored.invoiceRegistry.audit).toHaveLength(1);
    expect(() => registerAllocatedInvoice(restored, 'other', command, helpers)).toThrow('不同请求');
    expect(() => registerAllocatedInvoice(restored, 'actor', { ...command, data: { ...command.data, note: 'changed' } }, helpers)).toThrow('不同请求');
  });

  it('reauthorizes replay when source access was revoked', () => {
    const { inventory, command, helpers } = fixture();
    const first = registerAllocatedInvoice(inventory, 'actor', command, helpers);
    expect(() => registerAllocatedInvoice(first.inventory, 'actor', command, { requirePermission: permission => { if (permission === 'inventoryCost') throw new Error('FORBIDDEN'); } })).toThrow('FORBIDDEN');
  });

  it('rejects stale store and source versions without mutation', () => {
    const { inventory, command, helpers } = fixture();
    const before = structuredClone(inventory);
    expect(() => registerAllocatedInvoice(inventory, 'actor', { ...command, version: 2 }, helpers)).toThrow('版本已变化');
    command.data.allocations[1].version = 2;
    expect(() => registerAllocatedInvoice(inventory, 'actor', command, helpers)).toThrow();
    expect(inventory).toEqual(before);
  });

  it('blocks legacy history drift rather than replacing it', () => {
    const { inventory, command, helpers } = fixture();
    const first = registerAllocatedInvoice(inventory, 'actor', command, helpers);
    first.inventory.invoiceEntries.push({ id: 'new-legacy-entry' });
    expect(() => registerAllocatedInvoice(first.inventory, 'actor', command, helpers)).toThrow('旧发票登记已变化');
  });

  it('enforces cumulative limits across newly registered allocations', () => {
    const { inventory, command, helpers } = fixture();
    const first = registerAllocatedInvoice(inventory, 'actor', command, helpers);
    const next = { ...command, operationId: 'next', version: 2, data: { ...command.data, number: 'INV-2' } };
    expect(() => registerAllocatedInvoice(first.inventory, 'actor', next, helpers)).toThrow('不能超过业务金额');
    expect(first.inventory.invoiceRegistry.audit).toHaveLength(1);
  });

  it('validates metadata and attachment checks before any state change', () => {
    const { inventory, command, helpers } = fixture();
    for (const invalid of [{ date: '2026-02-30' }, { note: '' }, { invoiceType: 'missing' }, { attachments: 'bad' }]) {
      expect(() => registerAllocatedInvoice(inventory, 'actor', { ...command, data: { ...command.data, ...invalid } }, helpers)).toThrow();
    }
    const withFiles = { ...command, data: { ...command.data, attachments: [{ id: 'file' }] } };
    expect(() => registerAllocatedInvoice(inventory, 'actor', withFiles, helpers)).toThrow('附件校验');
    expect(() => registerAllocatedInvoice(inventory, 'actor', withFiles, { ...helpers, paymentAttachments: () => { throw new Error('invalid file'); } })).toThrow('invalid file');
    expect(inventory).not.toHaveProperty('invoiceRegistry');
  });

  it('handles prototype-like operation identifiers without changing prototypes', () => {
    const { inventory, command, helpers } = fixture();
    command.operationId = '__proto__';
    const first = registerAllocatedInvoice(inventory, 'actor', command, helpers);
    const restored = JSON.parse(JSON.stringify(first.inventory));
    expect(Object.hasOwn(restored.invoiceRegistry.operations, '__proto__')).toBe(true);
    expect(registerAllocatedInvoice(restored, 'actor', command, helpers).replay).toBe(true);
  });

  it('preserves malformed history for verification and blocks new registrations', () => {
    const { inventory, command, helpers } = fixture();
    const history = [{ id: 'bad', amount: 'invalid', kind: 'purchase', number: '' }];
    const state = { ...inventory, invoiceEntries: history };
    const before = structuredClone(state);
    const store = bootstrapInvoiceRegistry(state);
    expect(store.legacyEntries).toEqual(history);
    expect(store.model.issues.length).toBeGreaterThan(0);
    expect(() => registerAllocatedInvoice(state, 'actor', command, helpers)).toThrow('待核实');
    expect(state).toEqual(before);
  });

  it('retains voided records without occupying number or allocation limits', () => {
    const { inventory, command, helpers } = fixture();
    const history = [{ id: 'old', number: 'INV-1', amount: 100, quantity: 10, kind: 'purchase', documentId: 'doc', productId: 'product', lineId: 'one', voidedAt: '2026-11-20' }];
    const state = { ...inventory, invoiceEntries: history };
    const store = bootstrapInvoiceRegistry(state);
    expect(store.model.allocations[0]).toMatchObject({ quantityUnits: 10000, quantityPrecision: 3 });
    const saved = registerAllocatedInvoice(state, 'actor', command, helpers);
    expect(saved.inventory.invoiceRegistry.model.invoices).toHaveLength(2);
    expect(saved.inventory.invoiceRegistry.legacyEntries).toEqual(history);
    expect(saved.inventory.invoiceEntries).toEqual(history);
  });

  it('rejects malformed store and exhausted version counters', () => {
    const { inventory, command, helpers } = fixture();
    const store = bootstrapInvoiceRegistry(inventory);
    expect(() => registerAllocatedInvoice({ ...inventory, invoiceRegistry: { ...store, operations: null } }, 'actor', command, helpers)).toThrow('结构异常');
    expect(() => registerAllocatedInvoice({ ...inventory, invoiceRegistry: { ...store, legacyEntries: null } }, 'actor', command, helpers)).toThrow('结构异常');
    expect(() => registerAllocatedInvoice({ ...inventory, invoiceRegistry: { ...store, version: Number.MAX_SAFE_INTEGER } }, 'actor', { ...command, version: Number.MAX_SAFE_INTEGER }, helpers)).toThrow('上限');
  });

  it('rejects corrupt or exhausted master versions before voiding', () => {
    const { inventory, command, helpers } = fixture();
    const saved = registerAllocatedInvoice(inventory, 'actor', command, helpers);
    for (const version of [undefined, NaN, 0, Number.MAX_SAFE_INTEGER]) {
      const state = structuredClone(saved.inventory);
      state.invoiceRegistry.model.invoices[0].version = version;
      const before = structuredClone(state);
      expect(() => voidAllocatedInvoice(state, 'actor', { operationId: 'void', version: 2, data: { invoiceId: saved.result.invoice.id, reason: 'Correction' } }, helpers)).toThrow('发票版本');
      expect(state).toEqual(before);
    }
  });
});
