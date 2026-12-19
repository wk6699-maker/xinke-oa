import { expect, it } from 'vitest';
import { fundsHistoryView, previewFundsHistory, reconcileFundsHistory, protectReconciledFundsHistory } from '../../server/funds-history.mjs';
import { fundsAccountsView, requireFundsAccount, saveFundsAccount } from '../../server/funds-accounts.mjs';

// 票 03：客户回款已改为登记即入账，资金核实列表不再包含客户回款。
// 核实链路本身仍服务工资与日常费用付款（票 04 处理），这里验证资金核实权限与
// 五类已入账来源「无核实动作」的边界。
function fixture() {
  return {
    users: [{ id: 'admin', role: '管理员', status: '正常' }, { id: 'accountant', role: '会计', status: '正常', permissionGroupId: 'finance' }],
    permissionGroups: [{ id: 'finance', permissions: ['fundsView', 'fundsReconcile', 'payment', 'paymentEdit'] }],
    payments: [{ id: 'p', amount: 12, paymentDate: '2026-11-02', method: '现金' }],
    funds: { schemaVersion: 1, version: 1, receiptReviews: { p: { status: 'pending', version: 1, accountId: 'a', history: [] } }, accounts: [{ id: 'a', version: 1, enabled: true, openingDate: '2026-11-01', openingBalanceMinor: 100, grants: [{ userId: 'accountant', rights: ['reconcile'] }] }], entries: [], audit: [], operations: {} },
  };
}

it('hides the five direct-posting sources from verification while keeping funds reconcile permissions intact', () => {
  const payload = fixture();
  payload.permissionGroups[0].permissions = ['fundsHistoryView'];
  Object.assign(payload, { clients: [{ id: 'client', company: '独立核实客户' }] });
  Object.assign(payload.payments[0], { clientId: 'client', docId: '2026110200001', note: '核实备注' });
  const view = fundsHistoryView(payload, 'accountant');
  expect(view.pending).toEqual([]);
  expect(view.verified).toEqual([]);
  expect(view.excluded).toEqual([]);
  expect(fundsAccountsView(payload, 'accountant').accounts[0].effectiveRights).toEqual(['reconcile']);
  for (const right of ['post', 'transfer', 'correct', 'view']) expect(() => requireFundsAccount(payload, 'accountant', 'a', right)).toThrow('权限');
  expect(() => saveFundsAccount(payload, 'accountant', {})).toThrow('权限');
});

it('refuses verification actions for customer receipts that already posted', () => {
  const payload = fixture();
  payload.funds.events = [{ id: 'event', type: 'funds.post', version: 1, sourceType: 'customerReceipt', sourceId: 'payment:p' }];
  const item = previewFundsHistory(payload, { includePosted: true }).pending[0];
  const request = { type: 'funds.reconcile', operationId: 'verify', version: 1, sourceVersion: 1, key: item.key, fingerprint: item.fingerprint, reason: '核对银行凭证', reviewVersion: 1, verificationAttachments: [{ id: 'proof', name: 'proof.png', url: '/uploads/proof' }], splits: [{ accountId: 'a', amountMinor: 1200 }] };
  expect(() => reconcileFundsHistory(payload, 'admin', request)).toThrow('无需资金核实');
});

it('requires funds history permission to read and to attempt reconciliation', () => {
  const payload = fixture();
  payload.permissionGroups[0].permissions = ['fundsReconcile'];
  expect(() => fundsHistoryView(payload, 'accountant')).toThrow('权限');
  expect(() => reconcileFundsHistory(payload, 'accountant', {})).toThrow('权限');
  payload.permissionGroups[0].permissions = ['fundsView', 'fundsReconcile', 'payment', 'paymentEdit'];
  expect(fundsHistoryView(payload, 'accountant').pending).toEqual([]);
  payload.permissionGroups[0].permissions = ['fundsView', 'payment', 'paymentEdit'];
  expect(() => fundsHistoryView(payload, 'accountant')).toThrow('权限');
});

it('leaves the funds payload untouched when refused', () => {
  const payload = fixture();
  const before = structuredClone(payload);
  expect(() => protectReconciledFundsHistory(payload, payload)).not.toThrow();
  expect(payload).toEqual(before);
});
