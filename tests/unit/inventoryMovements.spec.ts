import { describe, expect, it } from 'vitest';
import { movementDetails, signedMovement } from '../../src/services/inventoryMovements';
import type { InventoryData } from '../../src/types/inventory';

const data: InventoryData = {
  permissions: [], categories: [], fees: [], balances: [], settlements: [], refunds: [],
  products: [{ id: 'p', code: '0001', name: '摄像头', specification: 'MODEL-X', category: '', unit: '台', precision: 0, serialized: true, enabled: true, warning: 0, version: 1 }],
  suppliers: [{ id: 's', name: '供货商', contact: '', phone: '' }],
  clients: [{ id: 'c', name: '联系人', company: '客户公司' }],
  devices: [{ id: 'device', productId: 'p', serial: 'SCAN-001', mac: 'MAC-001', state: 'delivered' }],
  documents: [{ id: 'doc', kind: 'dispatch', clientId: 'c', date: '2026-11-15', status: 'confirmed', version: 1, employee: '', note: '', lines: [{ productId: 'p', quantity: 1, deviceIds: ['device'], serials: [{ serial: 'SN-001', mac: '' }] }] }],
  movements: [{ id: 'm', documentId: 'doc', productId: 'p', kind: 'dispatch', quantity: -1, balance: 2, value: -109.5, createdAt: '2026-11-15T00:00:00+08:00' }],
};

describe('库存流水展示数据', () => {
  it('关联商品型号、客户公司和单据及设备序列号供搜索', () => {
    const details = movementDetails(data, data.movements[0]);
    expect(details.party).toBe('客户公司');
    for (const query of ['model-x', 'scan-001', 'mac-001', 'sn-001', '客户公司', 'doc']) expect(details.keywords).toContain(query);
    expect(details.serials).toEqual(['SN-001', 'SCAN-001', 'MAC-001']);
  });
  it('采购按供应商ID关联，缺少来源时仍保留流水', () => {
    const purchase = { ...data, documents: [{ ...data.documents[0], clientId: undefined, supplierId: 's' }] };
    expect(movementDetails(purchase, data.movements[0]).party).toBe('供货商');
    expect(movementDetails({ ...data, documents: [] }, data.movements[0]).document).toBeUndefined();
  });
  it('数量和成本明确正负，成本保持两位小数', () => {
    expect(signedMovement(1)).toBe('+1');
    expect(signedMovement(-0.5)).toBe('-0.5');
    expect(signedMovement(109.5, true)).toBe('+109.50');
    expect(signedMovement(-109.5, true)).toBe('-109.50');
    expect(signedMovement(0, true)).toBe('0.00');
  });
});
