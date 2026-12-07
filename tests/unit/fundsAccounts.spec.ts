import { describe, expect, it } from 'vitest';
import { fundsAccountState, fundsAccountsView, requireFundsAccount, saveFundsAccount } from '../../server/funds-accounts.mjs';

function fixture() {
  const payload = {
    users: [{ id: 'admin', role: '管理员', status: '正常' }, { id: 'cashier', role: '出纳', status: '正常', permissionGroupId: 'cashier' }, { id: 'other', role: '库管', status: '正常' }],
    permissionGroups: [{ id: 'cashier', permissions: ['fundsView', 'fundsPost'] }],
  };
  const command = { type: 'funds.account.save', operationId: 'create', version: 1, data: {
    name: 'Operating account', kind: 'bank', ownership: 'corporate', custodian: 'Company', institution: 'Bank', last4: '1234', currency: 'CNY',
    openingDate: '2026-11-22', openingBalanceMinor: 10000, enabled: true, grants: [{ userId: 'cashier', rights: ['view', 'post'] }],
  } };
  return { payload, command };
}

describe('funds account candidate transitions', () => {
  it('persists five account categories and separate corporate bank accounts', () => {
    const { payload, command } = fixture();
    let current = payload;
    const categories = [
      { kind: 'bank', ownership: 'corporate', name: 'Company bank A' },
      { kind: 'bank', ownership: 'corporate', name: 'Company bank B' },
      { kind: 'bank', ownership: 'private', name: 'Personal bank' },
      { kind: 'cash', ownership: 'corporate', name: 'Cash' },
      { kind: 'wechat', ownership: 'corporate', name: 'WeChat' },
      { kind: 'alipay', ownership: 'corporate', name: 'Alipay' },
    ];
    categories.forEach((category, index) => {
      current = saveFundsAccount(current, 'admin', {
        ...command, operationId: `category-${index}`, version: index + 1,
        data: { ...command.data, ...category, openingBalanceMinor: (index + 1) * 10000 },
      }).payload;
    });
    const restored = JSON.parse(JSON.stringify(current));
    const accounts = fundsAccountsView(restored, 'cashier').accounts;
    expect(accounts).toHaveLength(6);
    expect(new Set(accounts.map(account => account.id)).size).toBe(6);
    categories.forEach((category, index) => {
      expect(accounts.find(account => account.name === category.name)).toMatchObject({
        ...category, openingBalanceMinor: (index + 1) * 10000,
      });
    });
  });

  it('does not auto-create accounts or change the original payload; exact replay is idempotent', () => {
    const { payload, command } = fixture();
    const before = structuredClone(payload);
    expect(fundsAccountState(payload).accounts).toEqual([]);
    const saved = saveFundsAccount(payload, 'admin', command);
    expect(payload).toEqual(before);
    expect(saved.result.account).toMatchObject({ version: 1, currency: 'CNY', openingBalanceMinor: 10000, createdBy: 'admin', last4: '1234' });
    expect(saved.payload.funds.audit).toHaveLength(1);
    const adminView = fundsAccountsView(saved.payload, 'admin');
    expect(adminView.audit).toHaveLength(1);
    adminView.audit[0].after.name = 'must not mutate stored audit';
    expect(saved.payload.funds.audit[0].after.name).toBe('Operating account');
    expect(fundsAccountsView(saved.payload, 'cashier').audit).toEqual([]);
    const replay = saveFundsAccount(JSON.parse(JSON.stringify(saved.payload)), 'admin', command);
    expect(replay.replay).toBe(true);
    expect(replay.result).toEqual(saved.result);
    expect(replay.payload.funds.accounts).toHaveLength(1);
    expect(() => saveFundsAccount(saved.payload, 'admin', { ...command, data: { ...command.data, name: 'different' } })).toThrow('不同请求');
    expect(() => saveFundsAccount(saved.payload, 'admin', { ...command, operationId: 'stale' })).toThrow('版本');
  });

  it('requires role operation permissions independently of legacy account grants', () => {
    const { payload, command } = fixture();
    const saved = saveFundsAccount(payload, 'admin', command);
    const id = saved.result.account.id;
    expect(requireFundsAccount(saved.payload, 'cashier', id, 'post').id).toBe(id);
    expect(() => requireFundsAccount(saved.payload, 'cashier', id, 'transfer')).toThrow('权限');
    expect(() => requireFundsAccount(saved.payload, 'other', id, 'view')).toThrow('权限');
    saved.payload.permissionGroups[0].permissions = ['fundsView', 'fundsSectionPermissions', 'fundsLedgerView'];
    expect(() => saveFundsAccount(saved.payload, 'cashier', command)).toThrow('权限');
    expect(fundsAccountsView(saved.payload, 'cashier').accounts[0]).not.toHaveProperty('grants');
    saved.payload.permissionGroups[0].permissions = ['fundsView'];
    expect(() => requireFundsAccount(saved.payload, 'cashier', id, 'post')).toThrow('权限');
    saved.payload.funds.accounts[0].grants = [];
    expect(fundsAccountsView(saved.payload, 'cashier').accounts).toHaveLength(1);
    saved.payload.users[0].status = '停用';
    expect(() => saveFundsAccount(saved.payload, 'admin', command)).toThrow('用户不可用');
  });

  it('allows account section maintenance without exposing or changing personnel grants', () => {
    const { payload, command } = fixture();
    payload.permissionGroups[0].permissions = ['fundsView', 'fundsSectionPermissions', 'fundsAccountsView'];
    const created = saveFundsAccount(payload, 'cashier', { ...command, data: { ...command.data, grants: [] } });
    expect(created.result.account.createdBy).toBe('cashier');
    expect(created.result.account).not.toHaveProperty('grants');
    const stored = saveFundsAccount(payload, 'admin', command);
    const edit = { ...command, operationId: 'edit', version: 2, data: { ...command.data, id: stored.result.account.id, version: 1, name: 'Updated', reason: 'Update account', grants: [] } };
    const updated = saveFundsAccount(stored.payload, 'cashier', edit);
    expect(updated.payload.funds.accounts[0].grants).toEqual(command.data.grants);
    expect(updated.result.account).not.toHaveProperty('grants');
    expect(() => saveFundsAccount(stored.payload, 'cashier', { ...edit, data: { ...edit.data, grants: command.data.grants } })).toThrow('授权');
  });

  it('rejects unsupported, sensitive, invalid or unsafe account data without mutation', () => {
    const { payload, command } = fixture();
    for (const data of [
      { currency: 'USD' }, { kind: 'other' }, { ownership: '' }, { name: ' ' }, { last4: '622200001234' }, { accountNumber: 'secret' },
      { openingDate: '2026-02-30' }, { openingBalanceMinor: 1.2 }, { openingBalanceMinor: Number.MAX_SAFE_INTEGER + 1 },
      { grants: [{ userId: 'missing', rights: ['view'] }] }, { grants: [{ userId: 'cashier', rights: ['all'] }] },
    ]) {
      expect(() => saveFundsAccount(payload, 'admin', { ...command, data: { ...command.data, ...data } })).toThrow();
      expect(payload).not.toHaveProperty('funds');
    }
    expect(() => fundsAccountState({ funds: {} })).toThrow('结构异常');
    expect(saveFundsAccount(payload, 'admin', { ...command, data: { ...command.data, openingBalanceMinor: -100 } }).result.account.openingBalanceMinor).toBe(-100);
  });

  it('retains disabled account history and locks opening data once an entry exists', () => {
    const { payload, command } = fixture();
    const saved = saveFundsAccount(payload, 'admin', command);
    saved.payload.funds.entries.push({ accountId: saved.result.account.id });
    const edit = { ...command, operationId: 'disable', version: 2, data: { ...command.data, id: saved.result.account.id, version: 1, enabled: false, reason: 'No longer used' } };
    expect(() => saveFundsAccount(saved.payload, 'admin', { ...edit, data: { ...edit.data, openingBalanceMinor: 0 } })).toThrow('不可直接修改');
    expect(() => saveFundsAccount(saved.payload, 'admin', { ...edit, data: { ...edit.data, reason: '' } })).toThrow('原因');
    const disabled = saveFundsAccount(saved.payload, 'admin', edit);
    expect(disabled.payload.funds.accounts).toHaveLength(1);
    expect(disabled.payload.funds.audit.at(-1)).toMatchObject({ actorId: 'admin', reason: 'No longer used', before: { enabled: true }, after: { enabled: false } });
    expect(fundsAccountsView(disabled.payload, 'cashier').accounts).toHaveLength(1);
    expect(() => requireFundsAccount(disabled.payload, 'cashier', saved.result.account.id, 'post')).toThrow('停用');
    expect(() => saveFundsAccount(disabled.payload, 'admin', { ...command, operationId: 'duplicate', version: 3 })).toThrow('名称已存在');
    expect(() => saveFundsAccount(disabled.payload, 'admin', { ...edit, type: 'funds.account.delete' })).toThrow('命令不正确');
  });
});
