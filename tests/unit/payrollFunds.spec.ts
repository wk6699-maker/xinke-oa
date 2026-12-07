import { describe, expect, it } from 'vitest';
import { payrollFundsCommand } from '../../server/payroll-funds-command.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';

const fixture = () => ({
  users: [{ id: 'admin', role: '管理员', status: '正常' }, { id: 'other', role: '管理员', status: '正常' }],
  payroll: { records: [{ id: 'salary', status: 'approved', version: 3, net: 60 }] },
  funds: { schemaVersion: 1, version: 1, accounts: [{ id: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 10000, grants: [] }], entries: [], audit: [], operations: {} },
});
const command = () => ({ type: 'pay', id: 'salary', version: 3, paymentDate: '2026-11-15', method: '现金', operationId: 'salary-pay', funds: { version: 1, splits: [{ accountId: 'cash', amountMinor: 6000 }] } });
describe('payroll actual funds', () => {
  it('rejects positive salary issues that omit or null the account allocation', () => {
    for (const funds of [undefined, null, false, 0]) {
      const state = fixture();
      const before = structuredClone(state);
      expect(() => payrollFundsCommand(state, 'admin', { ...command(), funds })).toThrow('请选择实际发放资金账户');
      expect(state).toEqual(before);
    }
  });
  it('records zero net wages without creating a funds event', () => {
    const state = fixture();
    state.payroll.records[0].net = 0;
    const result = payrollFundsCommand(state, 'admin', { type: 'pay', id: 'salary', version: 3, paymentDate: '2026-11-15' });
    expect(result.result.status).toBe('paid');
    expect(result.payload.funds).toEqual(state.funds);
    expect(state.payroll.records[0].status).toBe('approved');
  });
  it('posts approved net wages atomically and only replays the same authorized request', () => {
    const before = fixture();
    const result = payrollFundsCommand(before, 'admin', command());
    expect(before.payroll.records[0].status).toBe('approved');
    expect(result.result).toMatchObject({ status: 'paid', method: '现金', paymentDate: '2026-11-15' });
    expect(fundsBalanceMinor(result.payload, 'cash')).toBe(4000);
    expect(payrollFundsCommand(result.payload, 'admin', command()).replay).toBe(true);
    expect(() => payrollFundsCommand(result.payload, 'other', command())).toThrow();
    expect(() => payrollFundsCommand(result.payload, 'admin', { ...command(), paymentDate: '2026-11-16' })).toThrow();
    const { funds: _funds, ...legacy } = command();
    expect(() => payrollFundsCommand(result.payload, 'admin', legacy)).toThrow('原资金请求');
  });
  it('rejects mismatched amounts, unapproved wages, insufficient balance and forbidden access without changes', () => {
    for (const change of ['amount', 'status', 'balance', 'permission']) {
      const state = fixture();
      const request = command();
      if (change === 'amount') request.funds.splits[0].amountMinor = 5999;
      if (change === 'status') state.payroll.records[0].status = 'pending';
      if (change === 'balance') state.funds.accounts[0].openingBalanceMinor = 100;
      if (change === 'permission') state.users[0].role = '普通';
      const before = structuredClone(state);
      expect(() => payrollFundsCommand(state, 'admin', request)).toThrow();
      expect(state).toEqual(before);
    }
  });
});
