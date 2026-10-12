import { describe, expect, it } from 'vitest';
import { inventoryCommand } from '../../server/inventory.mjs';

function scenario() {
  let state = { users: [{ id: 'admin', role: '管理员' }], suppliers: ['供应商'], clients: [{ id: 'client' }], records: [], costs: [], payments: [] };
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
  it('多商品序列号采购撤销和重新确认仅变更对应明细设备', () => {
    const s = scenario();
    const a = s.command('product.save', { code: 'A', name: '设备A', unit: '台', serialized: true });
    const b = s.command('product.save', { code: 'B', name: '设备B', unit: '台', serialized: true });
    const supplier = s.command('supplier.save', { name: '采购供应商' });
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
    sale = s.confirm(s.save(sale));
    expect(sale.feeDocId).not.toBe(oldDocId);
    for (let i = 0; i < 3; i++) s.confirm(s.save({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: product.id, quantity: '1' }] }));
    expect(s.state().records.find(item => item.docId === sale.feeDocId).fee).toBe(0);
    expect(s.state().records.find(item => item.docId === oldDocId).fee).toBe(0);
    expect(s.state().inventory.balances[0].value).toBe(3);
    expect(s.state().costs.filter(item => item.docId === sale.feeDocId).reduce((sum, item) => sum + Math.round(item.amount * 100), 0)).toBe(0);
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
