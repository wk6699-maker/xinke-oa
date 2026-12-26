import { describe, expect, it } from 'vitest';
import { inventoryCommand, inventoryView, redactInventory } from '../../server/inventory.mjs';
import { canReadAllocatedInvoice } from '../../server/invoice-access.mjs';

function fixture() {
  return {
    users: [{ id: 'admin', role: '管理员' }, { id: 'reader', role: '操作员', permissionGroupId: 'reader' }],
    permissionGroups: [{ id: 'reader', permissions: ['inventory', 'invoiceLedgerView', 'invoiceLedgerCreate'] }],
    inventory: {
      products: [{ id: 'p', precision: 0 }], categories: [],
      documents: [{ id: 'doc', supplierId: 'supplier', kind: 'purchase', status: 'confirmed', version: 1, lines: ['one', 'two'].map(id => ({ id, productId: 'p', quantity: 10, amount: 10000, invoiceStatus: 'included' })) }],
      balances: [], devices: [], movements: [], refunds: [], operations: {},
    },
  };
}

const allocate = () => ({ type: 'invoice.allocate', operationId: crypto.randomUUID(), data: {
  registryVersion: 1, direction: 'purchase', number: 'N-1', amountMinor: 16000, note: 'Invoice', invoiceType: 'vat13Special', date: '2026-11-21',
  allocations: ['one', 'two'].map(sourceId => ({ sourceType: 'purchaseLine', sourceId, documentId: 'doc', version: 1, amountMinor: 8000, quantityUnits: 8000, quantityPrecision: 3 })),
} });
const legacy = () => ({ type: 'invoice.add', operationId: crypto.randomUUID(), data: { documentId: 'doc', productId: 'p', lineId: 'one', version: 1, quantity: '1', amount: '10', number: 'L-1', note: 'Legacy', date: '2026-11-21' } });

describe('Allocated invoice inventory integration', () => {
  it('deletes only voided allocations with independent permission and retains audit', () => {
    const saved = inventoryCommand(fixture(), 'admin', allocate());
    const activeEntry = inventoryView(saved.payload, 'admin').invoiceEntries[0];
    const deletion = { type: 'invoice.deleteVoided', operationId: 'delete-voided', data: { entryId: activeEntry.id, registryVersion: 3 } };
    expect(() => inventoryCommand(saved.payload, 'admin', deletion)).toThrow('仅已作废');
    const voided = inventoryCommand(saved.payload, 'admin', { type: 'invoice.voidAllocated', operationId: 'void-delete', data: { registryVersion: 2, invoiceId: saved.result.invoice.id, reason: 'Incorrect' } });
    expect(() => inventoryCommand(voided.payload, 'reader', deletion)).toThrow('FORBIDDEN');
    voided.payload.permissionGroups[0].permissions = ['inventory', 'invoiceLedgerView', 'invoiceLedgerDelete'];
    expect(() => inventoryCommand(voided.payload, 'reader', deletion)).toThrow('FORBIDDEN');
    voided.payload.permissionGroups[0].permissions.push('inventoryPurchaseView', 'inventoryCost');
    expect(() => inventoryCommand(voided.payload, 'reader', { ...deletion, data: { ...deletion.data, registryVersion: 2 } })).toThrow('版本');
    const deleted = inventoryCommand(voided.payload, 'reader', deletion);
    expect(inventoryView(JSON.parse(JSON.stringify(deleted.payload)), 'admin').invoiceEntries).toEqual([]);
    expect(deleted.payload.inventory.invoiceRegistry.model.invoices).toEqual([]);
    expect(deleted.payload.inventory.invoiceRegistry.model.allocations).toEqual([]);
    expect(deleted.payload.inventory.invoiceRegistry.audit.at(-1)).toMatchObject({ type: 'invoice.deleteVoided', actorId: 'reader' });
    expect(inventoryCommand(deleted.payload, 'reader', deletion).replay).toBe(true);
  });

  it('deletes an active allocated invoice in one step with void and delete permission and keeps the void audit', () => {
    const saved = inventoryCommand(fixture(), 'admin', allocate());
    const request = { type: 'invoice.deleteAllocated', operationId: 'delete-allocated', data: { registryVersion: 2, invoiceId: saved.result.invoice.id } };
    saved.payload.permissionGroups[0].permissions = ['inventory', 'invoiceLedgerView', 'invoiceLedgerDelete'];
    expect(() => inventoryCommand(saved.payload, 'reader', request)).toThrow('FORBIDDEN');
    saved.payload.permissionGroups[0].permissions = ['inventory', 'invoiceLedgerView', 'invoiceLedgerVoid'];
    expect(() => inventoryCommand(saved.payload, 'reader', request)).toThrow('FORBIDDEN');
    saved.payload.permissionGroups[0].permissions = ['inventory', 'invoiceLedgerView', 'invoiceLedgerVoid', 'invoiceLedgerDelete', 'inventoryPurchaseView', 'inventoryCost'];
    expect(() => inventoryCommand(saved.payload, 'reader', { ...request, data: { ...request.data, registryVersion: 1 } })).toThrow('版本');
    expect(() => inventoryCommand(saved.payload, 'reader', { ...request, data: { ...request.data, invoiceId: 'missing' } })).toThrow('发票主票不存在');
    const deleted = inventoryCommand(saved.payload, 'reader', request);
    expect(deleted.result.invoice).toMatchObject({ status: 'voided', voidedBy: 'reader', voidReason: '删除发票' });
    expect(deleted.payload.inventory.invoiceRegistry.model.invoices).toEqual([]);
    expect(deleted.payload.inventory.invoiceRegistry.model.allocations).toEqual([]);
    expect(deleted.payload.inventory.invoiceRegistry.version).toBe(3);
    expect(deleted.payload.inventory.invoiceRegistry.audit.at(-1)).toMatchObject({ type: 'invoice.deleteAllocated', actorId: 'reader', before: { invoice: { status: 'active' } }, snapshot: { invoice: { status: 'voided' } } });
    expect(inventoryView(JSON.parse(JSON.stringify(deleted.payload)), 'admin').invoiceEntries).toEqual([]);
    expect(inventoryCommand(deleted.payload, 'reader', request).replay).toBe(true);
    const replacement = allocate();
    replacement.data.registryVersion = 3;
    expect(inventoryCommand(deleted.payload, 'admin', replacement).result.invoice.number).toBe('N-1');
  });

  it('refuses one-step delete for an already voided invoice and keeps the void path', () => {
    const saved = inventoryCommand(fixture(), 'admin', allocate());
    const voided = inventoryCommand(saved.payload, 'admin', { type: 'invoice.voidAllocated', operationId: 'void-first', data: { registryVersion: 2, invoiceId: saved.result.invoice.id, reason: 'Incorrect' } });
    expect(() => inventoryCommand(voided.payload, 'admin', { type: 'invoice.deleteAllocated', operationId: 'delete-voided', data: { registryVersion: 3, invoiceId: saved.result.invoice.id } })).toThrow('发票已作废');
  });

  it('deletes voided legacy entries without restoring them from the registry', () => {
    const saved = inventoryCommand(fixture(), 'admin', legacy());
    const voided = inventoryCommand(saved.payload, 'admin', { type: 'invoice.void', operationId: 'legacy-void', data: { entryId: saved.result.id, version: 2, reason: 'Incorrect' } });
    const deleted = inventoryCommand(voided.payload, 'admin', { type: 'invoice.deleteVoided', operationId: 'legacy-delete', data: { entryId: saved.result.id } });
    expect(inventoryView(JSON.parse(JSON.stringify(deleted.payload)), 'admin').invoiceEntries).toEqual([]);
    expect(deleted.payload.inventory.invoiceAudit.at(-1)).toMatchObject({ type: 'invoice.deleteVoided', deleted: true });
  });
  it('edits with independent permission and hides history after source access is revoked', () => {
    const saved = inventoryCommand(fixture(), 'admin', allocate());
    saved.payload.permissionGroups[0].permissions = ['inventory', 'invoiceLedgerView', 'invoiceLedgerEdit', 'inventoryPurchaseView', 'inventoryCost'];
    const request = { type: 'invoice.updateAllocated', operationId: 'edit-integration', data: {
      ...allocate().data, registryVersion: 2, invoiceId: saved.result.invoice.id, invoiceVersion: 1, reason: 'Correction',
    } };
    const updated = inventoryCommand(saved.payload, 'reader', request);
    expect(updated.result.invoice.version).toBe(2);
    expect(inventoryView(updated.payload, 'reader').invoiceHistory).toHaveLength(2);
    expect(inventoryCommand(updated.payload, 'reader', request).replay).toBe(true);
    updated.payload.permissionGroups[0].permissions = ['inventory', 'invoiceLedgerView', 'invoiceLedgerEdit'];
    expect(inventoryView(updated.payload, 'reader').invoiceHistory).toEqual([]);
    expect(() => inventoryCommand(updated.payload, 'reader', request)).toThrow('FORBIDDEN');
    updated.payload.permissionGroups[0].permissions = ['inventory'];
    expect(redactInventory({ invoiceHistory: [{ secret: 'hidden' }] }, updated.payload, 'reader')).toEqual({});
  });
  it('commits and replays without modifying raw history, hides registry internals', () => {
    const request = allocate();
    const original = fixture();
    const saved = inventoryCommand(original, 'admin', request);
    expect(original.inventory).not.toHaveProperty('invoiceRegistry');
    expect(saved.payload.inventory.invoiceEntries || []).toEqual([]);
    const restored = JSON.parse(JSON.stringify(saved.payload));
    expect(inventoryCommand(restored, 'admin', request)).toMatchObject({ replay: true, result: saved.result });
    const view = inventoryView(restored, 'admin');
    expect(view.invoiceEntries).toHaveLength(2);
    expect(view.invoiceRegistryVersion).toBe(2);
    expect(view.invoiceModel.invoices).toHaveLength(1);
    expect(view).not.toHaveProperty('invoiceRegistry');
    expect(redactInventory({ invoiceRegistry: restored.inventory.invoiceRegistry }, restored, 'admin')).toEqual({});
  });

  it('old and new entries share number, amount and quantity limits', () => {
    const saved = inventoryCommand(fixture(), 'admin', allocate());
    const request = legacy();
    expect(() => inventoryCommand(saved.payload, 'admin', { ...request, data: { ...request.data, number: 'N-1' } })).toThrow('发票号码已登记');
    expect(() => inventoryCommand(saved.payload, 'admin', { ...request, data: { ...request.data, amount: '30' } })).toThrow('累计发票金额');
    expect(() => inventoryCommand(saved.payload, 'admin', { ...request, data: { ...request.data, quantity: '3' } })).toThrow('累计发票数量');
    const combined = inventoryCommand(saved.payload, 'admin', request);
    expect(combined.payload.inventory.invoiceRegistry.version).toBe(3);
    expect(inventoryView(combined.payload, 'admin').invoiceEntries).toHaveLength(3);
    expect(combined.payload.inventory.invoiceRegistry.model.invoices).toHaveLength(2);
    const next = allocate();
    next.data.registryVersion = 3;
    next.data.number = 'N-2';
    next.data.allocations.forEach(item => { item.version = 2; });
    expect(() => inventoryCommand(combined.payload, 'admin', next)).toThrow('不能超过业务金额');
  });

  it('source authorization applies to viewing, downloads and replay', () => {
    const command = allocate();
    const saved = inventoryCommand(fixture(), 'admin', command);
    const view = inventoryView(saved.payload, 'reader');
    expect(view.invoiceEntries).toEqual([]);
    expect(view.invoiceModel.invoices).toEqual([]);
    expect(canReadAllocatedInvoice(saved.payload.inventory, saved.result.invoice.id, key => key !== 'inventoryCost')).toBe(false);
    expect(canReadAllocatedInvoice(saved.payload.inventory, saved.result.invoice.id, () => true)).toBe(true);
    saved.payload.users[0].role = '操作员';
    saved.payload.users[0].permissionGroupId = 'reader';
    expect(() => inventoryCommand(saved.payload, 'admin', command)).toThrow('FORBIDDEN');
  });

  it('void retains audit, releases all allocations, reauthorizes without create permission', () => {
    const saved = inventoryCommand(fixture(), 'admin', allocate());
    const request = { type: 'invoice.voidAllocated', operationId: 'void', data: { registryVersion: 2, invoiceId: saved.result.invoice.id, reason: 'Correction' } };
    const voided = inventoryCommand(saved.payload, 'admin', request);
    const view = inventoryView(voided.payload, 'admin');
    expect(view.invoiceEntries.every(item => item.voidedAt && item.voidReason === 'Correction')).toBe(true);
    expect(voided.payload.inventory.invoiceRegistry.audit).toHaveLength(2);
    expect(inventoryCommand(voided.payload, 'admin', request).replay).toBe(true);
    const replacement = allocate();
    replacement.data.registryVersion = 3;
    expect(inventoryCommand(voided.payload, 'admin', replacement).result.invoice.number).toBe('N-1');
  });

  it('blocks reversal while any allocated master is active', () => {
    const saved = inventoryCommand(fixture(), 'admin', allocate());
    expect(() => inventoryCommand(saved.payload, 'admin', { type: 'document.reverse', operationId: 'reverse', data: { id: 'doc', version: 1 } })).toThrow('先作废发票');
  });
});
