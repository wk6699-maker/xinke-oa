import { describe, expect, it } from 'vitest';
import { prepareCustomerInvoiceSources, resolveCustomerInvoiceSource } from '../../server/customer-invoice-sources.mjs';

describe('Manual invoice source versions and mutation guards', () => {
  const fee = () => ({ id: 'fee', clientId: 'client', docId: 'document', fee: 100, invoiceRequirement: { status: 'required' } });
  it('stamps new or changed sources and ignores client supplied versions', () => {
    const next = { records: [{ ...fee(), invoiceSourceVersion: 999 }] };
    prepareCustomerInvoiceSources({}, next);
    expect(next.records[0].invoiceSourceVersion).toBe(1);
    const changed = { records: [{ ...next.records[0], fee: 120, invoiceSourceVersion: 999 }] };
    prepareCustomerInvoiceSources(next, changed);
    expect(changed.records[0].invoiceSourceVersion).toBe(2);
  });

  it('preserves untouched historical records without inventing a version', () => {
    const current = { records: [fee()] };
    const next = { records: [{ ...fee(), note: 'Changed note', invoiceSourceVersion: 99 }] };
    prepareCustomerInvoiceSources(current, next);
    expect(next.records[0]).not.toHaveProperty('invoiceSourceVersion');
  });

  it('prevents deletion, reassignment, cancellation and reduction below active allocations', () => {
    const current = { records: [fee()], inventory: { invoiceRegistry: { model: { invoices: [{ id: 'invoice', status: 'active' }], allocations: [{ invoiceId: 'invoice', sourceType: 'fee', sourceId: 'fee', amountMinor: 8000 }] } } } };
    for (const records of [[], [{ ...fee(), clientId: 'other' }], [{ ...fee(), reversed: true }], [{ ...fee(), invoiceRequirement: { status: 'notRequired' } }], [{ ...fee(), fee: 79 }]]) {
      expect(() => prepareCustomerInvoiceSources(current, { records })).toThrow();
    }
    const next = { records: [{ ...fee(), fee: 80 }] };
    prepareCustomerInvoiceSources(current, next);
    expect(next.records[0].invoiceSourceVersion).toBe(1);
    current.inventory.invoiceRegistry.model.invoices[0].status = 'voided';
    expect(() => prepareCustomerInvoiceSources(current, { records: [] })).not.toThrow();
  });

  it('versions individual costs independently and rejects ambiguous IDs and invalid requirements', () => {
    const cost = { id: 'cost', amount: 10, clientId: 'client', docId: 'document', invoiceSourceVersion: 3 };
    const next = { costs: [{ ...cost, amount: 12 }, { ...cost, id: 'second' }] };
    prepareCustomerInvoiceSources({ costs: [cost] }, next);
    expect(next.costs.map(item => item.invoiceSourceVersion)).toEqual([4, 1]);
    expect(() => prepareCustomerInvoiceSources({}, { costs: [cost, cost] })).toThrow('身份不唯一');
    expect(() => prepareCustomerInvoiceSources({}, { records: [{ ...fee(), invoiceRequirement: { status: 'required', invoiceType: 'bad' } }] })).toThrow('票种不正确');
  });

  it('requires an explicit stable supplier for newly enabled manual cost invoices', () => {
    const cost = { id: 'cost', amount: 10, supplier: 'Same name', invoiceRequirement: { status: 'required' } };
    expect(() => prepareCustomerInvoiceSources({}, { costs: [cost] })).toThrow('有效的收票供应商');
    const next = { supplierEntities: [{ id: 'stable', name: 'Same name' }], costs: [{ ...cost, invoiceSupplierId: 'stable' }] };
    expect(() => prepareCustomerInvoiceSources({}, next)).not.toThrow();
    expect(next.costs[0]).toHaveProperty('invoiceSourceVersion', 1);
    const history = { costs: [cost] };
    expect(() => prepareCustomerInvoiceSources(history, { costs: [{ ...cost, note: 'Unchanged historical identity' }] })).not.toThrow();
  });
});

describe('Trusted manual invoice source resolution', () => {
  const state = () => ({
    clients: [{ id: 'client' }], supplierEntities: [{ id: 'supplier' }],
    records: [{ id: 'fee', docId: 'document', clientId: 'client', fee: '100.01', invoiceSourceVersion: 2, invoiceRequirement: { status: 'required' } }],
    costs: [{ id: 'cost', docId: 'document', clientId: 'client', supplier: 'Supplier', invoiceSupplierId: 'supplier', amount: 80, invoiceSourceVersion: 3, invoiceRequirement: { status: 'required' } }],
  });
  const allocation = (sourceType = 'fee') => ({ sourceType, sourceId: sourceType, documentId: 'document', version: sourceType === 'fee' ? 2 : 3 });

  it('uses persisted amounts and stable parties, with no quantity for manual sources', () => {
    const permissions: string[] = [];
    expect(resolveCustomerInvoiceSource(state(), { ...allocation(), partyId: 'forged', expectedMinor: 1 }, key => permissions.push(key)))
      .toEqual({ sourceType: 'fee', sourceId: 'fee', documentId: 'document', direction: 'customer', partyId: 'client', expectedMinor: 10001, version: 2 });
    expect(permissions).toEqual(['clients', 'fee']);
    expect(resolveCustomerInvoiceSource(state(), allocation('cost'), () => {}))
      .toMatchObject({ direction: 'purchase', partyId: 'supplier', expectedMinor: 8000 });
  });

  it('rejects stale versions, wrong documents, generated records and unverified history', () => {
    for (const change of [{ version: 1 }, { documentId: 'other' }, { sourceType: 'payment' }, { sourceId: '' }]) {
      expect(() => resolveCustomerInvoiceSource(state(), { ...allocation(), ...change }, () => {})).toThrow();
    }
    for (const change of [{ sourceId: 'dispatch' }, { sourceLineId: 'line' }, { reversed: true }, { invoiceSourceVersion: undefined }, { fee: '1.001' }, { invoiceRequirement: { status: 'unknown' } }]) {
      const payload = state();
      Object.assign(payload.records[0], change);
      expect(() => resolveCustomerInvoiceSource(payload, allocation(), () => {})).toThrow();
    }
  });

  it('does not infer supplier identity from names or accept duplicate parties or sources', () => {
    const payload = state();
    payload.supplierEntities = [];
    expect(() => resolveCustomerInvoiceSource(payload, allocation('cost'), () => {})).toThrow('供应商');
    const duplicated = state();
    duplicated.records.push({ ...duplicated.records[0] });
    expect(() => resolveCustomerInvoiceSource(duplicated, allocation(), () => {})).toThrow('身份不唯一');
    const duplicateClient = state();
    duplicateClient.clients.push({ id: 'client' });
    expect(() => resolveCustomerInvoiceSource(duplicateClient, allocation(), () => {})).toThrow('客户');
  });

  it('requires source permissions before returning financial data', () => {
    expect(() => resolveCustomerInvoiceSource(state(), allocation('cost'), key => {
      if (key === 'cost') throw new Error('FORBIDDEN');
    })).toThrow('FORBIDDEN');
    expect(() => resolveCustomerInvoiceSource(state(), allocation(), undefined)).toThrow('权限校验');
  });
});
