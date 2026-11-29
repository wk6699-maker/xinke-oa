import { describe, expect, it } from 'vitest';
import { inventoryCommand, inventoryView, redactInventory } from '../../server/inventory.mjs';
import { purchaseSettlement } from '../../src/services/purchaseSettlement';
const attachments = [{ id: 'upload-1234-abcd.png', name: '付款凭证.png', url: '/uploads/upload-1234-abcd.png' }];

describe('结算金额及单据范围', () => {
  it('删除供应商退款恢复余额和损益，校验权限版本及重复请求', () => {
    const state = { users: [{ id: 'admin', role: '管理员' }], inventory: { products: [], documents: [{ id: 'return', kind: 'supplierReturn', supplierId: 'supplier', status: 'confirmed', version: 1, receivable: 500, received: 0, lines: [{ cost: 40000 }] }], refunds: [], operations: {} } };
    const saved = inventoryCommand(state, 'admin', { type: 'supplierRefund.save', operationId: 'save', data: { id: 'return', amount: '120.25', date: '2026-11-14', method: '转账', attachments } });
    const input = { type: 'supplierRefund.delete', operationId: 'delete', data: { id: 'return', version: 1, refundId: saved.result.id } };
    const deleted = inventoryCommand(saved.payload, 'admin', input);
    expect(deleted.result.received).toBe(0);
    expect(deleted.payload.inventory.refunds).toHaveLength(0);
    expect(deleted.payload.inventory.profitLoss).toEqual([
      expect.objectContaining({ event: 'refund', refundId: saved.result.id, createdBy: 'admin' }),
      expect.objectContaining({ event: 'refundDelete', refundId: saved.result.id, createdBy: 'admin' }),
    ]);
    expect(deleted.payload.inventory.profitLoss.reduce((sum, item) => sum + Math.round(item.amount * 100), 0)).toBe(0);
    expect(inventoryCommand(deleted.payload, 'admin', input).replay).toBe(true);
    expect(() => inventoryCommand({ ...deleted.payload, users: [{ id: 'admin', role: '操作员' }] }, 'admin', input)).toThrow('FORBIDDEN');
    expect(() => inventoryCommand(deleted.payload, 'admin', { ...input, operationId: 'stale' })).toThrow('版本已变化');
    expect(() => inventoryCommand(deleted.payload, 'admin', { ...input, operationId: 'missing', data: { ...input.data, version: 2 } })).toThrow('退款记录不存在');
    expect(saved.payload.inventory.refunds).toHaveLength(1);
  });
  it('供应商分次退款保留备注和必填附件，并防止重复到账', () => {
    const document = { id: 'return', kind: 'supplierReturn', supplierId: 'supplier', status: 'confirmed', version: 1, receivable: 500, received: 0, lines: [{ cost: 40000 }] };
    const state = { users: [{ id: 'admin', role: '管理员' }], inventory: { products: [], documents: [document], refunds: [], operations: {} } };
    const input = { type: 'supplierRefund.save', operationId: 'refund-first', data: { id: 'return', amount: '120.25', date: '2026-10-16', method: '银行转账', note: '第一笔退款', attachments } };
    expect(() => inventoryCommand(state, 'admin', { ...input, data: { ...input.data, attachments: [{ ...attachments[0], url: 'invalid' }] } })).toThrow('退款附件不正确');
    const saved = inventoryCommand(state, 'admin', input);
    expect(saved.result).toMatchObject({ amount: 120.25, note: '第一笔退款', attachments });
    expect(saved.payload.inventory.documents[0].received).toBe(120.25);
    expect(inventoryCommand(saved.payload, 'admin', input).replay).toBe(true);
    expect(saved.payload.inventory.refunds).toHaveLength(1);
    expect(() => inventoryCommand(saved.payload, 'admin', { ...input, operationId: 'over', data: { ...input.data, amount: '400' } })).toThrow('到账金额超过');
    expect(() => inventoryCommand(saved.payload, 'admin', { ...input, operationId: 'refund-second', data: { ...input.data, amount: '379.75', attachments: undefined } })).toThrow('请上传退款附件');
    const second = inventoryCommand(saved.payload, 'admin', { ...input, operationId: 'refund-second', data: { ...input.data, amount: '379.75' } });
    expect(second.result.attachments).toEqual(attachments);
    expect(second.payload.inventory.refunds).toHaveLength(2);
    expect(second.payload.inventory.documents[0].received).toBe(500);
    const denied = { ...saved.payload, users: [{ id: 'admin', role: '操作员' }] };
    expect(() => inventoryCommand(denied, 'admin', input)).toThrow('FORBIDDEN');
  });
  it('逐笔删除付款保留历史已付金额，校验权限版本并防止重复扣减', () => {
    const document = { id: 'purchase', kind: 'purchase', status: 'confirmed', version: 1, supplierPaidAmount: 700.4, lines: [{ amount: 250000 }], supplierPayments: [{ id: 'a', amount: 120.25, attachments }, { id: 'b', amount: 80.15, attachments }] };
    const state = { users: [{ id: 'admin', role: '管理员' }], inventory: { products: [], documents: [document], operations: {} } };
    const input = { type: 'supplierPayment.delete', operationId: 'delete-payment', data: { id: document.id, version: 1, paymentId: 'a' } };
    const denied = { ...state, users: [{ id: 'admin', role: '操作员' }] };
    expect(() => inventoryCommand(denied, 'admin', input)).toThrow('FORBIDDEN');
    expect(() => inventoryCommand(state, 'admin', { ...input, data: { ...input.data, paymentId: 'missing' } })).toThrow('付款记录不存在');
    const saved = inventoryCommand(state, 'admin', input);
    expect(purchaseSettlement(saved.result)).toEqual({ payable: 2500, paid: 580.15, debt: 1919.85 });
    expect(saved.result.supplierPayments).toEqual([document.supplierPayments[1]]);
    expect(document.supplierPayments).toHaveLength(2);
    const replay = inventoryCommand(saved.payload, 'admin', input);
    expect(replay.replay).toBe(true);
    expect(replay.payload.inventory.documents[0].supplierPaidAmount).toBe(580.15);
    expect(() => inventoryCommand({ ...saved.payload, users: denied.users }, 'admin', input)).toThrow('FORBIDDEN');
    expect(() => inventoryCommand(saved.payload, 'admin', { ...input, operationId: 'stale' })).toThrow('版本已变化');
    expect(() => inventoryCommand(saved.payload, 'admin', { ...input, operationId: 'missing', data: { ...input.data, version: 2 } })).toThrow('付款记录不存在');
    const cleared = inventoryCommand(saved.payload, 'admin', { ...input, operationId: 'delete-second', data: { ...input.data, version: 2, paymentId: 'b' } });
    expect(cleared.result.supplierPayments).toHaveLength(0);
    expect(purchaseSettlement(cleared.result)).toEqual({ payable: 2500, paid: 500, debt: 2000 });
  });
  it('旧付款可以补传附件且不改变付款金额', () => {
    const document = { id: 'purchase', kind: 'purchase', status: 'confirmed', version: 1, supplierPaidAmount: 500, lines: [{ amount: 250000 }], supplierPayments: [{ id: 'payment', amount: 500, date: '2026-10-16', method: '银行转账' }] };
    const state = { users: [{ id: 'admin', role: '管理员' }], inventory: { products: [], documents: [document], operations: {} } };
    const input = { type: 'supplierPayment.attach', operationId: 'attach', data: { id: document.id, version: 1, paymentId: 'payment', attachments } };
    const saved = inventoryCommand(state, 'admin', input);
    expect(saved.result.supplierPayments[0].attachments).toEqual(attachments);
    expect(saved.result.supplierPayments[0].amount).toBe(500);
    expect(saved.result.supplierPaidAmount).toBe(500);
    expect(saved.result.supplierPayments).toHaveLength(1);
    expect(inventoryCommand(saved.payload, 'admin', input).replay).toBe(true);
    expect(() => inventoryCommand(saved.payload, 'admin', { ...input, operationId: 'stale' })).toThrow('版本已变化');
  });
  it('同一客户费用单多条明细仅生成一条结算，汇总费用与回款', () => {
    const state = {
      users: [{ id: 'admin', role: '管理员' }], clients: [{ id: 'client' }],
      records: [
        { id: 'a', clientId: 'client', docId: 'fee', fee: 500, paid: 0 },
        { id: 'b', clientId: 'client', docId: 'fee', fee: 300, paid: 0 },
      ], payments: [{ docId: 'fee', amount: 500 }],
    };
    expect(inventoryView(state, 'admin').settlements).toEqual([
      { docId: 'fee', clientId: 'client', revenue: 800, collected: 500, refunded: 0, received: 500, debt: 300, refundable: 0 },
    ]);
  });

  it('已确认采购按明细付款状态计算应付、已付款和欠款', () => {
    let state = { users: [{ id: 'admin', role: '管理员' }], suppliers: [], records: [], payments: [], costs: [] };
    function command(type, data) {
      const result = inventoryCommand(state, 'admin', { type, data, operationId: crypto.randomUUID() });
      state = result.payload;
      return result.result;
    }
    const a = command('product.save', { name: '甲', unit: '台' });
    const b = command('product.save', { name: '乙', unit: '台' });
    const supplier = command('supplier.save', { name: '供货商' });
    const draft = command('document.save', { kind: 'purchase', date: '2026-10-16', supplierId: supplier.id, lines: [
      { productId: a.id, quantity: '2', unitPrice: '2000', supplierPaymentStatus: 'paid' },
      { productId: b.id, quantity: '1', unitPrice: '1000', supplierPaymentStatus: 'onAccount' },
    ] });
    expect(purchaseSettlement(draft)).toBeNull();
    const document = command('document.confirm', { id: draft.id, version: draft.version });
    expect(purchaseSettlement(document)).toEqual({ payable: 5000, paid: 4000, debt: 1000 });
    const incremental = inventoryCommand(state, 'admin', { type: 'supplierPayment.add', operationId: crypto.randomUUID(), data: { id: document.id, version: document.version, amount: '100', date: '2026-10-16', method: '银行转账', attachments } }).result;
    expect(purchaseSettlement(incremental)).toEqual({ payable: 5000, paid: 4100, debt: 900 });
    expect(incremental.supplierPayments.map(item => item.amount)).toEqual([100]);
    expect(purchaseSettlement({ ...document, status: 'reversed' })).toBeNull();
    expect(purchaseSettlement({ ...document, supplierPaymentStatus: undefined, lines: document.lines.map(line => ({ ...line, supplierPaymentStatus: undefined })) })).toEqual({ payable: 5000, paid: undefined, debt: undefined });
    const payment = { id: document.id, version: document.version, amount: '4500.25', date: '2026-10-16', method: '银行转账', attachments };
    expect(() => command('supplierPayment.save', { ...payment, amount: '5000.01' })).toThrow('不能超过应付金额');
    expect(() => command('supplierPayment.save', { ...payment, amount: '-1' })).toThrow('格式或精度不正确');
    expect(() => command('supplierPayment.save', { ...payment, date: '2026-02-30' })).toThrow('付款日期不正确');
    const paid = command('supplierPayment.save', payment);
    expect(purchaseSettlement(paid)).toEqual({ payable: 5000, paid: 4500.25, debt: 499.75 });
    expect(() => command('supplierPayment.save', payment)).toThrow('版本已变化');
    const cleared = command('supplierPayment.save', { ...payment, version: paid.version, amount: '0' });
    expect(purchaseSettlement(cleared)).toEqual({ payable: 5000, paid: 0, debt: 5000 });
    expect(cleared.supplierPaymentHistory).toHaveLength(2);
    const denied = { ...state, users: [{ id: 'admin', role: '操作员' }] };
    expect(() => inventoryCommand(denied, 'admin', { operationId: 'denied', type: 'supplierPayment.save', data: { ...payment, version: cleared.version } })).toThrow('FORBIDDEN');
    expect(redactInventory(cleared, denied, 'admin').supplierPaidAmount).toBeUndefined();
    expect(redactInventory(cleared, denied, 'admin').supplierPaymentHistory).toBeUndefined();
    const firstCommand = { type: 'supplierPayment.add', operationId: crypto.randomUUID(), data: { ...payment, version: cleared.version, amount: '1200.25', note: '首付款' } };
    expect(() => command('supplierPayment.add', { ...firstCommand.data, attachments: [] })).toThrow('请上传付款附件');
    expect(() => command('supplierPayment.add', { ...firstCommand.data, attachments: [{ ...attachments[0], url: 'https://example.com' }] })).toThrow('付款附件不正确');
    const first = inventoryCommand(state, 'admin', firstCommand);
    state = first.payload;
    expect(inventoryCommand(state, 'admin', firstCommand).replay).toBe(true);
    expect(first.result.supplierPayments).toHaveLength(1);
    expect(first.result.supplierPayments[0].attachments).toEqual(attachments);
    expect(() => command('supplierPayment.add', { ...payment, version: cleared.version, amount: '1' })).toThrow('版本已变化');
    expect(() => command('supplierPayment.add', { ...payment, version: first.result.version, amount: '4000' })).toThrow('不能超过未付款');
    expect(() => command('supplierPayment.add', { ...payment, version: first.result.version, amount: '0' })).toThrow('必须大于零');
    const second = command('supplierPayment.add', { ...payment, version: first.result.version, amount: '3799.75' });
    expect(purchaseSettlement(second)).toEqual({ payable: 5000, paid: 5000, debt: 0 });
    expect(second.supplierPayments.map(item => item.amount)).toEqual([1200.25, 3799.75]);
    expect(second.supplierPayments[0].note).toBe('首付款');
    expect(redactInventory(second, denied, 'admin').supplierPayments).toBeUndefined();
    expect(() => inventoryCommand(denied, 'admin', firstCommand)).toThrow('FORBIDDEN');
    expect(() => command('supplierPayment.save', { ...payment, version: second.version })).toThrow('不能覆盖');
  });
});
