import { describe, expect, it } from 'vitest';
import { inventoryFundsCommand } from '../../server/inventory-funds-command.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';
import { previewFundsHistory, protectReconciledFundsHistory } from '../../server/funds-history.mjs';
import { assignRecordNumbers } from '../../server/record-numbering.mjs';

const proof = [{ id: 'upload-1234-abcd.png', name: 'proof.png', url: '/uploads/upload-1234-abcd.png' }];
function fixture() {
  let state: any = {
    users: ['maker', 'reviewer', 'approver', 'cashier', 'admin'].map(id => ({ id, role: '管理员', status: '正常' })),
    suppliers: [], records: [], payments: [], costs: [],
    funds: { schemaVersion: 1, version: 1, accounts: [{ id: 'cash', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 20000, grants: [] }], entries: [], audit: [], operations: {} },
  };
  const run = (type: string, data: any = {}, user = 'admin', operationId = crypto.randomUUID(), funds?: any) => {
    const command = { type, data, operationId, ...(funds ? { funds } : {}) };
    const result = inventoryFundsCommand(state, user, command);
    state = result.payload;
    return result;
  };
  const product = run('product.save', { name: 'Product', unit: 'unit' }).result;
  const supplier = run('supplier.save', { name: 'Supplier' }).result;
  const confirm = (data: any) => {
    const draft = run('document.save', { date: '2026-11-15', ...data }).result;
    return run('document.confirm', { id: draft.id, version: draft.version }).result;
  };
  const purchase = confirm({ kind: 'purchase', supplierId: supplier.id, lines: [{ productId: product.id, quantity: '1', unitPrice: '100', supplierPaymentStatus: 'onAccount' }] });
  const approve = (item: any) => {
    item = run('approval.review', { id: item.id, version: item.version, pass: true }, 'reviewer').result;
    return run('approval.approve', { id: item.id, version: item.version, pass: true }, 'approver').result;
  };
  const verifySupplier = () => {
    // 票 03：采购付款登记即入账，不再有核实动作。
  };
  return { run, confirm, approve, verifySupplier, purchase, product, get state() { return state; } };
}
const funds = (amountMinor = 6000) => ({ version: 1, splits: [{ accountId: 'cash', amountMinor }] });


describe('inventory actual funds boundary', () => {
  it('keeps posted refund evidence valid after server record numbering without allowing deletion', () => {
    const f = fixture();
    f.run('supplierPayment.add', { id: f.purchase.id, version: f.purchase.version, amount: '100', date: '2026-11-15', method: '现金', attachments: proof });
    const returned = f.confirm({ kind: 'supplierReturn', sourceId: f.purchase.id, supplierId: f.purchase.supplierId, lines: [{ productId: f.product.id, quantity: '1', unitPrice: '100' }] });
    const before = structuredClone(f.state);
    f.run('supplierRefund.save', { id: returned.id, amount: '60', date: '2026-11-15', method: '现金', attachments: proof }, 'maker', 'numbered-refund', funds());
    assignRecordNumbers(before, f.state);
    expect(() => protectReconciledFundsHistory(f.state, structuredClone(f.state))).not.toThrow();
    const deleted = structuredClone(f.state);
    deleted.inventory.refunds = [];
    expect(() => protectReconciledFundsHistory(f.state, deleted)).toThrow('已入账收付不可直接修改或删除');
    const changed = structuredClone(f.state);
    changed.inventory.refunds[0].amount = 61;
    expect(() => protectReconciledFundsHistory(f.state, changed)).toThrow('已入账收付不可直接修改或删除');
  });
  it('does not post funds twice when paid procurement becomes a linked customer cost', () => {
    const f = fixture();
    f.run('supplierPayment.add', { id: f.purchase.id, version: f.purchase.version, amount: '100', date: '2026-11-15', method: '现金', attachments: proof }, 'maker', 'paid-procurement', funds(10000));
    const paidFunds = structuredClone(f.state.funds);
    f.state.clients = [{ id: 'client', company: 'Client' }];
    f.state.records = [{ id: 'fee', docId: 'fee-doc', clientId: 'client', fee: 150, paid: 0 }];
    const dispatch = f.confirm({ kind: 'dispatch', mode: 'linked', clientId: 'client', feeDocId: 'fee-doc', lines: [{ productId: f.product.id, quantity: '1' }] });
    expect(f.state.costs).toHaveLength(1);
    expect(f.state.costs[0]).toMatchObject({ sourceId: dispatch.id, amount: 100, costType: '商品出库' });
    expect(f.state.funds).toEqual(paidFunds);
    expect(fundsBalanceMinor(f.state, 'cash')).toBe(10000);
    expect(previewFundsHistory(f.state).pending).toEqual([]);
    expect(previewFundsHistory(JSON.parse(JSON.stringify(f.state))).pending).toEqual([]);
  });
  it('customer refunds preserve one negative receipt mirror and immutable posted evidence', () => {
    const f = fixture();
    f.state.clients = [{ id: 'client', company: 'Client' }];
    const sale = f.confirm({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: 'Manager', lines: [{ productId: f.product.id, quantity: '1', unitPrice: '150', paymentStatus: 'paid', paymentMethod: '现金' }] });
    const returned = f.confirm({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: f.product.id, quantity: '1' }] });
    const data = { sourceId: returned.id, clientId: 'client', docId: sale.feeDocId, amount: '60', date: '2026-11-15', method: '现金', attachments: proof };
    const result = f.run('refund.save', data, 'admin', 'refund', funds());
    expect(fundsBalanceMinor(f.state, 'cash')).toBe(14000);
    expect(f.state.payments.filter((item: any) => item.inventoryRefund)).toHaveLength(1);
    expect(f.run('refund.save', data, 'admin', 'refund', funds()).replay).toBe(true);
    expect(() => f.run('refund.save', data, 'admin', 'refund')).toThrow('原资金请求');
    const deleted = f.run('refund.delete', { id: result.result.id, version: result.result.version });
    expect(f.state.inventory.refunds).toEqual([]);
    expect(f.state.payments.filter((item: any) => item.inventoryRefund)).toHaveLength(0);
    expect(fundsBalanceMinor(f.state, 'cash')).toBe(20000);
    expect(deleted.replay).toBe(false);
    expect(f.state.funds.events.every((event: any) => event.voided === true)).toBe(true);
  });

  it('voids the original refund posting and reposts the new amount on edit for both customer and supplier refunds', () => {
    const f = fixture();
    // 客户退款：登记 60 → 改为 80 → 删除。
    f.state.clients = [{ id: 'client', company: 'Client' }];
    const sale = f.confirm({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: 'Manager', lines: [{ productId: f.product.id, quantity: '1', unitPrice: '150', paymentStatus: 'paid', paymentMethod: '现金' }] });
    const returned = f.confirm({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: f.product.id, quantity: '1' }] });
    const data = { sourceId: returned.id, clientId: 'client', docId: sale.feeDocId, amount: '60', date: '2026-11-15', method: '现金', attachments: proof };
    const saved = f.run('refund.save', data, 'admin', 'refund-edit', funds());
    expect(fundsBalanceMinor(f.state, 'cash')).toBe(14000);
    const edited = f.run('refund.edit', { ...data, id: saved.result.id, version: 1, amount: '80', accountId: 'cash' }, 'admin', 'refund-change', { version: f.state.funds.version, splits: [{ accountId: 'cash', amountMinor: 8000 }] });
    expect(edited.result.version).toBe(2);
    expect(f.state.inventory.refunds).toHaveLength(1);
    expect(f.state.inventory.refunds[0]).toMatchObject({ id: saved.result.id, amount: 80 });
    expect(f.state.payments.find((item: any) => item.inventoryRefund)).toMatchObject({ id: saved.result.id, amount: -80 });
    expect(f.state.funds.events.filter((event: any) => event.sourceType === 'customerRefund').map((event: any) => [event.voided === true, event.amountMinor])).toEqual([[true, 6000], [false, 8000]]);
    expect(fundsBalanceMinor(f.state, 'cash')).toBe(12000);
    f.run('refund.delete', { id: saved.result.id, version: 2 }, 'admin', 'refund-drop');
    expect(fundsBalanceMinor(f.state, 'cash')).toBe(20000);
    expect(f.state.inventory.refunds).toEqual([]);
    expect(f.state.funds.events.every((event: any) => event.voided === true)).toBe(true);
    // 上下游退款：先付清采购款，退货才可退现金。登记 60 → 改为 80 → 删除（收入类：改大后余额更高）。
    f.run('supplierPayment.add', { id: f.purchase.id, version: f.purchase.version, amount: '100', date: '2026-11-15', method: '现金', attachments: proof }, 'admin', 'paid-before-return', { version: f.state.funds.version, splits: [{ accountId: 'cash', amountMinor: 10000 }] });
    expect(fundsBalanceMinor(f.state, 'cash')).toBe(10000);
    const returned2 = f.confirm({ kind: 'supplierReturn', sourceId: f.purchase.id, supplierId: f.purchase.supplierId, lines: [{ productId: f.product.id, quantity: '1', unitPrice: '100' }] });
    const supplierData = { id: returned2.id, amount: '60', date: '2026-11-15', method: '现金', attachments: proof };
    const supplierSaved = f.run('supplierRefund.save', supplierData, 'admin', 'supplier-refund-edit', { version: f.state.funds.version, splits: [{ accountId: 'cash', amountMinor: 6000 }] });
    expect(fundsBalanceMinor(f.state, 'cash')).toBe(16000);
    const supplierEdited = f.run('supplierRefund.edit', { ...supplierData, refundId: supplierSaved.result.id, version: 1, amount: '80', accountId: 'cash' }, 'admin', 'supplier-refund-change', { version: f.state.funds.version, splits: [{ accountId: 'cash', amountMinor: 8000 }] });
    expect(supplierEdited.result.received).toBe(80);
    expect(f.state.inventory.refunds).toHaveLength(1);
    expect(f.state.inventory.refunds[0]).toMatchObject({ id: supplierSaved.result.id, amount: 80 });
    expect(f.state.funds.events.filter((event: any) => event.sourceType === 'supplierRefund').map((event: any) => [event.voided === true, event.amountMinor])).toEqual([[true, 6000], [false, 8000]]);
    // 付采购 100 后余额 10000；退 60 → 16000；改为 80 → 18000（期初 20000 − 10000 + 8000）。
    expect(fundsBalanceMinor(f.state, 'cash')).toBe(18000);
    f.run('supplierRefund.delete', { id: returned2.id, version: supplierEdited.result.version, refundId: supplierSaved.result.id }, 'admin', 'supplier-refund-drop');
    expect(fundsBalanceMinor(f.state, 'cash')).toBe(10000);
    expect(f.state.inventory.refunds).toEqual([]);
  });

  it('supplier refund is an income, never a payment or duplicate on replay', () => {
    const f = fixture();
    f.run('supplierPayment.add', { id: f.purchase.id, version: f.purchase.version, amount: '100', date: '2026-11-15', method: '现金', attachments: proof });
    const returned = f.confirm({ kind: 'supplierReturn', sourceId: f.purchase.id, supplierId: f.purchase.supplierId, lines: [{ productId: f.product.id, quantity: '1', unitPrice: '100' }] });
    const data = { id: returned.id, amount: '60', date: '2026-11-15', method: '现金', attachments: proof };
    const before = structuredClone(f.state);
    expect(() => f.run('supplierRefund.save', data, 'admin', 'supplier-refund', funds(5999))).toThrow();
    expect(f.state).toEqual(before);
    f.run('supplierRefund.save', data, 'admin', 'supplier-refund', funds());
    expect(fundsBalanceMinor(f.state, 'cash')).toBe(26000);
    expect(f.state.funds.events[0]).toMatchObject({ sourceType: 'supplierRefund', direction: 'in' });
    expect(f.run('supplierRefund.save', data, 'admin', 'supplier-refund', funds()).replay).toBe(true);
    expect(f.state.inventory.refunds).toHaveLength(1);
  });
});
