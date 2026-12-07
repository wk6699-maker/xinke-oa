import { describe, expect, it } from 'vitest';
import { inventoryCommand, inventoryView } from '../../server/inventory.mjs';
import { prepareCustomerInvoiceSources } from '../../server/customer-invoice-sources.mjs';

function fixture() {
  return {
    users: [{ id: 'admin', role: '管理员' }, { id: 'reader', role: '操作员', permissionGroupId: 'reader' }],
    permissionGroups: [{ id: 'reader', permissions: ['inventory', 'invoiceLedgerView', 'invoiceLedgerCreate', 'invoiceLedgerEdit', 'invoiceLedgerVoid', 'clients', 'fee', 'cost'] }],
    clients: [{ id: 'client' }], supplierEntities: [{ id: 'supplier', name: 'Supplier' }],
    records: ['one', 'two'].map(id => ({ id, docId: 'fee-document', clientId: 'client', fee: 100, invoiceRequirement: { status: 'required' }, invoiceSourceVersion: 1 })),
    costs: [{ id: 'cost', docId: 'fee-document', clientId: 'client', amount: 60, supplier: 'Supplier', invoiceSupplierId: 'supplier', invoiceRequirement: { status: 'required' }, invoiceSourceVersion: 1 }],
    inventory: { products: [], categories: [], documents: [], balances: [], devices: [], movements: [], refunds: [], operations: {} },
  };
}

const request = (sourceType = 'fee') => ({ type: 'invoice.allocate', operationId: crypto.randomUUID(), data: {
  registryVersion: 1, direction: sourceType === 'fee' ? 'customer' : 'purchase', number: `MANUAL-${sourceType}`, amountMinor: sourceType === 'fee' ? 16000 : 5000,
  note: 'Invoice details', invoiceType: 'vat13Special', date: '2026-11-21',
  allocations: (sourceType === 'fee' ? ['one', 'two'] : ['cost']).map(sourceId => ({ sourceType, sourceId, documentId: 'fee-document', version: 1, amountMinor: sourceType === 'fee' ? 8000 : 5000 })),
} });

describe('Manual invoice command and read integration', () => {
  it('invoices a 1000 fee in 400 and 600 installments and rejects excess without mutation', () => {
    const original = fixture();
    original.records[0].fee = 1000;
    const installment = (number: string, amountMinor: number, registryVersion: number) => ({
      ...request(), data: { ...request().data, number, amountMinor, registryVersion,
        allocations: [{ sourceType: 'fee', sourceId: 'one', documentId: 'fee-document', version: 1, amountMinor }] },
    });
    const first = inventoryCommand(original, 'reader', installment('PARTIAL-400', 40000, 1));
    const second = inventoryCommand(first.payload, 'reader', installment('PARTIAL-600', 60000, 2));
    const view = inventoryView(second.payload, 'reader');
    expect(view.invoiceModel.invoices).toHaveLength(2);
    expect(view.invoiceModel.invoices.reduce((sum, invoice) => sum + invoice.amountMinor, 0)).toBe(100000);
    const before = structuredClone(second.payload);
    expect(() => inventoryCommand(second.payload, 'reader', installment('EXCESS', 1, 3))).toThrow('不能超过业务金额');
    expect(second.payload).toEqual(before);
  });

  it.each(['fee', 'cost'])('registers, replays, updates and voids %s sources without product quantities', sourceType => {
    const command = request(sourceType);
    const original = fixture();
    const saved = inventoryCommand(original, 'reader', command);
    expect(original.inventory).not.toHaveProperty('invoiceRegistry');
    expect(saved.result.invoice.partyId).toBe(sourceType === 'fee' ? 'client' : 'supplier');
    expect(inventoryCommand(saved.payload, 'reader', command).replay).toBe(true);
    const view = inventoryView(saved.payload, 'reader');
    expect(view.invoiceModel.invoices).toHaveLength(1);
    expect(view.invoiceEntries).toHaveLength(sourceType === 'fee' ? 2 : 1);
    expect(view.invoiceEntries[0]).toMatchObject({ sourceType, feeDocId: 'fee-document', clientId: 'client' });
    expect(view.invoiceEntries[0]).not.toHaveProperty('quantity');
    expect(view.invoiceManualSources).toHaveLength(3);

    const update = { type: 'invoice.updateAllocated', operationId: crypto.randomUUID(), data: { ...command.data, registryVersion: 2, invoiceId: saved.result.invoice.id, invoiceVersion: 1, reason: 'Correct date', date: '2026-11-20' } };
    const changed = inventoryCommand(saved.payload, 'reader', update);
    expect(changed.result.invoice.version).toBe(2);
    expect(inventoryCommand(changed.payload, 'reader', update).replay).toBe(true);
    expect(inventoryView(changed.payload, 'reader').invoiceHistory).toHaveLength(2);
    const voidCommand = { type: 'invoice.voidAllocated', operationId: crypto.randomUUID(), data: { registryVersion: 3, invoiceId: changed.result.invoice.id, reason: 'Void invoice' } };
    const voided = inventoryCommand(changed.payload, 'reader', voidCommand);
    expect(inventoryCommand(voided.payload, 'reader', voidCommand).replay).toBe(true);
    expect(inventoryView(voided.payload, 'reader').invoiceEntries.every(item => item.voidedAt)).toBe(true);
  });

  it('protects active manual sources and rechecks permissions on reads and retries', () => {
    const command = request();
    const saved = inventoryCommand(fixture(), 'reader', command);
    const next = structuredClone(saved.payload);
    next.records = next.records.filter(item => item.id !== 'one');
    expect(() => prepareCustomerInvoiceSources(saved.payload, next)).toThrow('作废关联发票');
    saved.payload.permissionGroups[0].permissions = ['inventory', 'invoiceLedgerView', 'invoiceLedgerCreate', 'clients'];
    const view = inventoryView(saved.payload, 'reader');
    expect(view.invoiceEntries).toEqual([]);
    expect(view.invoiceModel.invoices).toEqual([]);
    expect(view.invoiceHistory).toEqual([]);
    expect(view.invoiceManualSources).toEqual([]);
    expect(() => inventoryCommand(saved.payload, 'reader', command)).toThrow('FORBIDDEN');
  });

  it('rejects overbilling, quantities and generated inventory records', () => {
    const command = request('cost');
    const over = structuredClone(command);
    over.data.amountMinor = 6100;
    over.data.allocations[0].amountMinor = 6100;
    expect(() => inventoryCommand(fixture(), 'reader', over)).toThrow('不能超过业务金额');
    const quantity = structuredClone(command);
    Object.assign(quantity.data.allocations[0], { quantityUnits: 1, quantityPrecision: 0 });
    expect(() => inventoryCommand(fixture(), 'reader', quantity)).toThrow('不能虚构商品数量');
    const generated = fixture();
    Object.assign(generated.costs[0], { sourceId: 'dispatch' });
    expect(() => inventoryCommand(generated, 'reader', command)).toThrow('不能重复');
  });

  it('does not confuse manual source identities with inventory lines or expose unverified history', () => {
    const payload = fixture();
    payload.inventory.documents.push({ id: 'fee-document', kind: 'purchase', status: 'confirmed', lines: [{ id: 'cost', productId: 'unrelated-product', quantity: 1 }] });
    delete payload.records[0].invoiceSourceVersion;
    const saved = inventoryCommand(payload, 'reader', request('cost'));
    const view = inventoryView(saved.payload, 'reader');
    expect(view.invoiceEntries[0]).toMatchObject({ productId: '', partyName: 'Supplier', productName: '客户成本' });
    expect(view.invoiceManualSources.map(source => source.sourceId)).not.toContain('one');
  });
});
