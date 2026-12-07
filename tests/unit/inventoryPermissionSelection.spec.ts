import { describe, expect, it } from 'vitest';
import { updatePermissionSelection, type PermissionHierarchy } from '../../src/services/permissions';
import { inventoryScopeMarker, scopedInventoryPermissions } from '../../shared/inventory-permissions.mjs';
import { inventoryView } from '../../server/inventory.mjs';

const hierarchy: PermissionHierarchy = {
  clientSubPermissions: [], feeSubPermissions: [], paymentSubPermissions: [],
  costSubPermissions: [], infoSubPermissions: [], companyExpensePermissions: [],
  dailyExpenseSubPermissions: [], companyInfoSubPermissions: [],
};

describe('进销存权限选择与实际访问', () => {
  it('兼容已保存的仅含子权限分组，但不授予其他操作', () => {
    const payload = { users: [{ id: 'finance', role: '操作员', permissionGroupId: 'finance' }], permissionGroups: [{ id: 'finance', permissions: ['inventoryCost'] }] };
    const view = inventoryView(payload, 'finance');
    expect(view.permissions).toContain('inventory');
    expect(view.permissions).not.toContain('inventoryReverse');
    expect(view.permissions).not.toContain('inventoryDocumentDelete');
  });
  it('财务勾选成本查看后同时获得进销存入口和接口访问', () => {
    const permissions = updatePermissionSelection([], 'inventoryCost', true, hierarchy);
    expect(permissions).toContain('inventory');
    expect(() => inventoryView({
      users: [{ id: 'finance', role: '财务', permissionGroupId: 'finance' }],
      permissionGroups: [{ id: 'finance', permissions }],
    }, 'finance')).not.toThrow();
    expect(permissions).not.toContain('inventoryReverse');
  });
  it('关闭进销存父权限时清除所有子权限', () => {
    expect(updatePermissionSelection(['clients', 'inventory', 'inventoryCost', 'inventoryReverse'], 'inventory', false, hierarchy)).toEqual(['clients', inventoryScopeMarker]);
  });
  it('开启进销存父权限时选中全部子权限', () => {
    expect(updatePermissionSelection([], 'inventory', true, hierarchy)).toEqual(expect.arrayContaining(scopedInventoryPermissions.map(item => item.key)));
  });
  it('撤销和删除仍然独立，取消子权限不自动扩大权限', () => {
    const selected = updatePermissionSelection(['inventory', 'inventoryReverse', 'inventoryDocumentDelete'], 'inventoryReverse', false, hierarchy);
    expect(selected).toContain('inventoryDocumentDelete');
    expect(selected).toContain('inventory');
    expect(selected).not.toContain('inventoryReverse');
  });
});
