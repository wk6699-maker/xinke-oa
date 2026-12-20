import { describe, expect, it } from 'vitest';
import { protectReconciledFundsHistory } from '../../server/funds-history.mjs';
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

describe('payroll installments are posted on registration and stay protected', () => {
  it('posts the first installment immediately and leaves no pending verification row', () => {
    const initial = fixture();
    const state = payrollFundsCommand(initial, 'admin', register(initial)).payload;
    expect(state.payroll.records[0].paymentRecords[0]).toMatchObject({ status: 'verified', amount: 40 });
    // 票 04：第一笔 40/100 只到部分发放，记录级仍是未付清。
    expect(state.payroll.records[0].status).toBe('unpaid');
    expect(state.funds.entries).toEqual([expect.objectContaining({ accountId: 'cash', kind: 'expense', amountMinor: -4000 })]);
    expect(fundsBalanceMinor(state, 'cash')).toBe(100000 - 4000);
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
    expect(() => protectReconciledFundsHistory(state, structuredClone(state))).not.toThrow();
  });

  it('keeps the guard satisfied after posting and refuses tampering with the posted evidence', () => {
    let state = fixture();
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 60 })).payload;
    expect(() => protectReconciledFundsHistory(state, structuredClone(state))).not.toThrow();
    const tampered = structuredClone(state);
    tampered.payroll.records[0].paymentRecords[0].amount = 1;
    expect(() => protectReconciledFundsHistory(state, tampered)).toThrow('不可直接修改或删除');
    const before = structuredClone(state);
    expect(state).toEqual(before);
  });
});
