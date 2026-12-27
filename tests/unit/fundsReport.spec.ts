import { expect, it } from 'vitest';
import { fundsLedgerView, fundsTransfersView } from '../../server/funds-report.mjs';

function fixture() {
  return {
    users: [{ id: 'admin', role: '管理员', status: '正常' }, { id: 'reader', role: '会计', status: '正常', permissionGroupId: 'finance' }],
    permissionGroups: [{ id: 'finance', permissions: ['fundsView', 'fundsExport'] }],
    funds: { schemaVersion: 1, version: 1, accounts: ['a', 'b'].map(id => ({ id, version: 1, name: id, openingDate: '2026-11-01', openingBalanceMinor: 1000, grants: id === 'a' ? [{ userId: 'reader', rights: ['view'] }] : [] })), entries: [
      { id: 'old', eventId: 'x', accountId: 'a', occurredOn: '2026-10-31', amountMinor: -200, affectsBalance: false, kind: 'expense' },
      { id: 'before', eventId: 'x', accountId: 'a', occurredOn: '2026-11-01', amountMinor: 500, kind: 'income' },
      { id: 'in', eventId: 'x', accountId: 'a', occurredOn: '2026-11-02', amountMinor: 100, kind: 'income' },
      { id: 'out', eventId: 'x', accountId: 'a', occurredOn: '2026-11-02', amountMinor: -50, kind: 'expense' },
      { id: 'transfer', eventId: 'x', accountId: 'a', occurredOn: '2026-11-02', amountMinor: -300, kind: 'transferOut' },
      { id: 'reverse', eventId: 'x', accountId: 'a', occurredOn: '2026-11-02', amountMinor: 300, kind: 'reversal' },
      { id: 'later', eventId: 'x', accountId: 'a', occurredOn: '2026-11-03', amountMinor: 200, kind: 'income' },
      { id: 'private', eventId: 'secret', accountId: 'b', occurredOn: '2026-11-02', amountMinor: 99999, kind: 'income' },
    ], audit: [], operations: {} },
  };
}

it('computes period opening and closing without treating local net or transfers as income', () => {
  const payload = fixture();
  const before = structuredClone(payload);
  const report = fundsLedgerView(payload, 'reader', { accountId: 'a', from: '2026-11-02', to: '2026-11-02' });
  expect(report).toMatchObject({ openingMinor: 1500, incomeMinor: 100, expenseMinor: 50, transferOutMinor: 300, reversalMinor: 300, netMinor: 50, closingMinor: 1550 });
  expect(report.entries).toHaveLength(4);
  expect(payload).toEqual(before);
  expect(JSON.stringify(report)).not.toContain('secret');
});

it('defaults to all accounts, keeps account identities and sums report amounts', () => {
  const payload = fixture();
  const all = fundsLedgerView(payload, 'reader');
  expect(fundsLedgerView(payload, 'reader', { accountId: '' })).toEqual(all);
  const a = fundsLedgerView(payload, 'reader', { accountId: 'a' });
  const b = fundsLedgerView(payload, 'reader', { accountId: 'b' });
  expect(all.entries).toHaveLength(a.entries.length + b.entries.length);
  expect(all.entries.find(entry => entry.id === 'private')).toMatchObject({ accountId: 'b', accountName: 'b' });
  expect(all.closingMinor).toBe(a.closingMinor + b.closingMinor);
  expect(all.incomeMinor).toBe(a.incomeMinor + b.incomeMinor);
  payload.permissionGroups[0].permissions = ['fundsView'];
  expect(() => fundsLedgerView(payload, 'reader', {}, 'export')).toThrow('权限');
  payload.permissionGroups[0].permissions = [];
  expect(() => fundsLedgerView(payload, 'reader')).toThrow('权限');
});

it('excludes accounts opened after the requested end date from the aggregate', () => {
  const payload = fixture();
  payload.funds.accounts[1].openingDate = '2026-12-01';
  expect(fundsLedgerView(payload, 'reader', { to: '2026-11-02' }).closingMinor).toBe(fundsLedgerView(payload, 'reader', { accountId: 'a', to: '2026-11-02' }).closingMinor);
});

it('checks account scope and independent export grants and rejects invalid ranges', () => {
  const payload = fixture();
  expect(fundsLedgerView(payload, 'reader', { accountId: 'b' }).entries).toHaveLength(1);
  expect(() => fundsLedgerView(payload, 'reader', { accountId: 'a' }, 'export')).not.toThrow();
  payload.permissionGroups[0].permissions = ['fundsView'];
  expect(() => fundsLedgerView(payload, 'reader', { accountId: 'a' }, 'export')).toThrow('权限');
  expect(() => fundsLedgerView(payload, 'admin', { accountId: 'a', from: '2026-11-03', to: '2026-11-02' })).toThrow('开始日期');
  expect(() => fundsLedgerView(payload, 'admin', { accountId: 'a', to: '2026-10-31' })).toThrow('期初日期');
  expect(() => fundsLedgerView(payload, 'admin', { accountId: 'a', from: '2026-02-30' })).toThrow('日期');
  expect(fundsLedgerView(payload, 'admin', { accountId: 'a', from: '2026-10-01' }).from).toBe('2026-11-01');
});

it('projects transfers only when both accounts are visible and respects independent correction permissions', () => {
  const payload = fixture();
  expect(fundsTransfersView(payload, 'reader').transfers).toEqual([]);
  const transfer = { id: 'move', version: 1, type: 'transfer', fromAccountId: 'a', toAccountId: 'b', amountMinor: 100, feeMinor: 0, occurredOn: '2026-11-02', note: 'Fixture', actorId: 'secret-actor', privateField: 'not-for-view' };
  const withEvents = { ...payload, funds: { ...payload.funds, events: [transfer] } };
  expect(fundsTransfersView(withEvents, 'reader').transfers[0]).toMatchObject({ id: 'move', canCorrect: false });
  expect(fundsTransfersView(withEvents, 'admin').transfers[0]).toMatchObject({ id: 'move', canCorrect: true, corrected: false });
  expect(JSON.stringify(fundsTransfersView(withEvents, 'admin'))).not.toContain('not-for-view');
  payload.funds.accounts[1].grants = [{ userId: 'reader', rights: ['view', 'correct'] }];
  payload.funds.accounts[0].grants[0].rights.push('correct');
  expect(fundsTransfersView(withEvents, 'reader').transfers[0].canCorrect).toBe(false);
  payload.permissionGroups[0].permissions.push('fundsCorrect');
  expect(fundsTransfersView(withEvents, 'reader').transfers[0].canCorrect).toBe(true);
  const corrected = { ...withEvents, funds: { ...withEvents.funds, events: [transfer, { id: 'reversal', type: 'transferReversal', reversesEventId: 'move', reason: 'Verified correction' }] } };
  expect(fundsTransfersView(corrected, 'reader').transfers[0]).toMatchObject({ canCorrect: false, corrected: true, correctionReason: 'Verified correction' });
  payload.permissionGroups[0].permissions = [];
  expect(() => fundsTransfersView(withEvents, 'reader')).toThrow('查看权限');
});

it('reports totals for the selected business source only, without mixing account opening balance', () => {
  const payload = fixture();
  payload.payments = [{ id: 'in', clientId: 'client', docId: 'fee', amount: 1, paymentDate: '2026-11-02', method: '现金' }];
  payload.costs = [{ id: 'out', docId: 'fee', clientId: 'client', paymentRecords: [{ id: 'part', amount: 1 }] }];
  payload.funds.events = [
    { id: 'ev-in', sourceType: 'customerReceipt', sourceId: 'payment:in' },
    { id: 'ev-out', sourceType: 'costPayment', sourceId: 'cost:part' },
    { id: 'ev-transfer', sourceType: 'customerReceipt', sourceId: 'payment:in' },
  ];
  payload.funds.entries = [
    { id: 'before', eventId: 'ev-in', accountId: 'a', occurredOn: '2026-11-01', amountMinor: 500, kind: 'income' },
    { id: 'in', eventId: 'ev-in', accountId: 'a', occurredOn: '2026-11-02', amountMinor: 100, kind: 'income' },
    { id: 'out', eventId: 'ev-out', accountId: 'a', occurredOn: '2026-11-02', amountMinor: -50, kind: 'expense' },
    { id: 'unlinked', eventId: 'ev-missing', accountId: 'a', occurredOn: '2026-11-03', amountMinor: 999, kind: 'income' },
    { id: 'later', eventId: 'ev-in', accountId: 'a', occurredOn: '2026-11-04', amountMinor: 200, kind: 'income' },
  ];
  const all = fundsLedgerView(payload, 'admin', { accountId: 'a', from: '2026-11-02', to: '2026-11-03' });
  expect(all).toMatchObject({ openingMinor: 1500, incomeMinor: 1099, expenseMinor: 50, netMinor: 1049, closingMinor: 2549 });
  const receipt = fundsLedgerView(payload, 'admin', { accountId: 'a', from: '2026-11-02', to: '2026-11-03', sourceType: 'customerReceipt' });
  expect(receipt).toMatchObject({ openingMinor: 500, incomeMinor: 100, expenseMinor: 0, transferInMinor: 0, transferOutMinor: 0, reversalMinor: 0, netMinor: 100, closingMinor: 600 });
  expect(receipt.entries.map(entry => entry.id)).toEqual(['in']);
  const cost = fundsLedgerView(payload, 'admin', { accountId: 'a', from: '2026-11-02', to: '2026-11-03', sourceType: 'costPayment' });
  expect(cost).toMatchObject({ openingMinor: 0, incomeMinor: 0, expenseMinor: 50, netMinor: -50, closingMinor: -50 });
  expect(cost.entries.map(entry => entry.id)).toEqual(['out']);
  const later = fundsLedgerView(payload, 'admin', { accountId: 'a', from: '2026-11-03', to: '2026-11-04', sourceType: 'customerReceipt' });
  expect(later).toMatchObject({ openingMinor: 600, incomeMinor: 200, netMinor: 200, closingMinor: 800 });
  const empty = fundsLedgerView(payload, 'admin', { accountId: 'a', sourceType: 'borrowing' });
  expect(empty).toMatchObject({ openingMinor: 0, netMinor: 0, closingMinor: 0, negativeBalance: false });
  expect(empty.entries).toEqual([]);
  expect(() => fundsLedgerView(payload, 'admin', { accountId: 'a', sourceType: 'unknown' })).toThrow('业务来源');
  expect(fundsLedgerView(payload, 'admin', { accountId: 'a', from: '2026-11-02', to: '2026-11-03', sourceType: '' })).toEqual(all);
});
