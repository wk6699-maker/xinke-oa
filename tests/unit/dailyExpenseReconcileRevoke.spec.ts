import { describe, expect, it } from 'vitest';
import { fundsHistoryView, reconcileFundsHistory, rejectSubmittedPayment, revokeFundsReconciliation } from '../../server/funds-history.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';
import { inventoryFundsCommand } from '../../server/inventory-funds-command.mjs';
import { dailyExpensePaymentView } from '../../server/daily-expense-payments.mjs';
import { dailyExpensePaymentTotals } from '../../shared/payment-status.mjs';

const proof = [{ id: 'upload-a1b2c3d4e5f6.png', name: 'proof.png', url: '/uploads/upload-a1b2c3d4e5f6.png' }];

// 票 04：日常费用付款登记即入账，不再有核实/驳回/撤销核实这条链路。
const fixture = () => ({
  users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }],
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

const paymentOf = (payload: any, paymentId: string) => payload.dailyExpenses[0].paymentRecords.find((payment: any) => payment.id === paymentId);
const dailyRows = (rows: any[]) => rows.filter((row: any) => row.sourceType === 'dailyExpensePayment');

describe('daily expense payments post on registration and refuse the retired reconciliation actions', () => {
  it('posts each installment immediately and recomputes the expense status from the posted installments', () => {
    let state = fixture();
    state = pay(state, '70', 'pay-first').payload;
    state = pay(state, '30', 'pay-second', '2026-11-16').payload;
    // 两笔都当场入账：余额从 1000 减到 900，费用已付清。
    expect(fundsBalanceMinor(state, 'cash')).toBe(100000 - 10000);
    expect(state.funds.entries).toHaveLength(2);
    expect(paymentOf(state, 'pay-first')).toMatchObject({ status: 'verified', amount: 70, version: 1 });
    expect(paymentOf(state, 'pay-second')).toMatchObject({ status: 'verified', amount: 30, version: 1 });
    expect(dailyExpensePaymentTotals(state.dailyExpenses[0])).toMatchObject({ paidMinor: 10000, remainingMinor: 0, status: 'paid' });
    expect(dailyExpensePaymentView(state, 'admin', 'expense')).toMatchObject({ paidMinor: 10000, remainingMinor: 0, status: 'paid' });
    // 两笔都不进资金核实清单。
    const view = fundsHistoryView(state, 'admin');
    expect(dailyRows(view.pending)).toEqual([]);
    expect(dailyRows(view.verified)).toEqual([]);
  });

  it('refuses reconcile, reject and revoke for a posted daily expense payment and leaves the ledger untouched', () => {
    let state = fixture();
    state = pay(state, '70', 'pay-first').payload;
    const event = state.funds.events.find((item: any) => item.sourceType === 'dailyExpensePayment');
    expect(event).toMatchObject({ sourceId: 'expense:expense:pay-first', amountMinor: 7000, direction: 'out', method: '现金' });
    const before = structuredClone(state);
    const key = JSON.stringify(['dailyExpensePayment', 'expense:expense:pay-first']);
    const reconcile = {
      type: 'funds.reconcile', operationId: 'verify-first', version: state.funds.version, sourceVersion: 1,
      key, fingerprint: 'x', reason: '核对无误', verificationAttachments: proof, splits: [{ accountId: 'cash', amountMinor: 7000 }],
    };
    expect(() => reconcileFundsHistory(state, 'admin', reconcile)).toThrow('已登记即入账，无需资金核实');
    expect(() => rejectSubmittedPayment(state, 'admin', { ...reconcile, type: 'funds.payment.reject', reviewVersion: 1, reason: '账户有误' })).toThrow('不再支持核实、驳回或撤销核实');
    expect(() => revokeFundsReconciliation(state, 'admin', {
      type: 'funds.reconcile.revoke', operationId: 'revoke-first', version: state.funds.version,
      eventId: event.id, eventVersion: event.version, reason: '核错了',
    })).toThrow('已登记即入账，不能撤销核实');
    // 三条被拒的命令一个字节都不改状态。
    expect(state).toEqual(before);
    expect(fundsBalanceMinor(state, 'cash')).toBe(100000 - 7000);
    expect(state.funds.entries).toHaveLength(1);
  });

  it('leaves the payroll domain untouched so both domains stay independent', () => {
    let state = fixture();
    state = pay(state, '100', 'pay-all').payload;
    // 工资是另一条链路：日常费用入账不影响工资记录，工资草稿保持原样。
    expect(state.payroll.records[0]).toMatchObject({ id: 'salary', status: 'draft', paymentRecords: [] });
    expect(state.payroll.records[0].paymentRecords).toEqual([]);
    expect(state.funds.events.every((event: any) => event.sourceType === 'dailyExpensePayment')).toBe(true);
    expect(state.funds.events).toHaveLength(1);
  });

  it('keeps the daily-expense ledger entry linked to its posted source after a second installment', () => {
    let state = fixture();
    state = pay(state, '40', 'pay-a', '2026-11-15').payload;
    state = pay(state, '40', 'pay-b', '2026-11-16').payload;
    // 分录本身不存 source（那由 funds-report 视图层拼），按 eventId 关联资金事件。
    const dailyEvents = state.funds.events.filter((event: any) => event.sourceType === 'dailyExpensePayment');
    const dailyEntries = state.funds.entries.filter((entry: any) => dailyEvents.some((event: any) => event.id === entry.eventId));
    expect(dailyEvents).toHaveLength(2);
    expect(dailyEntries).toHaveLength(2);
    expect(dailyEntries.map((entry: any) => entry.amountMinor)).toEqual([-4000, -4000]);
    // 还有 20 未付：状态保持未付清，余额 1000-800。
    expect(dailyExpensePaymentTotals(state.dailyExpenses[0])).toMatchObject({ paidMinor: 8000, remainingMinor: 2000, status: 'partial' });
    expect(fundsBalanceMinor(state, 'cash')).toBe(100000 - 8000);
    // 明细证据稳定：再次入账不改变已入账笔的证据指纹。
    const fingerprints = state.funds.events.map((event: any) => event.evidenceFingerprint);
    expect(new Set(fingerprints).size).toBe(2);
    expect(fingerprints.every((value: any) => /^[0-9a-f]{64}$/.test(value))).toBe(true);
  });
});
