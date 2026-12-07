import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { usePermissionModule } from '../../src/hooks/usePermissionModule';
import type { User, PermissionGroup } from '../../src/types/domain';

function permissions(user: User | null, groups: PermissionGroup[] = []) {
  let result: ReturnType<typeof usePermissionModule>;
  function Probe() { result = usePermissionModule(user, groups, 'cost'); return null; }
  renderToStaticMarkup(createElement(Probe));
  return result!;
}
const user: User = { id: 'u', name: 'Test', username: 'test', email: '', phone: '', role: '操作员', status: '正常' };

describe('default permission boundaries', () => {
  it('keeps cost payment actions independent from cost editing and read-only roles', () => {
    const groups: PermissionGroup[] = [{ id: 'finance', name: 'Finance', permissions: ['clients', 'costPaymentStatistics', 'costPaymentEdit'] }];
    const access = permissions({ ...user, permissionGroupId: 'finance' }, groups);
    expect(access.canViewCostPaymentStatistics).toBe(true);
    expect(access.canEditCostPayment).toBe(true);
    expect(access.canCreateCostPayment).toBe(false);
    expect(access.canDeleteCostPayment).toBe(false);
    expect(access.canEditCost).toBe(false);
    const viewer = permissions({ ...user, role: '查看者', permissionGroupId: 'finance' }, groups);
    expect(viewer.canViewCostPaymentStatistics).toBe(true);
    expect(viewer.canEditCostPayment).toBe(false);
    expect(permissions({ ...user, permissionGroupId: 'legacy' }, [{ id: 'legacy', name: 'Legacy', permissions: ['cost', 'costEdit'] }]).canViewCostPaymentStatistics).toBe(false);
  });
  it('honors customer cost and profit grants without inventory cost access', () => {
    const access = permissions({ ...user, permissionGroupId: 'sales' }, [{ id: 'sales', name: '销售与技术', permissions: ['dashboard', 'cost', 'clientProfitAnalysis'] }]);
    expect(access.canViewCost).toBe(true);
    expect(access.canViewClientProfitAnalysis).toBe(true);
    expect(access.canAccess('inventoryCost')).toBe(false);
    expect(access.canCreateCost).toBe(false);
  });
  it('shows inventory for a finance group with a saved child permission', () => {
    const access = permissions({ ...user, permissionGroupId: 'finance' }, [{ id: 'finance', name: '财务', permissions: ['inventoryCost'] }]);
    expect(access.canViewInventory).toBe(true);
    expect(access.canAccess('inventoryReverse')).toBe(false);
    expect(access.canAccess('inventoryDocumentDelete')).toBe(false);
  });
  it('denies legacy and inventory access without a resolved permission group', () => {
    for (const session of [null, user, { ...user, permissionGroupId: 'missing' }]) {
      const access = permissions(session);
      expect(access.canViewClients).toBe(false);
      expect(access.canCreateFee).toBe(false);
      expect(access.canViewInventory).toBe(false);
    }
  });
  it('denies disabled administrators', () => {
    expect(permissions({ ...user, role: '管理员', status: '停用' }).canViewClients).toBe(false);
  });
  it('preserves administrator and explicitly granted operator access', () => {
    expect(permissions({ ...user, role: '管理员' }).canCreateFee).toBe(true);
    const access = permissions({ ...user, permissionGroupId: 'g' }, [{ id: 'g', name: 'Test', permissions: ['clients', 'feeCreate'] }]);
    expect(access.canViewClients).toBe(true);
    expect(access.canCreateFee).toBe(true);
    expect(access.canDeleteClient).toBe(false);
  });
});
