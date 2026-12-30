import { describe, expect, it } from 'vitest';
import { inventoryCommand } from '../../server/inventory.mjs';

function scenario() {
  let state = { users: [{ id: 'admin', role: '管理员' }], suppliers: ['上下游'], clients: [{ id: 'client' }], records: [], costs: [], payments: [] };
  function command(type, data) {
    const result = inventoryCommand(state, 'admin', { type, data, operationId: crypto.randomUUID() });
    state = result.payload;
    return result.result;
  }
  const save = data => command('document.save', { date: '2026-10-12', ...data });
  const confirm = doc => command('document.confirm', { id: doc.id, version: doc.version });
  return { command, save, confirm, state: () => state };
}

describe('进销存审核回归', () => {
  it('关联费用退货仅冲回商品成本，原费用金额不变', () => {
    const s = scenario();
    s.state().records.push({ id: 'fee', docId: 'fee', clientId: 'client', fee: 1000, paid: 0 });
    const product = s.command('product.save', { name: '关联退货商品', unit: '台' });
    s.confirm(s.save({ kind: 'opening', lines: [{ productId: product.id, quantity: '1', unitPrice: '100' }] }));
    const sale = s.confirm(s.save({ kind: 'dispatch', mode: 'linked', clientId: 'client', feeDocId: 'fee', employee: '经理', lines: [{ productId: product.id, quantity: '1', unitPrice: '150' }] }));
    s.confirm(s.save({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: product.id, quantity: '1' }] }));
    expect(s.state().records[0]).toMatchObject({ fee: 1000, customerReturns: [{ reducesFee: false }] });
    expect(s.state().costs.reduce((sum, item) => sum + item.amount, 0)).toBe(0);
    expect(s.state().payments).toHaveLength(0);
  });
  it('已收款销售退货冲减收入和成本，实际登记退款后才减少收款', () => {
    const s = scenario();
    const product = s.command('product.save', { name: '退款商品', unit: '台' });
    s.confirm(s.save({ kind: 'opening', lines: [{ productId: product.id, quantity: '1', unitPrice: '100' }] }));
    const sale = s.confirm(s.save({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '经理', lines: [{ productId: product.id, quantity: '1', unitPrice: '150', paymentStatus: 'paid', paymentMethod: '现金' }] }));
    const returned = s.confirm(s.save({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: product.id, quantity: '1' }] }));
    expect(s.state().records[0]).toMatchObject({ fee: 0, originalFee: 150, customerReturns: [{ id: returned.id, amount: 150, reducesFee: true }] });
    expect(s.state().costs.reduce((sum, item) => sum + item.amount, 0)).toBe(0);
    expect(s.state().payments.reduce((sum, item) => sum + item.amount, 0)).toBe(150);
    expect(() => s.command('refund.save', { docId: sale.feeDocId, amount: '151', date: '2026-11-03', method: '现金' })).toThrow('退款金额超过可退余额');
    s.command('refund.save', { docId: sale.feeDocId, amount: '150', date: '2026-11-03', method: '现金', attachments: [{ id: 'upload-1234-abcd.txt', name: 'refund.txt', url: '/uploads/upload-1234-abcd.txt' }] });
    expect(s.state().payments.reduce((sum, item) => sum + item.amount, 0)).toBe(0);
    expect(() => s.command('refund.save', { docId: sale.feeDocId, amount: '1', date: '2026-11-03', method: '现金' })).toThrow('退款金额超过可退余额');
  });
  it('上下游退货仅允许选择给全部商品供过货的上下游', () => {
    const s = scenario();
    const a = s.command('product.save', { name: '供货商品甲', unit: '台' });
    const b = s.command('product.save', { name: '供货商品乙', unit: '台' });
    const supplier = s.command('supplier.save', { name: '实际供货商' });
    const other = s.command('supplier.save', { name: '其他上下游' });
    const lines = [a, b].map(product => ({ productId: product.id, quantity: '1', unitPrice: '10' }));
    const purchase = s.save({ kind: 'purchase', supplierId: supplier.id, lines });
    const input = { kind: 'supplierReturn', supplierId: supplier.id, lines };
    expect(() => s.save(input)).toThrow('没有该上下游的已确认供货记录');
    const confirmed = s.confirm(purchase);
    expect(() => s.save({ ...input, supplierId: other.id })).toThrow('没有该上下游的已确认供货记录');
    const draft = s.save(input);
    s.command('document.reverse', { id: confirmed.id, version: confirmed.version });
    expect(() => s.confirm(draft)).toThrow('没有该上下游的已确认供货记录');
    s.confirm(s.save({ kind: 'purchase', supplierId: supplier.id, lines: [lines[0]] }));
    expect(() => s.save(input)).toThrow('没有该上下游的已确认供货记录');
    s.confirm(s.save({ kind: 'purchase', supplierId: supplier.id, lines: [lines[1]] }));
    expect(s.confirm(s.save(input)).supplierId).toBe(supplier.id);
  });
  it('独立销售付款选择在确认后关联客户收款，未支付部分保留欠款', () => {
    const s = scenario();
    const a = s.command('product.save', { name: '现金商品', unit: '台' });
    const b = s.command('product.save', { name: '欠款商品', unit: '台' });
    s.confirm(s.save({ kind: 'opening', lines: [a, b].map(product => ({ productId: product.id, quantity: '2', unitPrice: '10' })) }));
    const input = { kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '经理', lines: [
      { productId: a.id, quantity: '2', unitPrice: '80', paymentStatus: 'paid', paymentMethod: '现金' },
      { productId: b.id, quantity: '1', unitPrice: '40', paymentStatus: 'unpaid' },
    ] };
    expect(() => s.save({ ...input, lines: [{ ...input.lines[0], paymentMethod: '' }] })).toThrow('已支付商品请选择支付方式');
    expect(() => s.save({ ...input, lines: [{ ...input.lines[0], paymentStatus: 'invalid' }] })).toThrow('付款状态不正确');
    const draft = s.save(input);
    expect(s.state().payments).toHaveLength(0);
    expect(draft.lines[0].paymentMethod).toBe('现金');
    const sale = s.confirm(draft);
    const record = s.state().records.find(item => item.docId === sale.feeDocId);
    const payments = s.state().payments.filter(item => item.docId === sale.feeDocId);
    expect(record.fee).toBe(200);
    expect(record.method).toBe('现金');
    expect(record.operatorId).toBe('admin');
    expect(payments[0].operatorId).toBe('admin');
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ clientId: 'client', amount: 160, method: '现金', paymentDate: sale.date, sourceId: sale.id });
    expect(record.fee - payments.reduce((sum, item) => sum + item.amount, 0)).toBe(40);
    expect(() => s.confirm(draft)).toThrow();
    expect(s.state().payments).toHaveLength(1);
    expect(() => s.command('document.reverse', { id: sale.id, version: sale.version })).toThrow('单据已有收款或退款');
  });
  it('关联费用出库不受该费用单的收款或退款拦截，撤销后成本整笔冲回、库存回补', () => {
    const s = scenario();
    s.state().records.push({ id: 'fee', docId: 'fee', clientId: 'client', fee: 1000, paid: 500 });
    s.state().payments.push({ id: 'receipt', docId: 'fee', clientId: 'client', amount: 500 });
    s.state().inventory = { refunds: [{ id: 'refund', docId: 'fee', clientId: 'client', amount: 100 }] };
    const product = s.command('product.save', { name: '关联出库商品', unit: '台' });
    s.confirm(s.save({ kind: 'opening', lines: [{ productId: product.id, quantity: '5', unitPrice: '100' }] }));
    const draft = s.save({ kind: 'dispatch', mode: 'linked', clientId: 'client', feeDocId: 'fee', employee: '经理', lines: [{ productId: product.id, quantity: '1', unitPrice: '150' }] });
    const doc = s.confirm(draft);
    expect(s.state().costs.filter(item => item.docId === 'fee').map(item => item.amount)).toEqual([100]);
    expect(s.state().inventory.balances[0].sellable).toBe(4000);
    const reversed = s.command('document.reverse', { id: doc.id, version: doc.version });
    expect(reversed.status).toBe('reversed');
    expect(s.state().costs.filter(item => item.docId === 'fee').reduce((sum, item) => sum + item.amount, 0)).toBe(0);
    expect(s.state().inventory.balances[0].sellable).toBe(5000);
    // 原费用单的收款、退款与费用额一条都不动
    expect(s.state().records[0]).toMatchObject({ fee: 1000, paid: 500 });
    expect(s.state().payments).toHaveLength(1);
    expect(s.state().inventory.refunds).toHaveLength(1);
  });
  it('关联费用出库有已确认客户退货时仍拦截撤销，删除须等已撤销后走草稿→取消→删除', () => {
    const s = scenario();
    s.state().records.push({ id: 'fee', docId: 'fee', clientId: 'client', fee: 1000, paid: 0 });
    const product = s.command('product.save', { name: '退货关联商品', unit: '台' });
    s.confirm(s.save({ kind: 'opening', lines: [{ productId: product.id, quantity: '5', unitPrice: '100' }] }));
    const base = { kind: 'dispatch', mode: 'linked', clientId: 'client', feeDocId: 'fee', employee: '经理' };
    const returned = s.confirm(s.save({ ...base, lines: [{ productId: product.id, quantity: '1', unitPrice: '150' }] }));
    s.confirm(s.save({ kind: 'customerReturn', sourceId: returned.id, bucket: 'sellable', lines: [{ productId: product.id, quantity: '1' }] }));
    expect(() => s.command('document.reverse', { id: returned.id, version: returned.version })).toThrow('单据已有退货');
    expect(() => s.command('document.cancel', { id: returned.id, version: returned.version })).toThrow('单据状态不允许此操作');
    expect(() => s.command('document.delete', { id: returned.id, version: returned.version })).toThrow('单据状态不允许此操作');
    const plain = s.confirm(s.save({ ...base, lines: [{ productId: product.id, quantity: '1', unitPrice: '150' }] }));
    const reversed = s.command('document.reverse', { id: plain.id, version: plain.version });
    expect(() => s.command('document.delete', { id: reversed.id, version: reversed.version })).toThrow('单据状态不允许此操作');
    const draft = s.save(reversed);
    const cancelled = s.command('document.cancel', { id: draft.id, version: draft.version });
    expect(cancelled.status).toBe('cancelled');
    s.command('document.delete', { id: cancelled.id, version: cancelled.version });
    expect(s.state().inventory.documents.some(item => item.id === plain.id)).toBe(false);
  });
  it('独立销售的预计支付日期同步到客户费用单，已付销售保留支付方式及操作员', () => {
    const s = scenario();
    const product = s.command('product.save', { name: '同步商品', unit: '台' });
    s.confirm(s.save({ kind: 'opening', lines: [{ productId: product.id, quantity: '3', unitPrice: '10' }] }));
    const input = { kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '经理', expectedPaymentDate: '2026-11-20', lines: [{ productId: product.id, quantity: '1', unitPrice: '150', paymentStatus: 'unpaid', paymentMethod: '银行转账' }] };
    expect(() => s.save({ ...input, expectedPaymentDate: '2026-02-30' })).toThrow('预计支付时间不正确');
    const sale = s.confirm(s.save(input));
    expect(s.state().records.find(item => item.docId === sale.feeDocId)).toMatchObject({ method: '银行转账', paymentDate: '2026-11-20', operatorId: 'admin' });
    const paid = s.confirm(s.save({ ...input, expectedPaymentDate: '', lines: [{ ...input.lines[0], paymentStatus: 'paid', paymentMethod: '微信支付' }] }));
    expect(s.state().records.find(item => item.docId === paid.feeDocId)).toMatchObject({ method: '微信支付', paymentDate: paid.date, operatorId: 'admin' });
  });
  it('采购明细独立保存付款状态并在确认后保留', () => {
    const s = scenario();
    const first = s.command('product.save', { name: '已支付商品', unit: '台' });
    const second = s.command('product.save', { name: '挂账商品', unit: '台' });
    const supplier = s.command('supplier.save', { name: '付款状态上下游' });
    const draft = s.save({ kind: 'purchase', supplierId: supplier.id, lines: [
      { productId: first.id, quantity: '1', unitPrice: '20', supplierPaymentStatus: 'paid' },
      { productId: second.id, quantity: '1', unitPrice: '30' },
    ] });
    expect(draft.lines.map(line => line.supplierPaymentStatus)).toEqual(['paid', 'onAccount']);
    expect(() => s.save({ ...draft, lines: [{ ...draft.lines[0], supplierPaymentStatus: 'invalid' }] })).toThrow('上下游付款状态不正确');
    const edited = s.save({ ...draft, lines: draft.lines.map(line => ({ ...line, supplierPaymentStatus: 'onAccount' })) });
    expect(s.confirm(edited).lines.map(line => line.supplierPaymentStatus)).toEqual(['onAccount', 'onAccount']);
  });
  it('采购付款备注在保存、修改和确认后保留', () => {
    const s = scenario();
    const product = s.command('product.save', { name: '付款备注商品', unit: '台' });
    const supplier = s.command('supplier.save', { name: '付款备注上下游' });
    const draft = s.save({ kind: 'purchase', supplierId: supplier.id, supplierPaymentNote: '已付定金100元\n余款月结', lines: [{ productId: product.id, quantity: '1', unitPrice: '200' }] });
    expect(draft.supplierPaymentNote).toBe('已付定金100元\n余款月结');
    expect(draft.supplierPaymentStatus).toBe('onAccount');
    expect(() => s.save({ ...draft, supplierPaymentStatus: 'invalid' })).toThrow('上下游付款状态不正确');
    const edited = s.save({ ...draft, supplierPaymentStatus: 'paid', supplierPaymentNote: '已付清' });
    const { supplierPaymentStatus, ...withoutStatus } = edited;
    const saved = s.save(withoutStatus);
    expect(saved.supplierPaymentStatus).toBe('paid');
    const confirmed = s.confirm(saved);
    expect(confirmed.supplierPaymentNote).toBe('已付清');
    expect(confirmed.supplierPaymentStatus).toBe('paid');
  });
  it('商品自动生成四位递增编号并保存批发价，编辑不改变编号', () => {
    const s = scenario();
    const first = s.command('product.save', { name: '商品一', unit: '台', wholesalePrice: '15.50' });
    const second = s.command('product.save', { name: '商品二', unit: '台' });
    expect(first.code).toBe('0001');
    expect(second.code).toBe('0002');
    expect(first.wholesalePrice).toBe(15.5);
    const edited = s.command('product.save', { ...first, wholesalePrice: '16' });
    expect(edited.code).toBe('0001');
    expect(edited.wholesalePrice).toBe(16);
  });
  it('多商品序列号采购撤销和重新确认仅变更对应明细设备', () => {
    const s = scenario();
    const a = s.command('product.save', { code: 'A', name: '设备A', unit: '台', serialized: true });
    const b = s.command('product.save', { code: 'B', name: '设备B', unit: '台', serialized: true });
    const supplier = s.command('supplier.save', { name: '采购上下游' });
    const draft = s.save({ kind: 'purchase', supplierId: supplier.id, lines: [{ productId: a.id, quantity: '1', unitPrice: '10', serials: [{ serial: 'A1' }] }, { productId: b.id, quantity: '1', unitPrice: '20', serials: [{ serial: 'B1' }] }] });
    const confirmed = s.confirm(draft);
    const reversed = s.command('document.reverse', { id: confirmed.id, version: confirmed.version });
    expect(s.state().inventory.devices.map(item => item.state)).toEqual(['reversed', 'reversed']);
    const edited = s.save({ ...reversed });
    s.confirm(edited);
    expect(s.state().inventory.devices).toHaveLength(2);
    expect(s.state().inventory.devices.map(item => item.state)).toEqual(['sellable', 'sellable']);
  });
  it('重复分批退货累计冲减恰好结清原收入成本，重确认对应当前费用单', () => {
    const s = scenario();
    const product = s.command('product.save', { code: 'P', name: '尾差商品', unit: '台' });
    s.confirm(s.save({ kind: 'opening', lines: [{ productId: product.id, quantity: '3', unitPrice: '0.01' }] }));
    let sale = s.confirm(s.save({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '业务员', lines: [{ productId: product.id, quantity: '3', unitPrice: '0.01' }] }));
    const oldDocId = sale.feeDocId;
    sale = s.command('document.reverse', { id: sale.id, version: sale.version });
    expect(s.state().records.find(item => item.docId === oldDocId)).toMatchObject({ fee: 0, reversed: true });
    expect(s.state().costs.filter(item => item.docId === oldDocId).reduce((sum, item) => sum + item.amount, 0)).toBe(0);
    sale = s.confirm(s.save(sale));
    expect(sale.feeDocId).not.toBe(oldDocId);
    for (let i = 0; i < 3; i++) s.confirm(s.save({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: product.id, quantity: '1' }] }));
    expect(s.state().records.find(item => item.docId === sale.feeDocId).fee).toBe(0);
    expect(s.state().records.find(item => item.docId === oldDocId).fee).toBe(0);
    expect(s.state().inventory.balances[0].value).toBe(3);
    expect(s.state().costs.filter(item => item.docId === sale.feeDocId).reduce((sum, item) => sum + Math.round(item.amount * 100), 0)).toBe(0);
  });
  it('原出库商品已全部退回后不允许再保存该商品的客户退货草稿', () => {
    const s = scenario();
    const product = s.command('product.save', { code: 'RETURNED', name: '已退完商品', unit: '台' });
    s.confirm(s.save({ kind: 'opening', lines: [{ productId: product.id, quantity: '1', unitPrice: '10' }] }));
    const sale = s.confirm(s.save({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '业务员', lines: [{ productId: product.id, quantity: '1', unitPrice: '20' }] }));
    s.confirm(s.save({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: product.id, quantity: '1' }] }));

    expect(() => s.save({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: product.id, quantity: '1' }] }))
      .toThrow('已无可退销售数量');
  });
  it('已撤销的客户退货不计入已退数量，可对同一原出库单重新保存退货草稿', () => {
    const s = scenario();
    const product = s.command('product.save', { code: 'REVERSED', name: '已撤销退货商品', unit: '台' });
    s.confirm(s.save({ kind: 'opening', lines: [{ productId: product.id, quantity: '1', unitPrice: '10' }] }));
    const sale = s.confirm(s.save({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '业务员', lines: [{ productId: product.id, quantity: '1', unitPrice: '20' }] }));
    const returned = s.confirm(s.save({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: product.id, quantity: '1' }] }));
    s.command('document.reverse', { id: returned.id, version: returned.version });

    const retry = s.save({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: product.id, quantity: '1' }] });
    expect(retry.status).toBe('draft');
    expect(retry.sourceId).toBe(sale.id);
  });
  it('原出库单在删除客户退货记录后仍可重新保存退货草稿', () => {
    const s = scenario();
    const product = s.command('product.save', { code: 'DELETED', name: '删记录商品', unit: '台' });
    s.confirm(s.save({ kind: 'opening', lines: [{ productId: product.id, quantity: '1', unitPrice: '10' }] }));
    const sale = s.confirm(s.save({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '业务员', lines: [{ productId: product.id, quantity: '1', unitPrice: '20' }] }));
    const first = s.save({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: product.id, quantity: '1' }] });
    s.command('document.cancel', { id: first.id, version: first.version });

    const retry = s.save({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: product.id, quantity: '1' }] });
    expect(retry.status).toBe('draft');
    expect(retry.sourceId).toBe(sale.id);
  });
  it('多行确认中途缺货整笔回滚，不遗留首行流水和销售账目', () => {
    const s = scenario();
    const a = s.command('product.save', { code: 'A', name: '商品A', unit: '台' });
    const b = s.command('product.save', { code: 'B', name: '商品B', unit: '台' });
    s.confirm(s.save({ kind: 'opening', lines: [{ productId: a.id, quantity: '1', unitPrice: '1' }] }));
    const draft = s.save({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '业务员', lines: [{ productId: a.id, quantity: '1', unitPrice: '2' }, { productId: b.id, quantity: '1', unitPrice: '2' }] });
    const before = structuredClone(s.state());
    expect(() => s.confirm(draft)).toThrow('库存不足');
    expect(s.state()).toEqual(before);
  });
});
