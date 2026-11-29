import { describe, expect, it } from 'vitest';
import { fundsBalanceMinor, postFundsEvent, reallocateFundsEvent, replaceFundsBusinessEvent } from '../../server/funds-ledger.mjs';
import { previewFundsHistory, protectReconciledFundsHistory } from '../../server/funds-history.mjs';
import { fundsLedgerView } from '../../server/funds-report.mjs';

function fixture() {
  const payload = {
    users: [{ id: 'admin', role: '管理员', status: '正常' }, { id: 'clerk', role: '会计', status: '正常', permissionGroupId: 'clerk' }],
    permissionGroups: [{ id: 'clerk', permissions: ['fundsView', 'fundsPost', 'fundsCorrect', 'payment', 'paymentEdit'] }],
    payments: [{ id: 'receipt', clientId: 'c', docId: 'doc', amount: 3, paymentDate: '2026-11-02', method: '现金' }],
    funds: { schemaVersion: 1, version: 1, accounts: ['a', 'b'].map(id => ({ id, version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 1000, grants: [{ userId: 'clerk', rights: ['view', 'post', 'correct'] }] })), entries: [], audit: [], operations: {} },
  };
  return postFundsEvent(payload, 'admin', { type: 'funds.post', operationId: 'post', version: 1, sourceVersion: 1, splits: [{ accountId: 'a', amountMinor: 300 }] }, { type: 'customerReceipt', id: 'payment:receipt', version: 1, direction: 'in', amountMinor: 300, occurredOn: '2026-11-02', method: '现金', permissions: ['paymentEdit'], allocations: [{ sourceId: 'receipt', amountMinor: 300 }] }).payload;
}
function command(payload: ReturnType<typeof fixture>) {
  return { type: 'funds.event.reallocate', operationId: 'correction', version: payload.funds.version, eventId: payload.funds.events[0].id, eventVersion: 1, reason: '账户选择错误', splits: [{ accountId: 'b', amountMinor: 300 }] };
}

describe('immutable actual payment account corrections', () => {
  it('replaces a trusted changed amount once and protects only the effective evidence through correction chains', () => {
    const initial = fixture();
    initial.funds.events[0].evidenceFingerprint = previewFundsHistory(initial, { includePosted: true }).pending[0].fingerprint;
    const moved = reallocateFundsEvent(initial, 'admin', command(initial)).payload;
    const candidate = structuredClone(moved);
    candidate.payments[0].amount = 4;
    const source = { type: 'customerReceipt', id: 'payment:receipt', direction: 'in', amountMinor: 400, occurredOn: '2026-11-02', method: '现金', allocations: [{ sourceId: 'receipt', amountMinor: 400 }], evidenceFingerprint: previewFundsHistory(candidate, { includePosted: true }).pending[0].fingerprint };
    const request = { ...command(candidate), type: 'funds.event.replaceApproved', operationId: 'amount-correction', eventId: moved.funds.events[2].id, splits: [{ accountId: 'a', amountMinor: 400 }] };
    const before = structuredClone(candidate);
    const corrected = replaceFundsBusinessEvent(candidate, 'admin', request, source).payload;
    expect(candidate).toEqual(before);
    expect(corrected.funds.events).toHaveLength(5);
    expect(fundsBalanceMinor(corrected, 'a')).toBe(1400);
    expect(fundsBalanceMinor(corrected, 'b')).toBe(1000);
    expect(fundsLedgerView(corrected, 'admin', { accountId: 'a' }).incomeMinor).toBe(400);
    expect(fundsLedgerView(corrected, 'admin', { accountId: 'b' }).incomeMinor).toBe(0);
    expect(() => protectReconciledFundsHistory(corrected, structuredClone(corrected))).not.toThrow();
    const tampered = structuredClone(corrected);
    tampered.payments[0].amount = 5;
    expect(() => protectReconciledFundsHistory(corrected, tampered)).toThrow('不可直接修改');
    expect(replaceFundsBusinessEvent(corrected, 'admin', request, source).replay).toBe(true);
    for (const patch of [{ amountMinor: 600 }, { reason: '' }, { eventVersion: 2 }, { splits: [{ accountId: 'a', amountMinor: 399 }] }]) {
      expect(() => replaceFundsBusinessEvent(candidate, 'admin', { ...request, ...patch }, source)).toThrow();
    }
    const malformed = structuredClone(candidate);
    malformed.funds.entries.find(entry => entry.eventId === request.eventId)!.amountMinor = -300;
    expect(() => replaceFundsBusinessEvent(malformed, 'admin', request, source)).toThrow('方向异常');
    expect(() => replaceFundsBusinessEvent(candidate, 'admin', request, { ...source, allocations: [{ sourceId: 'receipt', amountMinor: 200 }, { sourceId: 'receipt', amountMinor: 200 }] })).toThrow('重复');
  });
  it('retains a paid approval unchanged when correcting only its payment account', () => {
    const payload = fixture();
    payload.inventory = { financeApprovals: [{ id: 'approval', status: 'paid', version: 4, targetId: 'purchase', type: 'supplierPayment.add', data: { amount: '3' }, paymentResultId: 'approved-payment' }] };
    payload.funds.events[0].sourceType = 'supplierPayment';
    payload.funds.events[0].sourceId = 'purchase:purchase:approved-payment';
    payload.funds.events[0].direction = 'out';
    payload.funds.entries[0].amountMinor = -300;
    payload.funds.entries[0].kind = 'expense';
    payload.permissionGroups[0].permissions.push('supplierPurchaseView', 'supplierPaymentCreate', 'inventoryCost');
    const before = structuredClone(payload.inventory);
    const denied = structuredClone(payload);
    denied.permissionGroups[0].permissions = denied.permissionGroups[0].permissions.filter(key => key !== 'fundsCorrect');
    expect(() => reallocateFundsEvent(denied, 'clerk', command(denied))).toThrow('权限');
    const corrected = reallocateFundsEvent(payload, 'clerk', command(payload)).payload;
    expect(corrected.inventory).toEqual(before);
    expect(corrected.funds.events[2]).toMatchObject({ amountMinor: 300, direction: 'out', sourceId: 'purchase:purchase:approved-payment' });
    expect(fundsBalanceMinor(corrected, 'a')).toBe(1000);
    expect(fundsBalanceMinor(corrected, 'b')).toBe(700);
  });
  it('keeps business and original entries unchanged, commits reversal and replacement once', () => {
    const original = fixture();
    const before = structuredClone(original);
    const request = command(original);
    const corrected = reallocateFundsEvent(original, 'clerk', request).payload;
    expect(original).toEqual(before);
    expect(corrected.payments).toEqual(before.payments);
    expect(corrected.funds.entries[0]).toEqual(before.funds.entries[0]);
    expect(corrected.funds.events).toHaveLength(3);
    expect(corrected.funds.entries).toHaveLength(3);
    expect(fundsBalanceMinor(corrected, 'a')).toBe(1000);
    expect(fundsBalanceMinor(corrected, 'b')).toBe(1300);
    expect(reallocateFundsEvent(JSON.parse(JSON.stringify(corrected)), 'clerk', request).replay).toBe(true);
    expect(() => reallocateFundsEvent(corrected, 'clerk', { ...request, operationId: 'again', version: 3 })).toThrow('已经冲销');
    expect(() => reallocateFundsEvent(corrected, 'clerk', { ...request, reason: 'different' })).toThrow('不同请求');
  });

  it('reports effective income once, retains history and allows correction chaining', () => {
    const original = fixture();
    const corrected = reallocateFundsEvent(original, 'admin', command(original)).payload;
    expect(fundsLedgerView(corrected, 'admin', { accountId: 'a' })).toMatchObject({ incomeMinor: 0, reversalMinor: 0, closingMinor: 1000 });
    const second = fundsLedgerView(corrected, 'admin', { accountId: 'b' });
    expect(second).toMatchObject({ incomeMinor: 300, closingMinor: 1300 });
    expect(second.entries[0].correction).toBeTruthy();
    const again = reallocateFundsEvent(corrected, 'admin', { ...command(corrected), operationId: 'second', eventId: corrected.funds.events[2].id, splits: [{ accountId: 'a', amountMinor: 100 }, { accountId: 'b', amountMinor: 200 }] }).payload;
    expect(fundsLedgerView(again, 'admin', { accountId: 'a' })).toMatchObject({ incomeMinor: 100, closingMinor: 1100 });
    expect(fundsLedgerView(again, 'admin', { accountId: 'b' })).toMatchObject({ incomeMinor: 200, closingMinor: 1200 });
  });

  it('reauthorizes all original/replacement accounts and source business on replay', () => {
    const original = fixture();
    const request = command(original);
    const corrected = reallocateFundsEvent(original, 'clerk', request).payload;
    corrected.funds.accounts[0].grants = [];
    expect(reallocateFundsEvent(corrected, 'clerk', request).replay).toBe(true);
    expect(fundsLedgerView(corrected, 'clerk', { accountId: 'b' }).entries[0].correction).toBeTruthy();
    corrected.permissionGroups[0].permissions = ['fundsView'];
    expect(() => reallocateFundsEvent(corrected, 'clerk', request)).toThrow('权限');
    expect(fundsLedgerView(corrected, 'clerk', { accountId: 'b' }).entries[0].correction).toBeUndefined();
    const denied = fixture();
    denied.permissionGroups[0].permissions = ['fundsView', 'fundsCorrect'];
    expect(() => reallocateFundsEvent(denied, 'clerk', command(denied))).toThrow('业务更正权限');
    expect(fundsLedgerView(denied, 'clerk', { accountId: 'a' }).entries[0].correction).toBeUndefined();
  });

  it('rejects altered amounts, unchanged splits, stale versions, unknown fields and missing reason', () => {
    const original = fixture();
    for (const patch of [{ splits: [{ accountId: 'b', amountMinor: 299 }] }, { splits: [{ accountId: 'a', amountMinor: 300 }] }, { eventVersion: 2 }, { reason: '' }, { amountMinor: 400 }, { splits: [{ accountId: 'b', amountMinor: 150 }, { accountId: 'b', amountMinor: 150 }] }]) {
      expect(() => reallocateFundsEvent(original, 'admin', { ...command(original), ...patch })).toThrow();
    }
    expect(original.funds.events).toHaveLength(1);
  });

  it('blocks reversal of spent income and backdated overdrafts atomically', () => {
    const original = fixture();
    const spent = postFundsEvent(original, 'admin', { type: 'funds.post', operationId: 'spend', version: 2, sourceVersion: 1, splits: [{ accountId: 'a', amountMinor: 1200 }] }, { type: 'dailyExpensePayment', id: 'spent', version: 1, direction: 'out', amountMinor: 1200, occurredOn: '2026-11-03', method: '现金', permissions: ['dailyExpensePay'], allocations: [{ sourceId: 'spent', amountMinor: 1200 }] }).payload;
    const before = structuredClone(spent);
    expect(() => reallocateFundsEvent(spent, 'admin', command(spent))).toThrow('余额不足');
    expect(spent).toEqual(before);
  });
});
