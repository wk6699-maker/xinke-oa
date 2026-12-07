import { describe, expect, it } from 'vitest';
import { invoiceMinorUnits, invoiceQuantityUnits, invoiceRequirement, legacyInvoiceModel, invoiceModelTotals, invoiceSourceProgress, invoiceSourceQuantityProgress } from '../../shared/invoice-model.mjs';

const entry = (id = 'i1') => ({ id, kind: 'purchase', documentId: 'd1', productId: 'p1', amount: 0.3, quantity: 1, attachments: [], createdBy: '', number: 'N', date: '2026-11-20' });
const inventory = () => ({ invoiceEntries: [entry()], documents: [{ id: 'd1', kind: 'purchase', status: 'confirmed', lines: [{ id: 'l1', productId: 'p1' }] }] });

describe('versioned invoice read model', () => {
  it('keeps unknown requirements separate from registration and legacy ticket types', () => {
    expect(invoiceRequirement()).toEqual({ status: 'unknown', invoiceType: null });
    expect(invoiceRequirement('excluded').status).toBe('notRequired');
    expect(invoiceRequirement('included')).toEqual({ status: 'required', invoiceType: null });
    expect(invoiceRequirement('vat9Special')).toEqual({ status: 'required', invoiceType: 'vat9Special' });
    expect(invoiceRequirement({ status: 'required', invoiceType: 'vat1General' })).toEqual({ status: 'required', invoiceType: 'vat1General' });
  });

  it('uses exact cents and rejects invalid precision, signs and unsafe integers', () => {
    expect(invoiceMinorUnits('100.01')).toBe(10001);
    expect(invoiceMinorUnits(0.3)).toBe(30);
    for (const value of ['1.001', '-1', 'NaN', '', '1e2', '9007199254740991']) expect(() => invoiceMinorUnits(value)).toThrow();
    expect(invoiceMinorUnits('90071992547409.91')).toBe(Number.MAX_SAFE_INTEGER);
    expect(() => invoiceMinorUnits('90071992547409.92')).toThrow();
  });

  it('uses product precision for exact quantities without floating-point accumulation', () => {
    expect(invoiceQuantityUnits('12', 0)).toBe(12);
    expect(invoiceQuantityUnits('1.234', 3)).toBe(1234);
    expect(invoiceQuantityUnits(0.1, 1) + invoiceQuantityUnits(0.2, 1)).toBe(3);
    for (const [value, precision] of [['1.0', 0], ['1.2345', 3], ['-1', 2], ['1e3', 3], ['1', 4], ['1', -1]]) expect(() => invoiceQuantityUnits(value, precision)).toThrow();
  });

  it('keeps missing historical quantities unknown and ignores voided quantities', () => {
    const model = legacyInvoiceModel(inventory());
    const source = { sourceType: 'purchaseLine', sourceId: 'l1', documentId: 'd1' };
    expect(invoiceSourceQuantityProgress(model, source, 3, 1)).toMatchObject({ status: 'unknown', remainingUnits: null, unknownAllocations: 1 });
    model.allocations[0] = { ...model.allocations[0], quantityUnits: 1, quantityPrecision: 1 };
    expect(invoiceSourceQuantityProgress(model, source, 3, 1)).toMatchObject({ status: 'partial', remainingUnits: 2 });
    model.allocations.push({ ...model.allocations[0], id: 'a2', quantityUnits: 2 });
    expect(invoiceSourceQuantityProgress(model, source, 3, 1)).toMatchObject({ status: 'registered', registeredUnits: 3 });
    expect(invoiceSourceQuantityProgress(model, source, 2, 1).excessUnits).toBe(1);
    model.invoices[0].status = 'voided';
    expect(invoiceSourceQuantityProgress(model, source, 3, 1)).toMatchObject({ status: 'pending', registeredUnits: 0 });
  });

  it('rejects mixed quantity precision, unsafe sums and orphan allocations', () => {
    const model = legacyInvoiceModel(inventory());
    const source = { sourceType: 'purchaseLine', sourceId: 'l1', documentId: 'd1' };
    model.allocations[0] = { ...model.allocations[0], quantityUnits: 1, quantityPrecision: 2 };
    expect(() => invoiceSourceQuantityProgress(model, source, 3, 1)).toThrow();
    model.allocations[0].quantityUnits = Number.MAX_SAFE_INTEGER;
    model.allocations.push({ ...model.allocations[0], id: 'a2', quantityUnits: 1 });
    expect(() => invoiceSourceQuantityProgress(model, source, 3, 2)).toThrow();
    model.allocations[0].invoiceId = 'missing';
    expect(() => invoiceSourceQuantityProgress(model, source, 3, 2)).toThrow('no invoice');
  });

  it('projects deterministically without mutating history, attachments or operator fields', () => {
    const original = inventory();
    const snapshot = structuredClone(original);
    const model = legacyInvoiceModel(original);
    expect(legacyInvoiceModel(original)).toEqual(model);
    expect(original).toEqual(snapshot);
    expect(model.invoices[0]).toMatchObject({ id: 'i1', amountMinor: 30, createdBy: '' });
    expect(model.allocations[0]).toMatchObject({ invoiceId: 'i1', sourceId: 'l1', amountMinor: 30 });
    model.invoices[0].attachments.push({ id: 'test' });
    expect(original).toEqual(snapshot);
  });

  it('does not guess repeated product lines or invent legacy line IDs', () => {
    const state = inventory();
    state.documents[0].lines.push({ id: 'l2', productId: 'p1' });
    expect(legacyInvoiceModel(state)).toMatchObject({ allocations: [], issues: [{ code: 'ambiguousLine' }] });
    expect(legacyInvoiceModel({ ...state, invoiceEntries: [{ ...entry(), lineId: 'l2' }] }).allocations[0].sourceId).toBe('l2');
    delete state.documents[0].lines[0].id;
    state.documents[0].lines.pop();
    expect(legacyInvoiceModel(state)).toMatchObject({ allocations: [], issues: [{ code: 'missingLineIdentity' }] });
  });

  it('retains invoice facts when sources disappear or are reversed', () => {
    const state = inventory();
    state.documents[0].status = 'reversed';
    const model = legacyInvoiceModel(state);
    expect(model.issues[0].code).toBe('sourceUnavailable');
    expect(invoiceModelTotals(model).purchaseMinor).toBe(30);
    expect(model.allocations).toEqual([]);
  });

  it('does not resolve duplicate document or explicit line identities arbitrarily', () => {
    const state = inventory();
    state.documents.push(structuredClone(state.documents[0]));
    expect(legacyInvoiceModel(state).allocations).toEqual([]);
    state.documents.pop();
    state.documents[0].lines.push(structuredClone(state.documents[0].lines[0]));
    expect(legacyInvoiceModel({ ...state, invoiceEntries: [{ ...entry(), lineId: 'l1' }] }).allocations).toEqual([]);
  });

  it('isolates legacy line IDs that repeat across different documents', () => {
    const state = inventory();
    state.documents.push({ ...structuredClone(state.documents[0]), id: 'd2' });
    state.invoiceEntries.push({ ...entry('i2'), documentId: 'd2', amount: 1 });
    const model = legacyInvoiceModel(state);
    expect(invoiceSourceProgress(model, { sourceType: 'purchaseLine', sourceId: 'l1', documentId: 'd1' }, 'required', 30).registeredMinor).toBe(30);
    expect(invoiceSourceProgress(model, { sourceType: 'purchaseLine', sourceId: 'l1', documentId: 'd2' }, 'required', 100).registeredMinor).toBe(100);
    expect(() => invoiceSourceProgress(model, { sourceType: 'purchaseLine', sourceId: 'l1' }, 'required', 30)).toThrow('document identity');
  });

  it('combines multiple invoices on one source without counting a split master twice', () => {
    const model = legacyInvoiceModel({ ...inventory(), invoiceEntries: [entry(), entry('i2')] });
    expect(invoiceSourceProgress(model, { sourceType: 'purchaseLine', sourceId: 'l1', documentId: 'd1' }, 'required', 60).registeredMinor).toBe(60);
    model.allocations = [
      { id: 'a1', invoiceId: 'i1', sourceType: 'cost', sourceId: 'c1', amountMinor: 10 },
      { id: 'a2', invoiceId: 'i1', sourceType: 'cost', sourceId: 'c2', amountMinor: 20 },
    ];
    expect(invoiceModelTotals(model).purchaseMinor).toBe(60);
    expect(invoiceSourceProgress(model, { sourceType: 'cost', sourceId: 'c1' }, 'required', 10).status).toBe('registered');
    expect(invoiceSourceProgress(model, { sourceType: 'cost', sourceId: 'c2' }, 'required', 20).status).toBe('registered');
    model.allocations.push({ ...model.allocations[0] });
    expect(() => invoiceSourceProgress(model, { sourceType: 'cost', sourceId: 'c1' }, 'required', 10)).toThrow('Duplicate allocation');
  });

  it('counts a master once regardless of allocation count; standalone is a subset', () => {
    const model = legacyInvoiceModel({ ...inventory(), invoiceEntries: [entry(), { ...entry('i2'), standalone: true, amount: 0.1 }, { ...entry('i3'), kind: 'dispatch', standalone: true, amount: 2 }, { ...entry('i4'), voidedAt: '2026-11-20', amount: 99 }] });
    model.allocations.push({ id: 'a2', invoiceId: 'i1', sourceType: 'cost', sourceId: 'c2', amountMinor: 10 });
    expect(invoiceModelTotals(model)).toEqual({ purchaseMinor: 40, customerMinor: 200, standalonePurchaseMinor: 10, standaloneCustomerMinor: 200 });
  });

  it('separates each cost, partial registration and voided allocations from requirement', () => {
    const model = legacyInvoiceModel(inventory());
    model.allocations = [{ id: 'a1', invoiceId: 'i1', sourceType: 'cost', sourceId: 'cost2', amountMinor: 30 }];
    expect(invoiceSourceProgress(model, { sourceType: 'cost', sourceId: 'cost1' }, undefined, 100)).toMatchObject({ status: 'pending', registeredMinor: 0 });
    expect(invoiceSourceProgress(model, { sourceType: 'cost', sourceId: 'cost2' }, undefined, 100)).toMatchObject({ status: 'partial', remainingMinor: 70, requirement: { status: 'unknown' } });
    expect(invoiceSourceProgress(model, { sourceType: 'cost', sourceId: 'cost2' }, 'required', 30).status).toBe('registered');
    expect(invoiceSourceProgress(model, { sourceType: 'cost', sourceId: 'cost2' }, 'required', 20).excessMinor).toBe(10);
    model.invoices[0].status = 'voided';
    expect(invoiceSourceProgress(model, { sourceType: 'cost', sourceId: 'cost2' }, 'required', 30).status).toBe('pending');
  });

  it('flags corrupt legacy amounts/identities instead of silently combining them', () => {
    const model = legacyInvoiceModel({ invoiceEntries: [entry(), entry(), { ...entry('bad'), amount: -1 }] });
    expect(model.invoices).toHaveLength(1);
    expect(model.issues.map(issue => issue.code)).toContain('invalidIdentity');
    expect(model.issues.map(issue => issue.code)).toContain('invalidAmount');
  });
});
