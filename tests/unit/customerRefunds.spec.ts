import { describe, expect, it } from 'vitest';
import { inventoryCommand, inventoryView } from '../../server/inventory.mjs';

const attachments = [{ id: 'upload-1234-abcd.png', name: '退款凭证.png', url: '/uploads/upload-1234-abcd.png' }];

function scenario({ paid = 800, serialized = false, bucket = 'sellable', requestedRefundAmount = undefined as string | undefined } = {}) {
  let state = { users: [{ id: 'admin', role: '管理员' }], clients: [{ id: 'client' }], records: [], costs: [], payments: [] };
  const command = (type, data, operationId = crypto.randomUUID()) => {
    const response = inventoryCommand(state, 'admin', { type, data, operationId });
    state = response.payload;
    return response.result;
  };
  const save = data => command('document.save', { date: '2026-11-07', ...data });
  const confirm = doc => command('document.confirm', { id: doc.id, version: doc.version });
  const product = command('product.save', { name: '退款验收', unit: '台', serialized });
  confirm(save({ kind: 'opening', lines: [{ productId: product.id, quantity: '5', unitPrice: '100', serials: serialized ? Array.from({ length: 5 }, (_, i) => ({ serial: `SN${i}`, mac: '' })) : [] }] }));
  const deviceIds = state.inventory.devices.map(item => item.id);
  const sale = confirm(save({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '经理', lines: [{ productId: product.id, quantity: '5', unitPrice: '200', paymentStatus: 'unpaid', deviceIds }] }));
  if (paid) state.payments.push({ id: 'receipt', docId: sale.feeDocId, clientId: 'client', amount: paid });
  const returned = confirm(save({ kind: 'customerReturn', sourceId: sale.id, bucket, lines: [{ productId: product.id, quantity: '2', deviceIds: deviceIds.slice(0, 2), requestedRefundAmount }] }));
  const view = () => inventoryView(state, 'admin');
  const balance = () => view().documents.find(item => item.id === returned.id);
  const refund = (amount, extra = {}) => command('refund.save', { sourceId: returned.id, docId: sale.feeDocId, clientId: 'client', amount, date: '2026-11-07', method: '银行转账', attachments, ...extra });
  return { state: () => state, command, save, confirm, sale, returned, product, view, balance, refund };
}

describe('客户已收款退货与退款', () => {
  it('手动应退金额保存并限制分批退款，不改变退货货值和成本', () => {
    const s = scenario({ requestedRefundAmount: '120' });
    expect(s.returned.lines[0]).toMatchObject({ requestedRefundAmount: 120, amount: 40000, cost: 20000 });
    expect(s.balance()).toMatchObject({ refundAmount: 120, refundable: 120 });
    s.refund('50');
    expect(s.balance()).toMatchObject({ refundAmount: 120, refunded: 50, refundable: 70 });
    expect(() => s.refund('70.01')).toThrow('退款金额超过可退余额');
    s.refund('70');
    expect(s.balance()).toMatchObject({ refundable: 0, refunded: 120 });
    expect(s.state().records[0].fee).toBe(600);
  });
  it('拒绝负数、超精度及超过货值的应退金额，零元有效', () => {
    for (const requestedRefundAmount of ['-1', '1.001', '401']) expect(() => scenario({ requestedRefundAmount })).toThrow('应退金额');
    expect(scenario({ requestedRefundAmount: '0' }).balance()).toMatchObject({ refundAmount: 0, refundable: 0 });
    expect(scenario({ paid: 0, requestedRefundAmount: '100' }).balance()).toMatchObject({ refundAmount: 0, refundable: 0 });
  });
  it('销售明细保存预计支付日期并校验日期，兼容旧单据日期', () => {
    const s = scenario();
    const data = { kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '经理', expectedPaymentDate: '2026-11-30', lines: [{ productId: s.product.id, quantity: '1', unitPrice: '200', paymentStatus: 'unpaid', expectedPaymentDate: '2026-11-20' }] };
    expect(s.save(data).lines[0].expectedPaymentDate).toBe('2026-11-20');
    expect(() => s.save({ ...data, lines: [{ ...data.lines[0], expectedPaymentDate: '2026-02-30' }] })).toThrow('预计支付时间不正确');
    const { expectedPaymentDate, ...legacyLine } = data.lines[0];
    expect(s.save({ ...data, lines: [legacyLine] }).lines[0].expectedPaymentDate).toBe('2026-11-30');
  });
  it('后续仅补货仍可撤销退货，已消耗退回库存则禁止撤销', () => {
    const s = scenario();
    const supplier = s.command('supplier.save', { name: '供应商' });
    s.confirm(s.save({ kind: 'purchase', supplierId: supplier.id, lines: [{ productId: s.product.id, quantity: '1', unitPrice: '100' }] }));
    s.command('document.reverse', { id: s.returned.id, version: s.returned.version });
    expect(s.view().balances[0].quantity).toBe(1);
    expect(s.view().settlements[0].revenue).toBe(1000);

    const used = scenario();
    used.confirm(used.save({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '经理', lines: [{ productId: used.product.id, quantity: '1', unitPrice: '200', paymentStatus: 'unpaid', deviceIds: [] }] }));
    expect(() => used.command('document.reverse', { id: used.returned.id, version: used.returned.version })).toThrow('退回商品已有出库或库存调整');
  });

  it('800元收款退货400元后仅退200元，分批退款不重复扣减利润', () => {
    const s = scenario();
    expect(s.view().settlements[0]).toMatchObject({ revenue: 600, collected: 800, refunded: 0, received: 800, debt: 0, refundable: 200 });
    expect(s.balance()).toMatchObject({ refundStatus: 'pending', refundable: 200 });
    const first = s.refund('50');
    expect(first).toMatchObject({ sourceId: s.returned.id, attachments, createdBy: 'admin' });
    expect(s.state().payments.find(item => item.id === first.id)).toMatchObject({ amount: -50, attachments });
    expect(s.balance()).toMatchObject({ refundStatus: 'partial', refunded: 50, refundable: 150 });
    expect(() => s.refund('150.01')).toThrow('退款金额超过可退余额');
    s.refund('150');
    expect(s.balance()).toMatchObject({ refundStatus: 'refunded', refunded: 200, refundable: 0 });
    expect(s.view().settlements[0]).toMatchObject({ collected: 800, refunded: 200, received: 600, refundable: 0 });
    expect(s.state().records[0].fee - s.state().costs.reduce((sum, item) => sum + item.amount, 0)).toBe(300);
    expect(() => s.refund('0.01')).toThrow('退款金额超过可退余额');
  });

  it('未收款退货仅减少待收款，关联费用出库退货不产生退款', () => {
    const s = scenario({ paid: 0 });
    expect(s.balance()).toMatchObject({ refundStatus: 'none', refunded: 0, refundable: 0 });
    expect(s.view().settlements[0]).toMatchObject({ revenue: 600, debt: 600, refundable: 0 });
    expect(() => s.refund('1')).toThrow('退款金额超过可退余额');
    s.state().inventory.documents.find(item => item.id === s.sale.id).mode = 'linked';
    s.state().payments.push({ docId: s.sale.feeDocId, clientId: 'client', amount: 1000 });
    expect(s.balance()).toMatchObject({ refundStatus: 'none', refundable: 0 });
    expect(() => s.refund('1')).toThrow('退款金额超过可退余额');
  });

  it('同号费用单按客户隔离，拒绝篡改关联客户和附件', () => {
    const s = scenario();
    s.state().clients.push({ id: 'other' });
    s.state().records.push({ id: 'other', docId: s.sale.feeDocId, clientId: 'other', fee: 9000, paid: 0 });
    s.state().payments.push({ clientId: 'other', docId: s.sale.feeDocId, amount: 10000 });
    expect(s.view().settlements).toHaveLength(2);
    expect(s.view().settlements.find(item => item.clientId === 'client').refundable).toBe(200);
    expect(() => s.refund('50', { clientId: 'other' })).toThrow('不匹配');
    expect(() => s.refund('50', { attachments: [{ ...attachments[0], url: 'invalid' }] })).toThrow('退款附件不正确');
    s.refund('200');
    expect(s.view().settlements.find(item => item.clientId === 'other').refundable).toBe(1000);
  });

  it.each(['sellable', 'pending'])('先撤销退款再撤销%s退货，恢复应收、成本、库存和设备', bucket => {
    const s = scenario({ serialized: true, bucket });
    const refund = s.refund('100');
    const reverse = () => s.command('document.reverse', { id: s.returned.id, version: s.returned.version });
    expect(reverse).toThrow('请先撤销退款记录');
    s.command('refund.cancel', { id: refund.id });
    expect(s.balance()).toMatchObject({ refundStatus: 'pending', refundable: 200 });
    expect(s.state().inventory.refunds[0]).toMatchObject({ status: 'cancelled', cancelledBy: 'admin' });
    expect(() => s.command('refund.cancel', { id: refund.id })).toThrow('已撤销');
    reverse();
    expect(s.view().settlements[0]).toMatchObject({ revenue: 1000, received: 800, debt: 200, refunded: 0, refundable: 0 });
    expect(s.state().costs.reduce((sum, item) => sum + item.amount, 0)).toBe(500);
    expect(s.view().balances[0].quantity).toBe(0);
    expect(s.state().inventory.devices.every(item => item.state === 'delivered')).toBe(true);
    expect(s.state().records[0].customerReturns || []).toEqual([]);
  });

  it('退款重试幂等，并检查登记和撤销权限', () => {
    const s = scenario();
    const data = { sourceId: s.returned.id, amount: '100', date: '2026-11-07', method: '现金', attachments };
    const refund = s.command('refund.save', data, 'repeat-refund');
    s.command('refund.save', data, 'repeat-refund');
    expect(s.state().inventory.refunds).toHaveLength(1);
    s.state().users[0].role = '操作员';
    s.state().users[0].permissionGroupId = 'limited';
    s.state().permissionGroups = [{ id: 'limited', permissions: ['inventory', 'clients', 'inventorySalePrice', 'inventoryRefund'] }];
    expect(() => s.command('refund.cancel', { id: refund.id })).toThrow('FORBIDDEN');
    s.state().permissionGroups[0].permissions = ['inventory', 'clients', 'inventoryRefund'];
    expect(() => s.command('refund.save', data, 'repeat-refund')).toThrow('FORBIDDEN');
  });
});
