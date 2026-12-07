import { describe, expect, it } from 'vitest';
import { auditInvoiceAllocations } from '../../shared/invoice-model.mjs';

const model = () => ({
  schemaVersion: 2 as const,
  invoices: [{ id: 'i1', direction: 'purchase' as const, amountMinor: 100, status: 'active' as const }],
  allocations: [{ id: 'a1', invoiceId: 'i1', sourceType: 'cost' as const, sourceId: 'c1', amountMinor: 40 }],
  issues: [],
});

describe('invoice allocation audit', () => {
  it('reports exact unallocated balance without mutating records', () => {
    const data = model();
    const original = structuredClone(data);
    expect(auditInvoiceAllocations(data)).toEqual({ issues: [], balances: [{ invoiceId: 'i1', status: 'active', allocatedMinor: '40', remainingMinor: '60' }] });
    expect(data).toEqual(original);
  });

  it('detects overallocation using exact arithmetic even beyond safe integer totals', () => {
    const data = model();
    data.invoices[0].amountMinor = Number.MAX_SAFE_INTEGER;
    data.allocations[0].amountMinor = Number.MAX_SAFE_INTEGER;
    data.allocations.push({ ...data.allocations[0], id: 'a2', amountMinor: 2 });
    expect(auditInvoiceAllocations(data)).toEqual({ issues: [{ code: 'invoiceOverallocated', id: 'i1' }], balances: [{ invoiceId: 'i1', status: 'active', allocatedMinor: '9007199254740993', remainingMinor: '-2' }] });
  });

  it('retains voided allocations as history without an active balance', () => {
    const data = model();
    const voided = { ...data, invoices: [{ ...data.invoices[0], status: 'voided' as const }] };
    expect(auditInvoiceAllocations(voided).balances).toEqual([{ invoiceId: 'i1', status: 'voided', allocatedMinor: '40', remainingMinor: null }]);
  });

  it('reports invalid and duplicate identities and orphan allocations', () => {
    const data = model();
    data.invoices.push({ ...data.invoices[0] }, { ...data.invoices[0], id: ' ' });
    data.allocations.push({ ...data.allocations[0] }, { ...data.allocations[0], id: '', invoiceId: 'missing' });
    expect(auditInvoiceAllocations(data)).toMatchObject({ issues: expect.arrayContaining([
      { code: 'duplicateInvoiceId', id: 'i1' }, { code: 'invalidInvoiceId', id: null },
      { code: 'duplicateAllocationId', id: 'a1' }, { code: 'invalidAllocationId', id: null }, { code: 'orphanAllocation', id: null },
    ]), balances: [] });
  });

  it('does not report a balance when allocation amounts or identities are unreliable', () => {
    const data = model();
    data.allocations[0].amountMinor = -1;
    expect(auditInvoiceAllocations(data)).toEqual({ issues: [{ code: 'invalidAllocationAmount', id: 'a1' }], balances: [] });
    data.invoices[0].amountMinor = NaN;
    expect(auditInvoiceAllocations(data).issues).toContainEqual({ code: 'invalidInvoiceAmount', id: 'i1' });
  });
});
