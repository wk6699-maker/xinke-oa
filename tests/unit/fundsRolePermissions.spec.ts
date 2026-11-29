import { describe, expect, it } from 'vitest';
import { updateFundsAccountPermissionSelection as toggle } from '../../src/components/FundsPermissionGroup';
import { fundsPermissions } from '../../src/types/funds';
import { fundsAccountsView, requireFundsAccount, saveFundsAccount } from '../../server/funds-accounts.mjs';

describe('role grouped funds permissions', () => {
  it('selects global operations without account scopes', () => {
    const selected = toggle(['clients'], 'fundsView', true);
    for (const permission of fundsPermissions) expect(selected).toContain(permission.key);
    expect(selected.some(key => key.startsWith('fundsAccount:'))).toBe(false);
    expect(toggle(selected, 'fundsView', false)).toEqual(['clients', 'financial']);
  });
  it('enables only the matching operation and required view scope', () => {
    expect(toggle([], 'fundsPost', true)).toEqual(expect.arrayContaining(['fundsView', 'fundsPost']));
    expect(toggle([], 'fundsPost', true)).not.toContain('fundsTransfer');
    expect(toggle(['fundsView', 'fundsPost', 'fundsExport'], 'fundsPost', false)).not.toContain('fundsPost');
  });
  it('selects all current accounts, and clears stale account scopes on group removal', () => {
    const selected = toggle(['clients'], 'fundsView', true, ['a', 'b']);
    expect(selected).toContain('fundsTransfer');
    expect(toggle(['fundsView'], 'fundsAuthorization', true)).toEqual(expect.arrayContaining(fundsPermissions.map(item => item.key)));
    expect(toggle(selected, 'fundsAuthorization', false)).toEqual(['clients', 'financial']);
    expect(toggle([...selected, 'fundsAccount:old:view'], 'fundsView', false, ['a', 'b'])).toEqual(['clients', 'financial']);
  });
  it('enforces role account grants server-side and immediately revokes them on role change', () => {
    const payload = {
      users: [{ id: 'admin', role: '管理员', status: '正常' }, { id: 'clerk', role: '出纳', status: '正常', permissionGroupId: 'cashier' }, { id: 'peer', role: '出纳', status: '正常', permissionGroupId: 'cashier' }],
      permissionGroups: [{ id: 'cashier', permissions: ['fundsView', 'fundsPost'] }],
    };
    const saved = saveFundsAccount(payload, 'admin', { type: 'funds.account.save', operationId: 'role-account', version: 1, data: {
      name: '测试账户', kind: 'cash', ownership: 'corporate', custodian: '测试', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-24', openingBalanceMinor: 0, enabled: true, grants: [],
    } });
    const id = saved.result.account.id;
    const next = saved.payload;
    expect(fundsAccountsView(next, 'clerk').accounts).toHaveLength(1);
    for (const user of ['clerk', 'peer']) {
      expect(fundsAccountsView(next, user).accounts).toHaveLength(1);
      expect(requireFundsAccount(next, user, id, 'post').id).toBe(id);
      expect(() => requireFundsAccount(next, user, id, 'export')).toThrow('权限');
    }
    next.permissionGroups[0].permissions = [`fundsAccount:${id}:view`, `fundsAccount:${id}:post`, 'fundsView'];
    expect(() => requireFundsAccount(next, 'clerk', id, 'post')).toThrow('权限');
    next.users[1].permissionGroupId = 'missing';
    next.users[1].role = '其他角色';
    expect(fundsAccountsView(next, 'admin').accounts).toHaveLength(1);
    expect(() => fundsAccountsView(next, 'clerk')).toThrow('权限');
  });
});
