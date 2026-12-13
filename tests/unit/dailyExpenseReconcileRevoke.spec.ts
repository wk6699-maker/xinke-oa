import { describe, expect, it } from 'vitest';
import { fundsHistoryView, reconcileFundsHistory, revokeFundsReconciliation } from '../../server/funds-history.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';
import { inventoryFundsCommand } from '../../server/inventory-funds-command.mjs';
import { dailyExpensePaymentView } from '../../server/daily-expense-payments.mjs';
import { dailyExpensePaymentTotals } from '../../shared/payment-status.mjs';

const proof = [{ id: 'upload-a1b2c3d4e5f6.png', name: 'proof.png', url: '/uploads/upload-a1b2c3d4e5f6.png' }];

// 审批流开启时，dailyExpense.pay 不带资金请求：只登记一笔待核实明细，不动余额。
// 这正是票 01 要的「登记即进待核实队列、核实后才入账」，也是资金历史里能看到它的前提。
const fixture = () => ({
  users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }],
  inventory: { financeWorkflow: { enabled: true } },
  dailyExpenses: [{ id: 'expense', docId: 'DAY-1', amount: 100, reimburser: '张三', accountId: 'cash', attachments: proof }],
  payroll: { records: [{ id: 'salary', status: 'draft', version: 1, net: 100, employeeId: 'admin', employeeName: 'Admin', month: '2026-11', paymentRecords: [] }] },
  funds: {
    schemaVersion: 1, version: 1,
    accounts: [{ id: 'cash', name: 'cash', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 100000, grants: [] }],
    entries: [], events: [], audit: [], operations: {},
  },
});

const pay = (payload: any, amount: string, operationId: string, date = '2026-11-15') => inventoryFundsCommand(payload, 'admin', {
  type: 'dailyExpense.pay',
  operationId,
  data: { id: 'expense', fingerprint: dailyExpensePaymentView(payload, 'admin', 'expense').fingerprint, amount, date, method: '现金', accountId: 'cash', attachments: proof },
});

const pendingRows = (payload: any) => fundsHistoryView(payload, 'admin').pending.filter((row: any) => row.sourceType === 'dailyExpensePayment');
// 待核实列表按日期倒序，取哪一笔必须按明细 id 定位，不能靠数组下标。
const pendingOf = (payload: any, paymentId: string) => pendingRows(payload).find((row: any) => row.sourceId === `expense:expense:${paymentId}`);
const verifiedRows = (payload: any) => fundsHistoryView(payload, 'admin').verified.filter((row: any) => row.sourceType === 'dailyExpensePayment');

const verify = (payload: any, row: any, operationId: string) => reconcileFundsHistory(payload, 'admin', {
  type: 'funds.reconcile', operationId, version: payload.funds.version, sourceVersion: 1,
  key: row.key, fingerprint: row.fingerprint, reason: '核对无误',
  verificationAttachments: proof, splits: [{ accountId: 'cash', amountMinor: row.amountMinor }],
});

const revoke = (payload: any, row: any, operationId: string, reason = '核错了') => revokeFundsReconciliation(payload, 'admin', {
  type: 'funds.reconcile.revoke', operationId, version: payload.funds.version,
  eventId: row.eventId, eventVersion: row.eventVersion, reason,
});

const paymentOf = (payload: any, paymentId: string) => payload.dailyExpenses[0].paymentRecords.find((payment: any) => payment.id === paymentId);

describe('revoking a daily expense payment reconciliation', () => {
  it('puts only the revoked payment back to pending and recomputes the expense status from the survivors', () => {
    let state = fixture();
    state = pay(state, '70', 'pay-first').payload;
    state = pay(state, '30', 'pay-second', '2026-11-16').payload;
    // 两笔都还是待核实：钱凑齐了但没核实，状态是未付清。
    expect(dailyExpensePaymentTotals(state.dailyExpenses[0]).status).toBe('partial');
    const first = pendingOf(state, 'pay-first');
    const second = pendingOf(state, 'pay-second');
    state = verify(state, first, 'verify-first').payload;
    state = verify(state, second, 'verify-second').payload;
    expect(fundsBalanceMinor(state, 'cash')).toBe(100000 - 10000);
    const verifiedFirst = verifiedRows(state).find((row: any) => row.key === first.key)!;
    const before = structuredClone(state);

    const result = revoke(state, verifiedFirst, 'revoke-first');
    expect(result.replay).toBe(false);
    // 撤销是纯函数：调用方手里的快照不被就地改动。
    expect(state).toEqual(before);
    const revokedFirst = paymentOf(result.payload, 'pay-first');
    const sibling = paymentOf(result.payload, 'pay-second');
    // 被撤销的那一笔回到待核实，核实人与核实时间清空，版本自增，留一条撤销痕迹。
    expect(revokedFirst).toMatchObject({ status: 'pending', version: 3 });
    expect(revokedFirst.verifiedBy).toBeUndefined();
    expect(revokedFirst.verifiedAt).toBeUndefined();
    expect(revokedFirst.reviewHistory.at(-1)).toMatchObject({ action: 'revoked', actorId: 'admin', reason: '核错了' });
    // 同一费用下另一笔原样保留。
    expect(sibling).toMatchObject({ status: 'verified', verifiedBy: 'admin' });
    expect(sibling.version).toBe(2);
    // 费用级三态按明细重算：被撤销的那一笔回到待核实，合计仍是全额，但没核实完
    // 就不算已付款——回收一笔已核实的钱，状态该从已付款退回未付清。
    expect(dailyExpensePaymentTotals(result.payload.dailyExpenses[0])).toMatchObject({ paidMinor: 10000, remainingMinor: 0, status: 'partial' });
    expect(dailyExpensePaymentView(result.payload, 'admin', 'expense')).toMatchObject({ paidMinor: 10000, remainingMinor: 0, status: 'partial' });
    // 被撤销的那一笔回到待核实列表，另一笔留在已核实列表。
    expect(pendingRows(result.payload).map((row: any) => row.key)).toEqual([first.key]);
    expect(pendingRows(result.payload)[0].receiptReview).toMatchObject({ status: 'pending' });
    expect(verifiedRows(result.payload).map((row: any) => row.key)).toEqual([second.key]);
    // 余额只回滚被撤销的那一笔：70 元回来，30 元仍是已核实入账。
    expect(fundsBalanceMinor(result.payload, 'cash')).toBe(100000 - 3000);
  });

  it('keeps the payroll domain untouched so both branches stay symmetrical', () => {
    let state = fixture();
    state = pay(state, '100', 'pay-all').payload;
    const [only] = pendingRows(state);
    state = verify(state, only, 'verify-all').payload;
    const payrollBefore = structuredClone(state.payroll);
    const verified = verifiedRows(state)[0];
    const revoked = revoke(state, verified, 'revoke-all').payload;
    expect(revoked.payroll).toEqual(payrollBefore);
    // 撤销之后这一笔还在，只是回到待核实：费用退回「未付清」，而不是跌回「未付款」。
    expect(revoked.dailyExpenses[0].paymentRecords).toHaveLength(1);
    expect(dailyExpensePaymentTotals(revoked.dailyExpenses[0])).toMatchObject({ paidMinor: 10000, status: 'partial' });
  });

  it('writes a reversal event and its negative entries while keeping the original posting', () => {
    let state = fixture();
    state = pay(state, '100', 'pay-one').payload;
    const [only] = pendingRows(state);
    state = verify(state, only, 'verify-one').payload;
    const original = state.funds.events.find((event: any) => event.sourceType === 'dailyExpensePayment');
    expect(fundsBalanceMinor(state, 'cash')).toBe(100000 - 10000);

    const revoked = revoke(state, verifiedRows(state)[0], 'revoke-one').payload;
    expect(revoked.funds.events.find((event: any) => event.id === original.id)).toBeTruthy();
    const reversal = revoked.funds.events.at(-1);
    expect(reversal).toMatchObject({ type: 'fundsReconciliationReversal', reversesEventId: original.id, sourceType: 'dailyExpensePayment', sourceId: original.sourceId, reason: '核错了' });
    const originalEntries = revoked.funds.entries.filter((entry: any) => entry.eventId === original.id);
    const reversalEntries = revoked.funds.entries.filter((entry: any) => entry.eventId === reversal.id);
    expect(reversalEntries[0]).toMatchObject({ reversesEntryId: originalEntries[0].id, amountMinor: -originalEntries[0].amountMinor, kind: 'reversal' });
    expect(fundsBalanceMinor(revoked, 'cash')).toBe(100000);
    // 撤销之后可以重新核实同一笔。指纹会变：撤销本身往明细的 reviewHistory 里写了痕迹，
    // 而指纹覆盖整条明细——所以重新核实要用回到待核实后重新读到的指纹。
    const again = pendingRows(revoked)[0];
    expect(again.key).toBe(only.key);
    expect(again.fingerprint).not.toBe(only.fingerprint);
    const reverified = verify(revoked, again, 'verify-again').payload;
    expect(dailyExpensePaymentTotals(reverified.dailyExpenses[0]).status).toBe('paid');
    expect(fundsBalanceMinor(reverified, 'cash')).toBe(100000 - 10000);
  });

  it('is idempotent on the operation id and refuses stale versions', () => {
    let state = fixture();
    state = pay(state, '100', 'pay-idem').payload;
    const [only] = pendingRows(state);
    state = verify(state, only, 'verify-idem').payload;
    const verified = verifiedRows(state)[0];
    expect(() => revokeFundsReconciliation(state, 'admin', {
      type: 'funds.reconcile.revoke', operationId: 'revoke-stale', version: state.funds.version + 9,
      eventId: verified.eventId, eventVersion: verified.eventVersion, reason: '核错了',
    })).toThrow('已变化');
    const command = { type: 'funds.reconcile.revoke', operationId: 'revoke-once', version: state.funds.version, eventId: verified.eventId, eventVersion: verified.eventVersion, reason: '核错了' };
    const first = revokeFundsReconciliation(state, 'admin', command);
    const replay = revokeFundsReconciliation(first.payload, 'admin', command);
    expect(replay.replay).toBe(true);
    expect(replay.payload).toEqual(first.payload);
    expect(() => revokeFundsReconciliation(first.payload, 'admin', { ...command, reason: '换个理由' })).toThrow('同一操作编号');
  });
});
