import { expect, it } from 'vitest';
import { matchScannedProducts } from '../../shared/product-scan.mjs';
import { inventoryCommand } from '../../server/inventory.mjs';

it('matches exact device identifiers, saved serials, codes and models without guessing prefixes', () => {
  const products = [{ id: 'a', code: '0001', specification: 'CAM-1', scanSerials: ['SN001'] }, { id: 'b', code: '0002', specification: 'CAM-1' }];
  const devices = [{ productId: 'b', serial: 'SN002', mac: 'AA:BB' }];
  expect(matchScannedProducts(' SN001 ', products, devices)).toEqual([products[0]]);
  expect(matchScannedProducts('AA:BB', products, devices)).toEqual([products[1]]);
  expect(matchScannedProducts('CAM-1', products, devices)).toHaveLength(2);
  expect(matchScannedProducts('0001', products, devices)).toEqual([products[0]]);
  expect(matchScannedProducts('SN00', products, devices)).toEqual([]);
  expect(matchScannedProducts('', products, devices)).toEqual([]);
});

it('saves a serial association without stock and rejects association with another product', () => {
  const state = { users: [{ id: 'u', role: '管理员' }], inventory: { categories: [{ id: 'c', name: '设备', version: 1 }], products: [], documents: [], devices: [], balances: [], movements: [], refunds: [], locks: [], operations: {} }, records: [], payments: [], costs: [], suppliers: [] };
  const data = { category: '设备', name: '摄像机', specification: 'CAM-1', unit: '台', precision: 0, serialized: true, warning: 0, scanSerials: ['SN001', 'SN001'] };
  const saved = inventoryCommand(state, 'u', { type: 'product.save', operationId: 'one', data });
  expect(saved.result.scanSerials).toEqual(['SN001']);
  expect(saved.payload.inventory.devices).toEqual([]);
  expect(saved.payload.inventory.movements).toEqual([]);
  expect(() => inventoryCommand(saved.payload, 'u', { type: 'product.save', operationId: 'two', data: { ...data, name: '另一商品' } })).toThrow('序列号已关联其他商品');
  const updated = inventoryCommand(saved.payload, 'u', { type: 'product.save', operationId: 'three', data: { ...saved.result, scanSerials: undefined, name: '新名称' } });
  expect(updated.result.scanSerials).toEqual(['SN001']);
});
