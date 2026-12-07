import { expect, it } from 'vitest';
import { inventoryCommand, redactInventory } from '../../server/inventory.mjs';
import { purchaseSettlement, supplierReturnRemaining } from '../../src/services/purchaseSettlement';
import { supplierAccounting } from '../../src/services/supplierAccounting';

const attachments = [{ id: 'upload-1234-abcd.png', name: 'proof.png', url: '/uploads/upload-1234-abcd.png' }];

function fixture() {
  let state = { users: [{ id: 'admin', role: '管理员' }], suppliers: [], records: [], payments: [], costs: [] };
  const command = (type, data, operationId = crypto.randomUUID()) => {
    const response = inventoryCommand(state, 'admin', { type, data, operationId });
    state = response.payload;
    return response.result;
  };
  const product = command('product.save', { name: '商品', unit: '台' });
  const supplier = command('supplier.save', { name: '供应商' });
  const document = (kind, price, date = '2026-11-14', status = 'onAccount', supplierId = supplier.id) => {
    const draft = command('document.save', { kind, supplierId, date, lines: [{ productId: product.id, quantity: '1', unitPrice: String(price), supplierPaymentStatus: status }] });
    return command('document.confirm', { id: draft.id, version: draft.version });
  };
  return { command, document, supplier, get state() { return state; } };
}

it('确认退货按采购日期冲抵，现金金额不变，剩余登记退款且删除退款保留冲抵', () => {
  const f = fixture();
  const newer = f.document('purchase', 200, '2026-11-13');
  const older = f.document('purchase', 100, '2026-11-12');
  const returned = f.document('supplierReturn', 400);
  expect(returned.supplierOffsets.map(item => [item.purchaseId, item.amount])).toEqual([[older.id, 100], [newer.id, 200]]);
  expect(returned.received).toBe(0);
  expect(supplierReturnRemaining(returned)).toBe(100);
  for (const purchase of f.state.inventory.documents.filter(item => item.kind === 'purchase')) {
    expect(purchaseSettlement(purchase)).toMatchObject({ paid: 0, debt: 0 });
    expect(purchase.version).toBe(3);
    expect(() => f.command('document.reverse', { id: purchase.id, version: purchase.version })).toThrow('已有退货冲抵');
    expect(() => f.command('supplierPayment.add', { id: purchase.id, version: purchase.version, amount: '1', date: '2026-11-14', method: '转账', attachments })).toThrow('不能超过未付款');
    expect(() => f.command('supplierPayment.save', { id: purchase.id, version: purchase.version, amount: '1', date: '2026-11-14', method: '转账' })).toThrow('扣除退货冲抵');
  }
  expect(() => f.command('supplierRefund.save', { id: returned.id, amount: '100.01', date: returned.date, method: '转账' })).toThrow('超过应收退款');
  const refund = f.command('supplierRefund.save', { id: returned.id, amount: '100', date: returned.date, method: '转账', attachments: [{ id: 'upload-1234-abcd.txt', name: 'proof.txt', url: '/uploads/upload-1234-abcd.txt' }] });
  expect(supplierAccounting(f.state.inventory.documents)).toMatchObject({ payable: 300, paid: 0, unpaid: 0, refundable: 400, received: 100, unreceived: 0, purchaseOffsets: 300, returnOffsets: 300 });
  expect(f.state.inventory.profitLoss.reduce((sum, item) => sum + Math.round(item.amount * 100), 0)).toBe(25000);
  const deleted = f.command('supplierRefund.delete', { id: returned.id, version: returned.version, refundId: refund.id });
  expect(deleted.supplierOffsets).toEqual(returned.supplierOffsets);
  expect(supplierReturnRemaining(deleted)).toBe(100);
  const denied = { ...f.state, users: [{ id: 'admin', role: '操作员' }] };
  expect(redactInventory(deleted, denied, 'admin').supplierOffsets).toBeUndefined();
});

it('只冲抵同一供应商已知欠款，跳过已支付和历史未设置状态，重复确认不重复冲抵', () => {
  const f = fixture();
  f.document('purchase', 100, '2026-11-10', 'paid');
  const unknown = f.document('purchase', 100, '2026-11-11', undefined);
  // Explicitly simulate a legacy document whose payment status was never recorded.
  delete f.state.inventory.documents.find(item => item.id === unknown.id).lines[0].supplierPaymentStatus;
  delete f.state.inventory.documents.find(item => item.id === unknown.id).supplierPaymentStatus;
  const other = f.command('supplier.save', { name: '其他供应商' });
  f.document('purchase', 100, '2026-11-12', 'onAccount', other.id);
  const purchase = f.document('purchase', 100, '2026-11-13');
  const draft = f.command('document.save', { kind: 'supplierReturn', supplierId: f.supplier.id, date: '2026-11-14', lines: [{ productId: purchase.lines[0].productId, quantity: '1', unitPrice: '50' }] });
  const input = { id: draft.id, version: draft.version };
  const returned = f.command('document.confirm', input, 'confirm-return');
  expect(returned.supplierOffsets).toHaveLength(1);
  expect(returned.supplierOffsets[0]).toMatchObject({ purchaseId: purchase.id, amount: 50, createdBy: 'admin' });
  f.command('document.confirm', input, 'confirm-return');
  expect(f.state.inventory.documents.find(item => item.id === purchase.id).supplierOffsets).toHaveLength(1);
  expect(purchaseSettlement(f.state.inventory.documents.find(item => item.id === purchase.id))).toEqual({ payable: 100, paid: 0, debt: 50 });
  expect(() => f.command('document.confirm', input)).toThrow('版本已变化');
  const paid = f.command('supplierPayment.add', { id: purchase.id, version: 3, amount: '50', date: '2026-11-14', method: '转账', attachments });
  const deleted = f.command('supplierPayment.delete', { id: purchase.id, version: paid.version, paymentId: paid.supplierPayments[0].id });
  expect(purchaseSettlement(deleted)).toEqual({ payable: 100, paid: 0, debt: 50 });
  expect(deleted.supplierOffsets).toHaveLength(1);
});
