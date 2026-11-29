import { expect, it } from 'vitest';
import type { CostPaymentCommand } from '../../src/types/costPayment';
import { clearCostPaymentRecovery, readCostPaymentRecovery, writeCostPaymentRecovery } from '../../src/services/costPaymentRecovery';

const command: CostPaymentCommand = { operationId: 'payment', costIds: ['first', 'second'], amount: 25, paymentDate: '2026-11-22', attachments: [{ id: 'voucher', name: 'voucher.txt', mime: 'text/plain', size: 2, url: '/uploads/voucher' }], funds: { version: 2, method: '现金', splits: [{ accountId: 'cash', amountMinor: 2500 }] } };
function fixture() {
  const entries = new Map<string, string>();
  return { entries, storage: { getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => { entries.set(key, value); }, removeItem: (key: string) => { entries.delete(key); } } };
}

it('preserves the full request per user and refuses to replace an uncertain operation', () => {
  const { storage } = fixture();
  writeCostPaymentRecovery(storage, 'first', command);
  expect(readCostPaymentRecovery(storage, 'first')).toEqual(command);
  expect(readCostPaymentRecovery(storage, 'second')).toBeUndefined();
  expect(() => writeCostPaymentRecovery(storage, 'first', { ...command, operationId: 'other' })).toThrow('未确认');
  clearCostPaymentRecovery(storage, 'first', 'other');
  expect(readCostPaymentRecovery(storage, 'first')).toEqual(command);
  clearCostPaymentRecovery(storage, 'first', command.operationId);
  expect(readCostPaymentRecovery(storage, 'first')).toBeUndefined();
});

it.each([
  { ...command, costIds: [] },
  { ...command, costIds: ['same', 'same'] },
  { ...command, amount: -1 },
  { ...command, attachments: [null] },
  { ...command, funds: { ...command.funds, splits: [{ accountId: 'cash', amountMinor: 2501 }] } },
  { ...command, funds: { ...command.funds, splits: [{ accountId: 'cash', amountMinor: 1250 }, { accountId: 'cash', amountMinor: 1250 }] } },
  { ...command, funds: { ...command.funds, splits: [{ accountId: 'cash', amountMinor: 25.5 }] } },
  { ...command, action: 'edit' },
])('blocks malformed recovery without removing evidence: %j', invalid => {
  const { storage, entries } = fixture();
  storage.setItem('yunqiao-unconfirmed-cost-payment:user', JSON.stringify({ version: 1, userId: 'user', command: invalid }));
  expect(() => readCostPaymentRecovery(storage, 'user')).toThrow('恢复信息异常');
  expect(entries.size).toBe(1);
});

it('does not hide storage failures or permit a request without a durable journal', () => {
  const { storage } = fixture();
  storage.setItem = () => { throw new Error('storage unavailable'); };
  expect(() => writeCostPaymentRecovery(storage, 'user', command)).toThrow('storage unavailable');
  expect(readCostPaymentRecovery(storage, 'user')).toBeUndefined();
});
