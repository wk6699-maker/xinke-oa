import { expect, it } from 'vitest';
import { inventoryCommand, inventoryView } from '../../server/inventory.mjs';

function fixture() {
  return {
    users: [{ id: 'user', role: '操作员', permissionGroupId: 'group' }],
    permissionGroups: [{ id: 'group', permissions: ['inventory', 'inventoryProductDelete', 'inventorySupplierDelete'] }],
    inventory: { products: [{ id: 'p', name: '商品', code: '0001', version: 1 }], documents: [], movements: [], balances: [], devices: [], locks: [], refunds: [], operations: {} },
    supplierEntities: [{ id: 's', name: '供应商', contact: '', phone: '' }],
    suppliers: ['供应商'], supplierDetails: { '供应商': { contact: '', phone: '' } }, costs: [],
  };
}

for (const type of ['product', 'supplier']) {
  const command = { type: `${type}.delete`, operationId: `${type}-delete`, data: { id: type === 'product' ? 'p' : 's', version: 1 } };
  it(`deletes an unused ${type} and supports authorized replay`, () => {
    const saved = inventoryCommand(fixture(), 'user', command);
    const view = inventoryView(saved.payload, 'user');
    expect(type === 'product' ? view.products : view.suppliers).toEqual([]);
    if (type === 'supplier') {
      expect(saved.payload.suppliers).toEqual([]);
      expect(saved.payload.supplierDetails).toEqual({});
    }
    expect(inventoryCommand(saved.payload, 'user', command).replay).toBe(true);
    saved.payload.permissionGroups[0].permissions = ['inventory'];
    expect(() => inventoryCommand(saved.payload, 'user', command)).toThrow('FORBIDDEN');
  });
  it(`rejects ${type} deletion without its own permission`, () => {
    const state = fixture();
    state.permissionGroups[0].permissions = ['inventory', 'inventoryProducts', 'costSuppliers'];
    expect(() => inventoryCommand(state, 'user', command)).toThrow('FORBIDDEN');
  });
  it(`rejects ${type} deletion with historical document references`, () => {
    const state = fixture();
    state.inventory.documents.push({ supplierId: 's', lines: [{ productId: 'p' }], status: 'cancelled' });
    expect(() => inventoryCommand(state, 'user', command)).toThrow('禁止删除');
  });
}

it('rejects stale product versions and stock balances', () => {
  const state = fixture();
  const command = { type: 'product.delete', operationId: 'delete-stock', data: { id: 'p', version: 2 } };
  expect(() => inventoryCommand(state, 'user', command)).toThrow('版本已变化');
  command.data.version = 1;
  state.inventory.balances.push({ productId: 'p', qty: 1000 });
  expect(() => inventoryCommand(state, 'user', command)).toThrow('禁止删除');
});

it('rejects suppliers referenced by customer costs', () => {
  const state = fixture();
  state.costs.push({ supplier: '供应商' });
  expect(() => inventoryCommand(state, 'user', { type: 'supplier.delete', operationId: 'delete-cost', data: { id: 's' } })).toThrow('禁止删除');
});
