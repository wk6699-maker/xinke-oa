import { expect, it } from 'vitest';
import { previewFundsHistory, protectReconciledFundsHistory } from '../../server/funds-history.mjs';
import { fundsAccountsView, requireFundsAccount, saveFundsAccount } from '../../server/funds-accounts.mjs';

// 票 05：资金核实页签与核实/驳回/撤销命令全部下线，核实权限键与账户级 reconcile 权利仍保留。
// 这里验证账户级资金权限与已入账保护的边界。
function fixture() {
  return {
    users: [{ id: 'admin', role: '管理员', status: '正常' }, { id: 'accountant', role: '会计', status: '正常', permissionGroupId: 'finance' }],
    permissionGroups: [{ id: 'finance', permissions: ['fundsView', 'fundsReconcile', 'payment', 'paymentEdit'] }],
    payments: [{ id: 'p', amount: 12, paymentDate: '2026-11-02', method: '现金' }],
    funds: { schemaVersion: 1, version: 1, receiptReviews: { p: { status: 'pending', version: 1, accountId: 'a', history: [] } }, accounts: [{ id: 'a', version: 1, enabled: true, openingDate: '2026-11-01', openingBalanceMinor: 100, grants: [{ userId: 'accountant', rights: ['reconcile'] }] }], entries: [], audit: [], operations: {} },
  };
}

it('keeps the account reconcile grant effective while the verification view is gone', () => {
  const payload = fixture();
  expect(fundsAccountsView(payload, 'accountant').accounts[0].effectiveRights).toEqual(['view', 'reconcile']);
  for (const right of ['post', 'transfer', 'correct']) expect(() => requireFundsAccount(payload, 'accountant', 'a', right)).toThrow('权限');
  // 已按板块配置、只勾了账户流水：能看账户，不能维护账户。
  payload.permissionGroups[0].permissions = ['fundsView', 'fundsSectionPermissions', 'fundsLedgerView'];
  expect(() => saveFundsAccount(payload, 'accountant', { type: 'funds.account.save', operationId: 'save-denied', version: 1, data: { name: 'x', kind: 'cash', ownership: 'corporate', custodian: 'c', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 100, enabled: true, grants: [] } })).toThrow('权限');
  // 旧待核实回款的证据预览仍然可读，但不再有任何核实动作入口。
  const item = previewFundsHistory(payload, { includePosted: true }).pending.find(value => value.sourceType === 'customerReceipt');
  expect(item).toBeDefined();
});

it('does not grant account access from the funds history permission key', () => {
  const payload = fixture();
  payload.permissionGroups[0].permissions = ['fundsReconcile'];
  expect(() => requireFundsAccount(payload, 'accountant', 'a', 'post')).toThrow('权限');
  payload.permissionGroups[0].permissions = ['fundsView', 'fundsReconcile', 'payment', 'paymentEdit'];
  expect(() => requireFundsAccount(payload, 'accountant', 'a', 'post')).toThrow('权限');
  // 账户级 reconcile 授权仍然有效：与 fundsReconcile 权限键无关。
  expect(() => requireFundsAccount(payload, 'accountant', 'a', 'reconcile')).not.toThrow();
});

it('leaves the funds payload untouched when refused', () => {
  const payload = fixture();
  const before = structuredClone(payload);
  expect(() => protectReconciledFundsHistory(payload, payload)).not.toThrow();
  expect(payload).toEqual(before);
});
