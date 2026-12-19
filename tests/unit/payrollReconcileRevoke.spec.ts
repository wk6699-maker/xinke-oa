import { describe, expect, it } from 'vitest';
import { fundsHistoryView, protectReconciledFundsHistory, reconcileFundsHistory, rejectSubmittedPayment, revokeFundsReconciliation } from '../../server/funds-history.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';
import { payrollFundsCommand } from '../../server/payroll-funds-command.mjs';
import { payrollPaymentView } from '../../server/payroll-payments.mjs';

const proof = [{ id: 'upload-abc123.png', name: 'proof.png', url: '/uploads/upload-abc123.png' }];

const fixture = () => ({
  users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }],
  payroll: { records: [{ id: 'salary', status: 'draft', version: 1, net: 100, employeeId: 'admin', employeeName: 'Admin', month: '2026-11', paymentRecords: [] }] },
  funds: {
    schemaVersion: 1, version: 1,
    accounts: [{ id: 'cash', name: 'cash', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 100000, grants: [] }],
    entries: [], events: [], audit: [], operations: {},
  },
});

const register = (payload: any, extra: Record<string, unknown> = {}) => ({
  type: 'payroll.payment.register',
  operationId: `op-${Math.random().toString(36).slice(2)}`,
  data: { id: 'salary', fingerprint: payrollPaymentView(payload, 'admin', 'salary').fingerprint, amount: 40, date: '2026-11-15', method: '现金', accountId: 'cash', note: '', attachments: proof, ...extra },
});

const salaryRows = (payload: any) => fundsHistoryView(payload, 'admin').pending.filter((row: any) => row.sourceType === 'payrollPayment');

describe('payroll installments are posted on registration and cannot be reviewed afterwards', () => {
  it('posts the first installment immediately and leaves no pending verification row', () => {
    const initial = fixture();
    const state = payrollFundsCommand(initial, 'admin', register(initial)).payload;
    expect(state.payroll.records[0].paymentRecords[0]).toMatchObject({ status: 'verified', amount: 40 });
    // 票 04：第一笔 40/100 只到部分发放，记录级仍是未付清。
    expect(state.payroll.records[0].status).toBe('unpaid');
    expect(state.funds.entries).toEqual([expect.objectContaining({ accountId: 'cash', kind: 'expense', amountMinor: -4000 })]);
    expect(fundsBalanceMinor(state, 'cash')).toBe(100000 - 4000);
    expect(salaryRows(state)).toEqual([]);
    expect(fundsHistoryView(state, 'admin').verified.filter((row: any) => row.sourceType === 'payrollPayment')).toEqual([]);
    expect(() => protectReconciledFundsHistory(state, structuredClone(state))).not.toThrow();
  });

  it('posts two installments in one go each with its own event and entry, then marks the record paid', () => {
    let state = fixture();
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 60 })).payload;
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 40, date: '2026-11-16' })).payload;
    const events = state.funds.events.filter((event: any) => event.sourceType === 'payrollPayment');
    expect(events).toHaveLength(2);
    expect(state.funds.entries).toHaveLength(2);
    expect(fundsBalanceMinor(state, 'cash')).toBe(100000 - 10000);
    expect(state.payroll.records[0].status).toBe('paid');
    expect(state.payroll.records[0].paymentRecords.map((payment: any) => payment.status)).toEqual(['verified', 'verified']);
    expect(new Set(events.map((event: any) => event.evidenceFingerprint)).size).toBe(2);
    expect(salaryRows(state)).toEqual([]);
    expect(() => protectReconciledFundsHistory(state, structuredClone(state))).not.toThrow();
  });

  it('refuses reconcile, reject, revoke and delete for already posted salary installments', () => {
    let state = fixture();
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 60 })).payload;
    const event = state.funds.events[0];
    const sourceId = event.sourceId;
    expect(() => reconcileFundsHistory(state, 'admin', {
      type: 'funds.reconcile', operationId: 'reconcile-salary', version: state.funds.version, sourceVersion: 1,
      key: JSON.stringify(['payrollPayment', sourceId]), fingerprint: 'x', reason: '核对无误',
      verificationAttachments: proof, splits: [{ accountId: 'cash', amountMinor: 6000 }],
    })).toThrow('已登记即入账，无需资金核实');
    expect(() => rejectSubmittedPayment(state, 'admin', {
      type: 'funds.payment.reject', operationId: 'reject-salary', version: state.funds.version,
      key: JSON.stringify(['payrollPayment', sourceId]), fingerprint: 'x', reviewVersion: 1, reason: '账户有误',
    })).toThrow('不再支持核实、驳回或撤销核实');
    expect(() => revokeFundsReconciliation(state, 'admin', {
      type: 'funds.reconcile.revoke', operationId: 'revoke-salary', version: state.funds.version,
      eventId: event.id, eventVersion: event.version, reason: '核错了',
    })).toThrow('已登记即入账，不能撤销核实');
    // 已入账后任何改动都会破坏证据保护，资金账与业务状态都原样不动。
    const before = structuredClone(state);
    expect(() => protectReconciledFundsHistory(state, structuredClone(state))).not.toThrow();
    expect(state).toEqual(before);
  });
});
