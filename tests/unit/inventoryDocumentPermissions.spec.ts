import { expect, it } from 'vitest';
import { inventoryCommand } from '../../server/inventory.mjs';

function fixture(permissions: string[], kind = 'purchase', status = 'cancelled') {
  return {
    users: [{ id: 'u', role: '操作员', permissionGroupId: 'g' }],
    permissionGroups: [{ id: 'g', permissions: ['inventory', ...permissions] }],
    inventory: { products: [], documents: [{ id: 'd', kind, status, version: 1, lines: [] }], balances: [], devices: [], movements: [], refunds: [], locks: [], operations: {} },
    records: [], payments: [], costs: [], suppliers: [],
  };
}

const deletion = { type: 'document.delete', operationId: 'delete', data: { id: 'd', version: 1 } };
const reversal = { type: 'document.reverse', operationId: 'reverse', data: { id: 'd', version: 1 } };

for (const kind of ['purchase', 'dispatch', 'opening', 'count', 'repair', 'scrap', 'customerReturn', 'supplierReturn']) {
  it(`allows deletion of cancelled ${kind} with only delete permission and rechecks replay`, () => {
    const saved = inventoryCommand(fixture(['inventoryDocumentDelete'], kind), 'u', deletion);
    expect(saved.payload.inventory.documents).toEqual([]);
    expect(inventoryCommand(saved.payload, 'u', deletion).replay).toBe(true);
    saved.payload.permissionGroups[0].permissions = ['inventory', 'inventoryReverse', 'inventoryDrafts'];
    expect(() => inventoryCommand(saved.payload, 'u', deletion)).toThrow('FORBIDDEN');
  });
}

it('does not grant delete through reverse or draft maintenance permissions', () => {
  expect(() => inventoryCommand(fixture(['inventoryReverse', 'inventoryDrafts']), 'u', deletion)).toThrow('FORBIDDEN');
});

it('does not grant reverse through delete permission', () => {
  expect(() => inventoryCommand(fixture(['inventoryDocumentDelete'], 'purchase', 'confirmed'), 'u', reversal)).toThrow('FORBIDDEN');
});

it('allows reverse with only reverse permission', () => {
  const saved = inventoryCommand(fixture(['inventoryReverse'], 'purchase', 'confirmed'), 'u', reversal);
  expect(saved.payload.inventory.documents[0].status).toBe('reversed');
});

it('still rejects deleting confirmed documents', () => {
  expect(() => inventoryCommand(fixture(['inventoryDocumentDelete'], 'purchase', 'confirmed'), 'u', deletion)).toThrow();
});
