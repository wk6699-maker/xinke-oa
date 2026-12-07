import { describe, expect, it } from 'vitest';
import { hasInventoryPermission, upgradeInventoryPermissions, inventoryPermissionHierarchy, inventoryDocumentPermission } from '../../shared/inventory-permissions.mjs';
import { updatePermissionSelection, type PermissionHierarchy } from '../../src/services/permissions';
import { inventoryCommand } from '../../server/inventory.mjs';

const hierarchy: PermissionHierarchy = { clientSubPermissions: [], feeSubPermissions: [], paymentSubPermissions: [], costSubPermissions: [], infoSubPermissions: [], companyExpensePermissions: [], dailyExpenseSubPermissions: [], companyInfoSubPermissions: [] };
const marker = 'inventoryScopedPermissions';
function fixture(permissions: string[], kind = 'purchase') {
  return { users: [{ id: 'u', role: '操作员', permissionGroupId: 'g' }], permissionGroups: [{ id: 'g', permissions: ['inventory', marker, ...permissions] }], inventory: { products: [], locks: [], documents: [{ id: 'd', kind, status: 'cancelled', version: 1, lines: [] }], operations: {} } };
}

describe('independent inventory permissions', () => {
  it('enables only the selected page and its actions', () => {
    const selected = updatePermissionSelection([], 'inventoryPurchaseView', true, hierarchy);
    expect(selected).toEqual(expect.arrayContaining(['inventory', marker, 'inventoryPurchaseDraft', 'inventoryPurchaseDelete']));
    expect(selected).not.toContain('inventoryDispatchDraft');
    expect(selected).not.toContain('inventorySupplierManage');
  });
  it('keeps page visibility when the last action is disabled', () => {
    const selected = updatePermissionSelection(['inventory', marker, 'inventoryPurchaseView', 'inventoryPurchaseConfirm'], 'inventoryPurchaseConfirm', false, hierarchy);
    expect(selected).toContain('inventoryPurchaseView');
    expect(selected).not.toContain('inventoryPurchaseConfirm');
  });
  it('does not let legacy broad permissions bypass a disabled scoped action', () => {
    expect(hasInventoryPermission(['inventory', marker, 'inventoryDrafts'], 'inventoryDispatchDraft')).toBe(false);
    const selected = upgradeInventoryPermissions(['inventory', 'inventoryDrafts']);
    expect(selected).toContain('inventoryPurchaseDraft');
    expect(selected).not.toContain('inventoryDrafts');
    expect(hasInventoryPermission(selected.filter(key => key !== 'inventoryPurchaseDraft'), 'inventoryPurchaseDraft')).toBe(false);
  });
  it('does not grant inventory pages through unrelated supplier maintenance', () => {
    expect(hasInventoryPermission(['costSuppliers'], 'inventoryPurchaseView')).toBe(false);
  });
  for (const permission of ['financial', 'supplierPurchaseView', 'supplierReturnView', 'financialSupplierAccounting', 'supplierPaymentCreate', 'supplierRefundDelete'] as const) {
    it(`does not grant warehouse pages when enabling ${permission}`, () => {
      const selected = updatePermissionSelection([], permission, true, hierarchy);
      expect(selected).toContain('inventoryCost');
      expect(hasInventoryPermission(selected, 'inventoryPurchaseView')).toBe(false);
      expect(hasInventoryPermission(selected, 'inventoryStockView')).toBe(false);
    });
  }
  it('preserves existing legacy inventory access when adding finance access', () => {
    const selected = updatePermissionSelection(['inventory', 'inventoryDrafts'], 'supplierPurchaseView', true, hierarchy);
    expect(hasInventoryPermission(selected, 'inventoryPurchaseView')).toBe(true);
    expect(hasInventoryPermission(selected, 'inventoryDispatchDraft')).toBe(true);
  });
  it('defines a distinct action key for every supported document operation', () => {
    for (const group of inventoryPermissionHierarchy) for (const key of group.children) {
      if (!key.endsWith('Delete') || key === 'inventoryProductDelete' || key === 'inventorySupplierDelete') continue;
      expect(key).not.toBe('inventoryDocumentDelete');
    }
    expect(inventoryDocumentPermission('dispatch', 'reverse')).toBe('inventoryDispatchReverse');
  });
  for (const kind of ['purchase', 'dispatch', 'customerReturn', 'supplierReturn', 'opening', 'count', 'repair', 'scrap']) {
    it(`enforces scoped ${kind} deletion including idempotent replay`, () => {
      const permission = inventoryDocumentPermission(kind, 'delete');
      const request = { type: 'document.delete', operationId: 'delete', data: { id: 'd', version: 1 } };
      expect(() => inventoryCommand(fixture(['inventoryDocumentDelete'], kind), 'u', request)).toThrow('FORBIDDEN');
      const result = inventoryCommand(fixture([permission], kind), 'u', request);
      expect(result.payload.inventory.documents).toEqual([]);
      result.payload.permissionGroups[0].permissions = ['inventory', marker, 'inventoryDocumentDelete'];
      expect(() => inventoryCommand(result.payload, 'u', request)).toThrow('FORBIDDEN');
      const other = kind === 'purchase' ? 'inventoryDispatchDelete' : 'inventoryPurchaseDelete';
      expect(() => inventoryCommand(fixture([other], kind), 'u', request)).toThrow('FORBIDDEN');
    });
  }
});
