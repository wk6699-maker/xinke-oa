import { expect, it } from 'vitest';
import { inventoryCommand } from '../../server/inventory.mjs';
import { productImportPlan } from '../../shared/product-import.mjs';

const permissions = ['inventory', 'inventoryProducts', 'inventoryCost', 'inventorySaleEdit'];
const row = { category: '网络设备', name: '路由器', specification: 'AX3000', unit: '台', purchasePrice: '20.50', wholesalePrice: '30', salePrice: '50', warning: '2', serialized: '是' };
function fixture() {
  return {
    users: [{ id: 'u', role: '操作员', permissionGroupId: 'g' }],
    permissionGroups: [{ id: 'g', permissions: [...permissions] }],
    inventory: { categories: [{ id: 'c', name: '网络设备', version: 1 }], products: [], documents: [], balances: [], devices: [], movements: [], refunds: [], locks: [], operations: {} },
    records: [], payments: [], costs: [], suppliers: [],
  };
}
const command = (rows = [row], createCategories = false) => ({ type: 'product.import', operationId: 'import', data: { rows, createCategories } });

it('imports prices and serial settings with generated codes and operator attribution, replay adds nothing', () => {
  const saved = inventoryCommand(fixture(), 'u', command([row, { ...row, specification: 'AX6000' }]));
  expect(saved.result).toEqual({ added: 2, skipped: 0, categories: 0 });
  expect(saved.payload.inventory.products.map(product => product.code)).toEqual(['0001', '0002']);
  expect(saved.payload.inventory.products[0]).toMatchObject({ name: '路由器', purchasePrice: 20.5, wholesalePrice: 30, salePrice: 50, warning: 2, serialized: true, precision: 0, createdBy: 'u', updatedBy: 'u' });
  const replay = inventoryCommand(saved.payload, 'u', command([row, { ...row, specification: 'AX6000' }]));
  expect(replay.replay).toBe(true);
  expect(replay.payload.inventory.products).toHaveLength(2);
  expect(replay.payload.inventory.movements).toEqual([]);
});

it('skips existing and within-file duplicates without overwriting prices', () => {
  const saved = inventoryCommand(fixture(), 'u', command());
  const imported = inventoryCommand(saved.payload, 'u', { ...command([row, { ...row, salePrice: '100' }, { ...row, specification: 'AX6000' }, { ...row, specification: 'ax6000 ' }]), operationId: 'second' });
  expect(imported.result).toEqual({ added: 1, skipped: 3, categories: 0 });
  expect(imported.payload.inventory.products[0].salePrice).toBe(50);
});

it('requires confirmation for new categories and creates each category once', () => {
  const rows = [row, { ...row, category: '配件' }, { ...row, category: '配件', name: '交换机' }];
  expect(() => inventoryCommand(fixture(), 'u', command(rows))).toThrow('确认创建新分类');
  const saved = inventoryCommand(fixture(), 'u', command(rows, true));
  expect(saved.result.categories).toBe(1);
  expect(saved.payload.inventory.categories.filter(item => item.name === '配件')).toHaveLength(1);
});

it('rejects invalid rows atomically with worksheet row numbers', () => {
  const state = fixture();
  expect(() => inventoryCommand(state, 'u', command([row, { ...row, name: '', salePrice: '-1', rowNumber: 8 }]))).toThrow('第8行');
  expect(state.inventory.products).toEqual([]);
  expect(state.inventory.operations).toEqual({});
});

it('rolls back category creation and all products if codes are exhausted', () => {
  const state = fixture();
  state.inventory.products.push({ id: 'old', code: '9998', category: '网络设备', name: '旧商品', specification: '' });
  expect(() => inventoryCommand(state, 'u', command([row, { ...row, category: '新分类' }], true))).toThrow('编号已用完');
  expect(state.inventory.products).toHaveLength(1);
  expect(state.inventory.categories).toHaveLength(1);
});

it('checks product and price permissions on first request and replay', () => {
  const state = fixture();
  const saved = inventoryCommand(state, 'u', command());
  for (const removed of ['inventoryProducts', 'inventoryCost', 'inventorySaleEdit']) {
    state.permissionGroups[0].permissions = permissions.filter(key => key !== removed);
    saved.payload.permissionGroups[0].permissions = permissions.filter(key => key !== removed);
    expect(() => inventoryCommand(state, 'u', command())).toThrow();
    expect(() => inventoryCommand(saved.payload, 'u', command())).toThrow();
  }
});

it('reports precision, required fields, serial flags, limits and duplicates in preview', () => {
  const plan = productImportPlan([row, row, { ...row, category: '', warning: '1.5', purchasePrice: '1.001', serialized: 'maybe' }], [], [], permissions);
  expect(plan).toMatchObject({ added: 1, skipped: 1, errors: 1, newCategories: ['网络设备'] });
  expect(plan.rows[2].errors).toHaveLength(4);
  expect(() => productImportPlan([], [], [], permissions)).toThrow();
  expect(() => productImportPlan(Array(501).fill(row), [], [], permissions)).toThrow();
});

it('reports duplicate codes, missing models and unknown categories before importing', () => {
  const products = [{ code: '0001', category: '网络设备', name: '旧商品', specification: 'OLD' }];
  const plan = productImportPlan([
    { ...row, code: '0001' },
    { ...row, code: '0002', specification: 'A' },
    { ...row, code: '0002', specification: 'B' },
    { ...row, specification: '' },
    { ...row, category: '新分类' },
  ], products, [{ name: '网络设备' }], permissions);
  expect(plan.rows[0].errors).toContain('重复编号：0001');
  expect(plan.rows[2].errors).toContain('重复编号：0002');
  expect(plan.rows[3].errors).toContain('缺少型号');
  expect(plan.rows[4].warnings).toContain('分类不存在：新分类，需确认创建新分类');
  expect(plan.errors).toBe(3);
  expect(() => inventoryCommand(fixture(), 'u', command([{ ...row, specification: '' }]))).toThrow('缺少型号');
});
