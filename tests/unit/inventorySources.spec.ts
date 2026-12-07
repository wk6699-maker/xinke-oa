import { describe, expect, it } from 'vitest';
import { inventoryCommand, inventoryView } from '../../server/inventory.mjs';

function scenario(serialized = false) {
  let state: any = { users: [{ id: 'admin', role: '管理员' }], clients: [{ id: 'client' }], records: [{ id: 'fee', docId: 'fee', clientId: 'client', fee: 30000 }], costs: [], payments: [] };
  const command = (type: string, data: any) => {
    const response = inventoryCommand(state, 'admin', { type, data, operationId: crypto.randomUUID() });
    state = response.payload;
    return response.result;
  };
  const save = (data: any) => command('document.save', { date: '2026-11-24', ...data });
  const confirm = (doc: any) => command('document.confirm', { id: doc.id, version: doc.version });
  const product = command('product.save', { name: '华为服务器', unit: '台', serialized });
  const supplier = command('supplier.save', { name: '供应商' });
  const purchase = (price: number, quantity = 1, serials: string[] = [], freight = 0) => confirm(save({ kind: 'purchase', supplierId: supplier.id, freight, lines: [{ productId: product.id, quantity, unitPrice: price, serials: serials.map(serial => ({ serial, mac: '' })) }] }));
  const dispatch = (quantity: number, purchaseSources?: any[], deviceIds: string[] = [], sourceCosting = true) => save({ kind: 'dispatch', sourceCosting, clientId: 'client', feeDocId: 'fee', mode: 'linked', employee: '经理', lines: [{ productId: product.id, quantity, deviceIds, purchaseSources }] });
  const lots = () => state.inventory.sourceLots;
  const assertBalance = () => {
    const balance = state.inventory.balances[0];
    for (const key of ['qty', 'sellable', 'pending', 'value']) expect(lots().reduce((sum: number, lot: any) => sum + lot[key], 0)).toBe(balance[key]);
  };
  return { command, save, confirm, purchase, dispatch, lots, assertBalance, product, state: () => state };
}

describe('采购来源实际成本', () => {
  it('选择高价入库单，按实际成本及运费关联客户成本', () => {
    const s = scenario();
    s.purchase(8000); s.purchase(9000, 1, [], 100);
    const lot = s.lots()[1];
    const doc = s.confirm(s.dispatch(1, [{ sourceId: lot.id, quantity: 1 }]));
    expect(doc.lines[0].cost).toBe(910000);
    expect(s.state().costs[0].amount).toBe(9100);
    expect(s.state().inventory.balances[0]).toMatchObject({ qty: 1000, value: 800000 });
    s.assertBalance();
  });
  it('同一商品跨多个来源分配，撤销恢复来源与客户成本', () => {
    const s = scenario(); s.purchase(8000, 2); s.purchase(9000, 2);
    const sources = s.lots().map((lot: any) => ({ sourceId: lot.id, quantity: 1 }));
    const doc = s.confirm(s.dispatch(2, sources));
    expect(doc.lines[0].cost).toBe(1700000);
    s.command('document.reverse', { id: doc.id, version: doc.version });
    expect(s.lots().map((lot: any) => lot.qty)).toEqual([2000, 2000]);
    expect(s.state().costs.reduce((sum: number, item: any) => sum + item.amount, 0)).toBe(0);
    s.assertBalance();
  });
  it('只有一个来源自动分配，多个来源必须选择且分配数量一致', () => {
    const s = scenario(); s.purchase(8000, 2);
    expect(s.confirm(s.dispatch(1)).lines[0].cost).toBe(800000);
    s.purchase(9000);
    expect(() => s.confirm(s.dispatch(1))).toThrow('请选择采购来源');
    expect(() => s.confirm(s.dispatch(1, [{ sourceId: s.lots()[0].id, quantity: 2 }]))).toThrow('分配数量必须等于');
    s.assertBalance();
  });
  it('来源不足或伪造来源拒绝确认，不改变业务数据', () => {
    const s = scenario(); s.purchase(8000); s.purchase(9000);
    const selected = [{ sourceId: s.lots()[0].id, quantity: 1 }];
    const stale = s.dispatch(1, selected);
    s.confirm(s.dispatch(1, selected));
    const before = structuredClone(s.state());
    expect(() => s.confirm(stale)).toThrow('来源可出库数量不足');
    expect(s.state()).toEqual(before);
    expect(() => s.confirm(s.dispatch(1, [{ sourceId: 'fake', quantity: 1 }]))).toThrow('来源可出库数量不足');
    expect(() => s.dispatch(2, [...selected, ...selected])).toThrow('同一采购来源');
    expect(() => s.dispatch(1, [{ sourceId: s.lots()[1].id, quantity: 0.5 }])).toThrow();
    s.assertBalance();
  });
  it('序列号自动关联来源，部分退货按选中设备实际成本回库', () => {
    const s = scenario(true); s.purchase(8000, 1, ['LOW']); s.purchase(9000, 1, ['HIGH']);
    const devices = s.state().inventory.devices;
    const doc = s.confirm(s.dispatch(2, undefined, devices.map((item: any) => item.id)));
    const returned = s.confirm(s.save({ kind: 'customerReturn', sourceId: doc.id, bucket: 'sellable', lines: [{ productId: s.product.id, quantity: 1, deviceIds: [devices[1].id] }] }));
    expect(returned.lines[0].cost).toBe(900000);
    expect(s.state().inventory.balances[0]).toMatchObject({ qty: 1000, value: 900000 });
    s.command('document.reverse', { id: returned.id, version: returned.version });
    expect(s.state().inventory.balances[0]).toMatchObject({ qty: 0, value: 0 });
    s.assertBalance();
  });
  it('多次部分退货保持分摊尾差，总成本完整恢复', () => {
    const s = scenario(); s.purchase(10, 3, [], 0.01);
    const doc = s.confirm(s.dispatch(3));
    const costs = [];
    for (let i = 0; i < 3; i++) costs.push(s.confirm(s.save({ kind: 'customerReturn', sourceId: doc.id, bucket: 'sellable', lines: [{ productId: s.product.id, quantity: 1 }] })).lines[0].cost);
    expect(costs.reduce((sum, value) => sum + value, 0)).toBe(3001);
    expect(s.state().inventory.balances[0].value).toBe(3001);
    s.assertBalance();
  });
  it('旧平均成本出库不改历史成本，剩余库存不猜测来源', () => {
    const s = scenario(); s.purchase(8000); s.purchase(9000);
    const old = s.confirm(s.dispatch(1, undefined, [], false));
    expect(old.lines[0].cost).toBe(850000);
    expect(s.lots().filter((lot: any) => lot.qty)).toMatchObject([{ legacy: true, value: 850000 }]);
    delete s.state().inventory.sourceLots;
    const next = s.confirm(s.dispatch(1));
    expect(next.lines[0].cost).toBe(850000);
    expect(s.state().inventory.documents.find((item: any) => item.id === old.id).lines[0].cost).toBe(850000);
    s.assertBalance();
  });
  it('历史库存查看与保存使用相同来源标识', () => {
    const s = scenario(); s.purchase(8000); s.purchase(9000);
    s.confirm(s.dispatch(1, undefined, [], false));
    delete s.state().inventory.sourceLots;
    const view = inventoryView(s.state(), 'admin');
    const source = view.sourceLots.find((lot: any) => lot.sellable > 0);
    const doc = s.confirm(s.dispatch(1, [{ sourceId: source.id, quantity: 1 }]));
    expect(doc.lines[0].cost).toBe(850000);
    s.assertBalance();
  });
  it('撤销未消耗采购仅扣回对应来源，其他来源保持不变', () => {
    const s = scenario(); s.purchase(8000); const latest = s.purchase(9000);
    const other = structuredClone(s.lots()[0]);
    s.command('document.reverse', { id: latest.id, version: latest.version });
    expect(s.lots()[1].qty).toBe(0);
    expect(s.lots()[0]).toEqual(other);
    expect(s.confirm(s.dispatch(1)).lines[0].cost).toBe(800000);
    s.assertBalance();
  });
  it('来源成本及分配快照遵循成本查看权限', () => {
    const s = scenario(); s.purchase(8000); s.confirm(s.dispatch(1));
    s.state().users.push({ id: 'reader', role: '普通用户', permissionGroupId: 'reader' });
    s.state().permissionGroups = [{ id: 'reader', permissions: ['inventory', 'inventoryDispatchView'] }];
    const view = inventoryView(s.state(), 'reader');
    expect(view.sourceLots[0].value).toBeUndefined();
    expect(view.documents.find((item: any) => item.kind === 'dispatch').lines[0].sourceAllocations[0].value).toBeUndefined();
  });
  it('独立销售也按指定来源计价，不影响销售金额', () => {
    const s = scenario(); s.purchase(8000); s.purchase(9000);
    const doc = s.confirm(s.save({ kind: 'dispatch', sourceCosting: true, clientId: 'client', mode: 'sale', employee: '经理', lines: [{ productId: s.product.id, quantity: 1, unitPrice: 12000, purchaseSources: [{ sourceId: s.lots()[1].id, quantity: 1 }] }] }));
    expect(doc.lines[0].cost).toBe(900000);
    expect(s.state().costs[0].amount).toBe(9000);
    expect(s.state().records.find((record: any) => record.docId === doc.feeDocId).fee).toBe(12000);
    s.assertBalance();
  });
  it('历史未消耗序列号按原入库行定位采购成本', () => {
    const s = scenario(true);
    s.purchase(8000, 1, ['A']); s.purchase(9000, 1, ['B']);
    delete s.state().inventory.sourceLots;
    const high = s.state().inventory.devices.find((device: any) => device.serial === 'B');
    expect(s.confirm(s.dispatch(1, undefined, [high.id])).lines[0].cost).toBe(900000);
    s.assertBalance();
  });
});
