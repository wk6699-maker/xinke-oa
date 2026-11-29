import { expect, it } from 'vitest';
import { openingImportPlan, type OpeningRow } from '../../src/services/openingImport';
import type { InventoryData } from '../../src/types/inventory';

const data: Pick<InventoryData, 'products' | 'movements' | 'devices' | 'documents' | 'permissions'> = {
  products: [{ id: 'p', code: '0001', name: '设备', specification: 'AX', unit: '台', category: '', precision: 0, serialized: true, enabled: true, warning: 0, version: 1 }],
  movements: [], devices: [], documents: [], permissions: ['inventoryCost'],
};
const row: OpeningRow = { row: 2, code: '0001', quantity: '2', unitPrice: '10.50', serials: 'SN1\nSN2' };

it('matches exact product codes and constructs one draft line with serials', () => {
  const result = openingImportPlan([row], data)[0];
  expect(result.issues).toEqual([]);
  expect(result.line).toMatchObject({ productId: 'p', quantity: '2', unitPrice: '10.50', serials: [{ serial: 'SN1', mac: '' }, { serial: 'SN2', mac: '' }] });
  expect(openingImportPlan([{ ...row, code: 'missing' }], data)[0].issues).toContain('商品编号不存在或不唯一');
});

it('rejects duplicate products, serials, invalid quantities and costs', () => {
  const plan = openingImportPlan([row, { ...row, row: 3, quantity: '1.5', unitPrice: '-1' }], data);
  expect(plan[1].issues.join('；')).toContain('商品重复');
  expect(plan[1].issues.join('；')).toContain('序列号重复');
  expect(plan[1].issues.join('；')).toContain('数量无效');
  expect(plan[1].issues.join('；')).toContain('单位成本');
  expect(openingImportPlan([{ ...row, serials: 'SN1' }], data)[0].issues.join('；')).toContain('序列号数量');
});

it('blocks prior movements, existing serials and unauthorized costs', () => {
  const existing = { ...data, permissions: [], devices: [{ id: 'd', productId: 'p', serial: 'SN1', mac: '', state: 'sellable' }], movements: [{ id: 'm', documentId: 'd', productId: 'p', kind: 'opening', quantity: 1, balance: 1, createdAt: '' }] };
  const result = openingImportPlan([row], existing)[0];
  expect(result.issues.join('；')).toContain('已有流水');
  expect(result.issues.join('；')).toContain('序列号重复');
  expect(result.issues.join('；')).toContain('无成本价格权限');
});
