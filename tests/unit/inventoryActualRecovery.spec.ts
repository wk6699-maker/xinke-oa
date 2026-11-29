import { describe, expect, it } from 'vitest';
import { clearActualRecovery, readActualRecovery, writeActualRecovery, type ActualFundsCommand } from '../../src/services/inventoryActualRecovery';

const command = (): ActualFundsCommand => ({ type: 'refund.save', operationId: 'refund', data: { sourceId: 'return', clientId: 'client', docId: 'fee', amount: '60', date: '2026-11-15', method: '现金', attachments: [] }, funds: { version: 1, splits: [{ accountId: 'a', amountMinor: 6000 }] } });
const storage = () => {
  const data = new Map<string, string>();
  return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } };
};
describe('actual funds recovery', () => {
  it('restores daily expense payments only with their evidence fingerprint and voucher', () => {
    const s = storage();
    const c: ActualFundsCommand = { ...command(), type: 'dailyExpense.pay', data: { id: 'daily', fingerprint: 'a'.repeat(64), date: '2026-11-15', method: '现金', amount: '60', attachments: [{ id: 'upload-abcd-1234.txt', name: 'proof.txt', url: '/uploads/upload-abcd-1234.txt' }] } };
    writeActualRecovery(s, 'a', c);
    expect(readActualRecovery(s, 'a', 'dailyExpense.pay')).toEqual(c);
    expect(readActualRecovery(s, 'a', 'payroll.pay')).toBeUndefined();
    expect(() => writeActualRecovery(storage(), 'a', { ...c, data: { ...c.data, fingerprint: '' } })).toThrow();
    expect(() => writeActualRecovery(storage(), 'a', { ...c, data: { ...c.data, attachments: [] } })).toThrow();
  });
  it('restores wages separately from refunds and validates salary version and net amount', () => {
    const s = storage();
    const c: ActualFundsCommand = { ...command(), type: 'payroll.pay', data: { id: 'salary', version: 3, date: '2026-11-15', method: '现金', amount: '60.00', attachments: [] } };
    writeActualRecovery(s, 'a', c);
    expect(readActualRecovery(s, 'a', 'payroll.pay')).toEqual(c);
    expect(readActualRecovery(s, 'a', 'refund.save')).toBeUndefined();
    expect(() => writeActualRecovery(storage(), 'a', { ...c, data: { ...c.data, version: undefined } })).toThrow();
    expect(() => writeActualRecovery(storage(), 'a', { ...c, data: { ...c.data, amount: '59' } })).toThrow();
  });
  it('isolates users and scopes, refuses overwrite and clears only original operation', () => {
    const s = storage();
    writeActualRecovery(s, 'a', command());
    expect(readActualRecovery(s, 'a', 'refund.save')).toEqual(command());
    expect(readActualRecovery(s, 'b', 'refund.save')).toBeUndefined();
    expect(readActualRecovery(s, 'a', 'approval.pay')).toBeUndefined();
    expect(() => writeActualRecovery(s, 'a', command())).toThrow('未确认');
    clearActualRecovery(s, 'a', 'refund.save', 'wrong');
    expect(s.data.size).toBe(1);
    clearActualRecovery(s, 'a', 'refund.save', 'refund');
    expect(s.data.size).toBe(0);
  });
  it.each([
    { ...command(), operationId: '' },
    { ...command(), data: { ...command().data, amount: '60.001' } },
    { ...command(), data: { ...command().data, date: '2026-02-30' } },
    { ...command(), data: { ...command().data, method: '来往顶账' } },
    { ...command(), funds: { version: 1, splits: [{ accountId: 'a', amountMinor: 5900 }] } },
    { ...command(), funds: { version: 1, splits: [{ accountId: 'a', amountMinor: 3000 }, { accountId: 'a', amountMinor: 3000 }] } },
    { ...command(), type: 'approval.pay' as const, data: { ...command().data, id: 'approval', version: 3 } },
  ])('rejects invalid recovery without destroying evidence', c => {
    const s = storage();
    expect(() => writeActualRecovery(s, 'a', c)).toThrow('恢复信息');
    expect(s.data.size).toBe(0);
    s.setItem('yunqiao-unconfirmed-actual:a:refund.save', JSON.stringify({ version: 1, userId: 'a', command: c }));
    expect(() => readActualRecovery(s, 'a', 'refund.save')).toThrow();
    expect(s.data.size).toBe(1);
  });
});
