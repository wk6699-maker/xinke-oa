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
