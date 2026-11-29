import { describe, expect, it } from 'vitest';
import { correctFundsTransfer, fundsBalanceMinor, postFundsEvent, transferFunds } from '../../server/funds-ledger.mjs';
import { fundsLedgerView } from '../../server/funds-report.mjs';

function fixture() {
  return {
    users: [{ id: 'admin', role: '管理员', status: '正常' }, { id: 'cashier', role: '出纳', status: '正常', permissionGroupId: 'cashier' }],
    permissionGroups: [{ id: 'cashier', permissions: ['fundsView', 'fundsPost', 'fundsTransfer', 'fundsReconcile', 'paymentEdit'] }],
    funds: { schemaVersion: 1, version: 1, accounts: ['a', 'b'].map(id => ({ id, version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: id === 'a' ? 10000 : 0, grants: [{ userId: 'cashier', rights: ['view', 'post', 'transfer', 'reconcile'] }] })), entries: [], audit: [], operations: {} },
  };
}
const source = () => ({ type: 'customerReceipt', id: 'receipt', version: 1, direction: 'in', amountMinor: 300, occurredOn: '2026-11-02', method: '现金', permissions: ['paymentEdit'], allocations: [{ sourceId: 'fee', amountMinor: 300 }] });
const post = () => ({ type: 'funds.post', operationId: 'post', version: 1, sourceVersion: 1, splits: [{ accountId: 'a', amountMinor: 300 }] });
const transfer = () => ({ type: 'funds.transfer', operationId: 'transfer', version: 1, data: { fromAccountId: 'a', toAccountId: 'b', amountMinor: 2000, feeMinor: 25, occurredOn: '2026-11-02', note: '' } });

describe('funds ledger candidate transitions', () => {
  it('authorizes transfer fees and correction replay through the transfer section alone', () => {
    const initial = fixture();
    initial.permissionGroups[0].permissions = ['fundsView', 'fundsSectionPermissions', 'fundsTransfersView'];
    const saved = transferFunds(initial, 'cashier', transfer());
    expect(fundsBalanceMinor(saved.payload, 'a')).toBe(7975);
    expect(transferFunds(saved.payload, 'cashier', transfer()).replay).toBe(true);
    const command = { type: 'funds.transfer.correct', operationId: 'fee-correction', version: 2, eventId: saved.payload.funds.events[0].id, eventVersion: 1, reason: 'Correct fee', replacement: { ...transfer().data, feeMinor: 50 } };
    const corrected = correctFundsTransfer(saved.payload, 'cashier', command);
    expect(fundsBalanceMinor(corrected.payload, 'a')).toBe(7950);
    expect(correctFundsTransfer(corrected.payload, 'cashier', command).replay).toBe(true);
    corrected.payload.permissionGroups[0].permissions = ['fundsView', 'fundsSectionPermissions', 'fundsLedgerView'];
    expect(() => transferFunds(corrected.payload, 'cashier', transfer())).toThrow('权限');
    expect(() => correctFundsTransfer(corrected.payload, 'cashier', command)).toThrow('权限');
    initial.permissionGroups[0].permissions = ['fundsView', 'fundsSectionPermissions', 'fundsTransfersView', 'paymentEdit'];
    expect(() => postFundsEvent(initial, 'cashier', post(), source())).toThrow('权限');
  });

  it('transfers 200 atomically without changing total balances or operating cash flow', () => {
    const initial = fixture();
    initial.funds.accounts[0].openingBalanceMinor = 100000;
    const command = { ...transfer(), data: { ...transfer().data, amountMinor: 20000, feeMinor: 0 } };
    const before = structuredClone(initial);
    const saved = transferFunds(initial, 'admin', command).payload;
    expect(initial).toEqual(before);
    expect(fundsBalanceMinor(saved, 'a')).toBe(80000);
    expect(fundsBalanceMinor(saved, 'b')).toBe(20000);
    const reports = ['a', 'b'].map(accountId => fundsLedgerView(saved, 'admin', { accountId }));
    expect(reports.reduce((total, report) => total + report.closingMinor, 0)).toBe(100000);
    for (const report of reports) expect(report).toMatchObject({ incomeMinor: 0, expenseMinor: 0 });
    expect(reports[0].transferOutMinor).toBe(20000);
    expect(reports[1].transferInMinor).toBe(20000);
    const denied = { ...command, data: { ...command.data, amountMinor: 100001 } };
    expect(() => transferFunds(initial, 'admin', denied)).toThrow('余额不足');
    expect(initial).toEqual(before);
  });

  it('balances opening 1000 plus split receipt 800 minus payment 300 after reload', () => {
    const initial = fixture();
    Object.assign(initial.funds.accounts[0], { kind: 'bank', ownership: 'corporate' });
    Object.assign(initial.funds.accounts[1], { kind: 'wechat', ownership: 'corporate' });
    initial.funds.accounts[0].openingBalanceMinor = 100000;
    const receipt = { ...source(), amountMinor: 80000, allocations: [{ sourceId: 'fee', amountMinor: 80000 }] };
    const received = postFundsEvent(initial, 'admin', { ...post(), splits: [{ accountId: 'a', amountMinor: 50000 }, { accountId: 'b', amountMinor: 30000 }] }, receipt);
    expect(received.payload.funds.entries.map(entry => entry.amountMinor).sort((a, b) => a - b)).toEqual([30000, 50000]);
    const payment = { ...source(), type: 'costPayment', id: 'payment', direction: 'out', amountMinor: 30000, allocations: [{ sourceId: 'cost', amountMinor: 30000 }] };
    const paid = postFundsEvent(received.payload, 'admin', { ...post(), operationId: 'payment', version: 2, splits: [{ accountId: 'a', amountMinor: 30000 }] }, payment);
    const restored = JSON.parse(JSON.stringify(paid.payload));
    expect(restored.funds.accounts.map(account => account.kind)).toEqual(['bank', 'wechat']);
    expect(fundsBalanceMinor(restored, 'a')).toBe(120000);
    expect(fundsBalanceMinor(restored, 'b')).toBe(30000);
    expect(fundsBalanceMinor(restored, 'a') + fundsBalanceMinor(restored, 'b')).toBe(150000);
    const before = structuredClone(restored);
    expect(() => postFundsEvent(restored, 'admin', { ...post(), operationId: 'offset', version: 3, splits: [{ accountId: 'a', amountMinor: 50000 }] }, { ...source(), id: 'offset', method: '来往顶账', amountMinor: 50000, allocations: [{ sourceId: 'fee', amountMinor: 50000 }] })).toThrow();
    expect(restored).toEqual(before);
  });

  it('corrects a transfer atomically with immutable reversal, replacement and replay', () => {
    const saved = transferFunds(fixture(), 'admin', transfer()).payload;
    const before = structuredClone(saved);
    const command = { type: 'funds.transfer.correct', operationId: 'correction', version: 2, eventId: saved.funds.events[0].id, eventVersion: 1, reason: '修正金额', replacement: { ...transfer().data, amountMinor: 1000, feeMinor: 0 } };
    const corrected = correctFundsTransfer(saved, 'admin', command);
    expect(saved).toEqual(before);
    expect(corrected.payload.funds.entries.slice(0, 3)).toEqual(before.funds.entries);
    expect(corrected.payload.funds.entries).toHaveLength(8);
    expect(corrected.payload.funds.audit).toHaveLength(2);
    expect(fundsBalanceMinor(corrected.payload, 'a')).toBe(9000);
    expect(fundsBalanceMinor(corrected.payload, 'b')).toBe(1000);
    expect(correctFundsTransfer(JSON.parse(JSON.stringify(corrected.payload)), 'admin', command).replay).toBe(true);
    expect(() => correctFundsTransfer(corrected.payload, 'admin', { ...command, operationId: 'again', version: 3 })).toThrow('已经冲销');
    expect(() => correctFundsTransfer(saved, 'cashier', command)).toThrow('权限');
    expect(() => correctFundsTransfer(saved, 'admin', { ...command, reason: '' })).toThrow('原因');
    expect(() => correctFundsTransfer(saved, 'admin', { ...command, eventVersion: 2 })).toThrow('版本');
  });

  it('rejects reversal of spent funds and future replacement overdrafts without mutation', () => {
    const saved = transferFunds(fixture(), 'admin', transfer()).payload;
    const spent = transferFunds(saved, 'admin', { ...transfer(), operationId: 'spent', version: 2, data: { ...transfer().data, fromAccountId: 'b', toAccountId: 'a', amountMinor: 2000, feeMinor: 0, occurredOn: '2026-11-03' } }).payload;
    const command = { type: 'funds.transfer.correct', operationId: 'reverse', version: 3, eventId: saved.funds.events[0].id, eventVersion: 1, reason: '撤销' };
    const before = structuredClone(spent);
    expect(() => correctFundsTransfer(spent, 'admin', command)).toThrow('余额不足');
    expect(spent).toEqual(before);
    expect(() => correctFundsTransfer(saved, 'admin', { ...command, version: 2, replacement: { ...transfer().data, amountMinor: 10001, feeMinor: 0, occurredOn: '2026-11-10' } })).toThrow('余额不足');
  });

  it('retains disabled account history and reauthorizes correction replay', () => {
    const saved = transferFunds(fixture(), 'admin', transfer()).payload;
    saved.permissionGroups[0].permissions.push('fundsCorrect');
    for (const account of saved.funds.accounts) {
      account.grants[0].rights.push('correct');
      account.enabled = false;
    }
    const command = { type: 'funds.transfer.correct', operationId: 'reverse-disabled', version: 2, eventId: saved.funds.events[0].id, eventVersion: 1, reason: '历史转账撤销' };
    const corrected = correctFundsTransfer(saved, 'cashier', command).payload;
    expect(corrected.funds.entries).toHaveLength(6);
    expect(fundsBalanceMinor(corrected, 'a')).toBe(10000);
    expect(fundsBalanceMinor(corrected, 'b')).toBe(0);
    expect(correctFundsTransfer(corrected, 'cashier', command).replay).toBe(true);
    corrected.funds.accounts[0].grants = [];
    expect(correctFundsTransfer(corrected, 'cashier', command).replay).toBe(true);
    corrected.permissionGroups[0].permissions = ['fundsView'];
    expect(() => correctFundsTransfer(corrected, 'cashier', command)).toThrow('权限');
  });

  it('posts exact cents without mutation and replays after persisted reload', () => {
    const payload = fixture();
    const before = structuredClone(payload);
    const saved = postFundsEvent(payload, 'cashier', post(), source());
    expect(payload).toEqual(before);
    expect(fundsBalanceMinor(saved.payload, 'a')).toBe(10300);
    const restored = JSON.parse(JSON.stringify(saved.payload));
    expect(postFundsEvent(restored, 'cashier', post(), source()).replay).toBe(true);
    expect(restored.funds.entries).toHaveLength(1);
    expect(() => postFundsEvent(restored, 'cashier', { ...post(), operationId: 'new', version: 2 }, source())).toThrow('已经入账');
  });

  it('rechecks account grants and business permission on replay', () => {
    const saved = postFundsEvent(fixture(), 'cashier', post(), source()).payload;
    saved.funds.accounts[0].grants = [];
    expect(postFundsEvent(saved, 'cashier', post(), source()).replay).toBe(true);
    saved.permissionGroups[0].permissions = ['fundsView'];
    expect(() => postFundsEvent(saved, 'cashier', post(), source())).toThrow('权限');
    const moved = transferFunds(fixture(), 'cashier', transfer()).payload;
    moved.permissionGroups[0].permissions = ['fundsView'];
    expect(() => transferFunds(moved, 'cashier', transfer())).toThrow('权限');
  });

  it('rejects mismatched allocations, stale source, offset method and nonboolean history', () => {
    for (const changed of [
      { allocations: [{ sourceId: 'fee', amountMinor: 299 }] },
      { version: 2 }, { method: '来往顶账' }, { historical: 'false' },
    ]) expect(() => postFundsEvent(fixture(), 'admin', post(), { ...source(), ...changed })).toThrow();
    expect(() => postFundsEvent(fixture(), 'admin', { ...post(), splits: [{ accountId: 'a', amountMinor: 299 }] }, source())).toThrow('分配金额');
  });

  it('attributes pre-opening history without double counting and retains later negative history', () => {
    const historical = { ...source(), historical: true, direction: 'out', occurredOn: '2026-10-31', amountMinor: 20000, allocations: [{ sourceId: 'fee', amountMinor: 20000 }] };
    const command = { ...post(), type: 'funds.reconcile', splits: [{ accountId: 'a', amountMinor: 20000 }] };
    const before = postFundsEvent(fixture(), 'cashier', command, historical);
    expect(fundsBalanceMinor(before.payload, 'a')).toBe(10000);
    const onOpening = postFundsEvent(fixture(), 'cashier', command, { ...historical, occurredOn: '2026-11-01' });
    expect(fundsBalanceMinor(onOpening.payload, 'a')).toBe(-10000);
    expect(() => postFundsEvent(fixture(), 'admin', { ...command, type: 'funds.post' }, { ...historical, historical: false })).toThrow('期初');
  });

  it('conserves transfer principal and charges fee once', () => {
    const result = transferFunds(fixture(), 'cashier', transfer());
    expect(fundsBalanceMinor(result.payload, 'a')).toBe(7975);
    expect(fundsBalanceMinor(result.payload, 'b')).toBe(2000);
    expect(result.payload.funds.entries).toHaveLength(3);
    expect(transferFunds(result.payload, 'cashier', transfer()).replay).toBe(true);
    expect(result.payload.funds.audit).toHaveLength(1);
  });

  it('blocks insufficient funds, backdated overdrafts, disabled accounts and overflow atomically', () => {
    const payload = fixture();
    expect(() => transferFunds(payload, 'admin', { ...transfer(), data: { ...transfer().data, amountMinor: 10000 } })).toThrow('余额不足');
    const later = transferFunds(payload, 'admin', { ...transfer(), data: { ...transfer().data, amountMinor: 9900, occurredOn: '2026-11-10' } }).payload;
    expect(() => transferFunds(later, 'admin', { ...transfer(), operationId: 'backdate', version: 2 })).toThrow('余额不足');
    payload.funds.accounts[1].enabled = false;
    expect(() => transferFunds(payload, 'admin', transfer())).toThrow('停用');
    payload.funds.accounts[1].enabled = true;
    payload.funds.accounts[1].openingBalanceMinor = Number.MAX_SAFE_INTEGER;
    expect(() => transferFunds(payload, 'admin', transfer())).toThrow('安全范围');
    expect(payload.funds.entries).toEqual([]);
  });
});
