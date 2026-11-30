import { expect, it } from 'vitest';
import { fundsHistoryView, previewFundsHistory, reconcileFundsHistory, rejectSubmittedPayment, revokeFundsReconciliation } from '../../server/funds-history.mjs';
import { protectReconciledFundsHistory } from '../../server/funds-history.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';

function fixture() {
  const record = {
    id: 'rec1',
    recordNumber: 'JK-20261120-00001',
    type: '借出',
    borrowerId: 'b1',
    amountMinor: 380000,
    accountId: 'a1',
    occurredOn: '2026-11-20',
    externalDocNumber: 'JD-1',
    note: '临时周转',
    attachments: [{ id: 'att1', name: '借条', url: '/uploads/att1' }],
    status: 'pending',
    version: 1,
    reviewVersion: 0,
    createdBy: 'editor',
    createdAt: '2026-11-20T03:00:00.000Z',
    updatedBy: 'editor',
    updatedAt: '2026-11-20T03:00:00.000Z',
  };
  return {
    users: [
      { id: 'admin', role: '管理员', status: '正常' },
      { id: 'editor', role: '仓管', status: '正常', permissionGroupId: 'editor' },
      { id: 'viewer', role: '文员', status: '正常', permissionGroupId: 'viewer' },
    ],
    permissionGroups: [
      { id: 'editor', permissions: ['borrowingView', 'borrowingEdit', 'fundsHistoryView', 'fundsReconcile'] },
      { id: 'viewer', permissions: ['borrowingView'] },
    ],
    funds: {
      schemaVersion: 1,
      version: 3,
      accounts: [{ id: 'a1', name: '基本户', kind: 'bank', currency: 'CNY', enabled: true, version: 1, grants: [], openingDate: '2026-01-01', openingBalanceMinor: 1000000 }],
      events: [],
      entries: [],
      borrowers: [{ id: 'b1', name: '张三', cardLast4: '6789', bank: '工商银行', status: '启用', version: 1 }],
      borrowingRecords: [record],
      operations: {},
      audit: [],
    },
  };
}

const key = JSON.stringify(['borrowing', 'borrowing:rec1']);

it('put borrowing records into the pending reconciliation list with borrow labels', () => {
  const payload = fixture();
  const preview = previewFundsHistory(payload);
  const item = preview.pending.find(value => value.key === key);
  expect(item).toMatchObject({ sourceType: 'borrowing', sourceId: 'borrowing:rec1', amountMinor: 380000, occurredOn: '2026-11-20', method: null, status: 'pending' });
  expect(item?.issues).toContain('methodEvidenceMissing');
  const sources = fundsHistoryView(payload, 'editor').pending.map(value => value.source).filter(Boolean);
  expect(sources[0]).toMatchObject({ label: '借款·借出', counterpartyName: '张三', note: '临时周转', records: [{ sourceNumber: 'JK-20261120-00001', date: '2026-11-20' }] });
});

it('requires attestation and a single matching account before reconciliation', () => {
  const payload = fixture();
  const item = fundsHistoryView(payload, 'editor').pending[0];
  const base = { type: 'funds.reconcile', key, fingerprint: item.fingerprint, version: payload.funds.version, sourceVersion: 1, splits: [{ accountId: 'a1', amountMinor: 380000 }], reason: '借款凭证' };
  expect(() => reconcileFundsHistory(payload, 'editor', base)).toThrow('历史来源证据不完整');
  expect(() => reconcileFundsHistory(payload, 'editor', { ...base, supplement: { method: '银行转账' } })).toThrow('请上传核实凭证附件');
  expect(() => reconcileFundsHistory(payload, 'editor', { ...base, supplement: { method: '银行转账' }, verificationAttachments: [{ id: 'v1', name: '凭证', url: '/uploads/v1' }], splits: [{ accountId: 'a2', amountMinor: 380000 }] })).toThrow('核实账户须与借款记录选择的账户一致');
  expect(() => reconcileFundsHistory(payload, 'viewer', { ...base, supplement: { method: '银行转账' } })).toThrow(/无历史资金核实权限/);
});

it('reconciles as an outflow, locks the record and supports revoke plus re-reconcile', () => {
  const payload = fixture();
  const item = fundsHistoryView(payload, 'editor').pending[0];
  const command = {
    type: 'funds.reconcile', operationId: 'reconcile-1', key, fingerprint: item.fingerprint, version: payload.funds.version, sourceVersion: 1,
    splits: [{ accountId: 'a1', amountMinor: 380000 }], reason: '借款凭证',
    supplement: { method: '银行转账' },
    verificationAttachments: [{ id: 'v1', name: '凭证', url: '/uploads/v1' }],
  };
  const result = reconcileFundsHistory(payload, 'editor', command);
  const verified = Object.assign(payload, result.payload);
  expect(verified.funds.borrowingRecords[0]).toMatchObject({ status: 'verified', verifiedBy: 'editor' });
  expect(verified.funds.events.at(-1)).toMatchObject({ sourceType: 'borrowing', sourceId: 'borrowing:rec1', direction: 'out', amountMinor: 380000, method: '银行转账', historical: true });
  expect(fundsBalanceMinor(verified, 'a1')).toBe(1000000 - 380000);
  expect(() => protectReconciledFundsHistory(verified, { ...verified, funds: { ...verified.funds, borrowingRecords: [{ ...verified.funds.borrowingRecords[0], amountMinor: 400000 }] } })).toThrow(/不可直接修改/);

  const revoke = revokeFundsReconciliation(verified, 'editor', {
    type: 'funds.reconcile.revoke', operationId: 'revoke-1', eventId: verified.funds.events.at(-1).id, eventVersion: verified.funds.events.at(-1).version, version: verified.funds.version, reason: '误核实',
  });
  const revoked = Object.assign(verified, revoke.payload);
  expect(revoked.funds.borrowingRecords[0]).toMatchObject({ status: 'pending' });
  expect(fundsBalanceMinor(revoked, 'a1')).toBe(1000000);

  const again = fundsHistoryView(revoked, 'editor').pending.find(value => value.key === key);
  expect(again).toBeTruthy();
  const second = reconcileFundsHistory(revoked, 'editor', { ...command, operationId: 'reconcile-2', version: revoked.funds.version, fingerprint: again.fingerprint });
  expect(Object.assign(revoked, second.payload).funds.borrowingRecords[0].status).toBe('verified');
});

it('rejects a borrowing record and blocks reconciliation until resubmitted', () => {
  const payload = fixture();
  const item = fundsHistoryView(payload, 'editor').pending[0];
  const rejected = rejectSubmittedPayment(payload, 'editor', {
    type: 'funds.payment.reject', operationId: 'reject-1', key, version: payload.funds.version, fingerprint: item.fingerprint, reviewVersion: 1, reason: '凭证不足',
  });
  const next = Object.assign(payload, rejected.payload);
  expect(next.funds.borrowingRecords[0]).toMatchObject({ status: 'rejected', rejectionReason: '凭证不足' });
  const rejectedItem = fundsHistoryView(next, 'editor').pending.find(value => value.key === key);
  expect(rejectedItem).toBeTruthy();
  expect(() => reconcileFundsHistory(next, 'editor', { type: 'funds.reconcile', key, fingerprint: rejectedItem.fingerprint, version: next.funds.version, sourceVersion: 1, supplement: { method: '银行转账' }, splits: [{ accountId: 'a1', amountMinor: 380000 }], verificationAttachments: [{ id: 'v1', name: '凭证', url: '/uploads/v1' }], reason: '借款凭证' })).toThrow('借款记录已驳回');
});

it('requires the funds reconcile permission instead of the borrowing edit permission', () => {
  const payload = fixture();
  payload.users.push({ id: 'lender', role: '仓管', status: '正常', permissionGroupId: 'lender' });
  payload.permissionGroups.push({ id: 'lender', permissions: ['borrowingView', 'borrowingEdit'] });
  expect(() => fundsHistoryView(payload, 'lender')).toThrow(/无历史资金核实权限/);
  expect(() => reconcileFundsHistory(payload, 'lender', {
    type: 'funds.reconcile', key, fingerprint: fundsHistoryView(payload, 'editor').pending[0].fingerprint, version: payload.funds.version, sourceVersion: 1,
    splits: [{ accountId: 'a1', amountMinor: 380000 }], supplement: { method: '银行转账' },
    verificationAttachments: [{ id: 'v1', name: '凭证', url: '/uploads/v1' }], reason: '借款凭证',
  })).toThrow(/无历史资金核实权限/);
});

it('exposes the borrowing attachments for proof reuse and stores them on verification', () => {
  const payload = fixture();
  const item = fundsHistoryView(payload, 'editor').pending[0];
  expect(item.attachments).toEqual([{ id: 'att1', name: '借条', url: '/uploads/att1' }]);
  const result = reconcileFundsHistory(payload, 'editor', {
    type: 'funds.reconcile', operationId: 'reuse-1', key, fingerprint: item.fingerprint, version: payload.funds.version, sourceVersion: 1,
    splits: [{ accountId: 'a1', amountMinor: 380000 }], supplement: { method: '银行转账' },
    verificationAttachments: item.attachments, reason: '复用记录凭证',
  });
  const next = Object.assign(payload, result.payload);
  expect(next.funds.borrowingRecords[0]).toMatchObject({ status: 'verified' });
  expect(next.funds.borrowingRecords[0].verificationAttachments).toEqual([{ id: 'att1', name: '借条', url: '/uploads/att1' }]);
});
