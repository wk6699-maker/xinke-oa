import { expect, it } from 'vitest';
import { clearSupplierPaymentRecovery, readSupplierPaymentRecovery, writeSupplierPaymentRecovery } from '../../src/services/supplierPaymentRecovery';

const command = {
  type: 'supplierPayment.add' as const, operationId: 'payment',
  data: { id: 'purchase', version: 3, amount: '25.00', date: '2026-11-22', method: '现金', note: '', attachments: [{ id: 'upload-abc.txt', name: 'voucher.txt', url: '/uploads/upload-abc.txt' }] },
  funds: { version: 2, splits: [{ accountId: 'cash', amountMinor: 2500 }] },
};
function fixture() {
  const entries = new Map<string, string>();
  return { entries, storage: { getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => { entries.set(key, value); }, removeItem: (key: string) => { entries.delete(key); } } };
}

it('restores the original command across readers and isolates users', () => {
  const { storage } = fixture();
  writeSupplierPaymentRecovery(storage, 'first', command);
  expect(readSupplierPaymentRecovery(storage, 'first')).toEqual(command);
  expect(readSupplierPaymentRecovery(storage, 'second')).toBeUndefined();
  expect(() => writeSupplierPaymentRecovery(storage, 'first', { ...command, operationId: 'other' })).toThrow('未确认');
  clearSupplierPaymentRecovery(storage, 'first', 'other');
  expect(readSupplierPaymentRecovery(storage, 'first')).toEqual(command);
  clearSupplierPaymentRecovery(storage, 'first', command.operationId);
  expect(readSupplierPaymentRecovery(storage, 'first')).toBeUndefined();
});

it.each([
  { ...command, type: 'approval.pay' },
  { ...command, operationId: '' },
  { ...command, operationId: 'x'.repeat(181) },
  { ...command, data: { ...command.data, version: -1 } },
  { ...command, data: { ...command.data, amount: '25.001' } },
  { ...command, data: { ...command.data, amount: '2.5e1' } },
  { ...command, data: { ...command.data, amount: '0' } },
  { ...command, data: { ...command.data, date: '2026-02-30' } },
  { ...command, data: { ...command.data, method: '来往顶账' } },
  { ...command, data: { ...command.data, attachments: [] } },
  { ...command, data: { ...command.data, attachments: [null] } },
  { ...command, data: { ...command.data, attachments: [{ ...command.data.attachments[0], url: 'https://invalid.test' }] } },
  { ...command, funds: { ...command.funds, splits: [{ accountId: 'cash', amountMinor: 2501 }] } },
  { ...command, funds: { ...command.funds, splits: [{ accountId: 'cash', amountMinor: 1250 }, { accountId: 'cash', amountMinor: 1250 }] } },
  { ...command, funds: { ...command.funds, splits: [{ accountId: 'cash', amountMinor: 25.5 }] } },
])('blocks malformed recovery without deleting evidence: %j', invalid => {
  const { entries, storage } = fixture();
  storage.setItem('yunqiao-unconfirmed-supplier-payment:user', JSON.stringify({ version: 1, userId: 'user', command: invalid }));
  expect(() => readSupplierPaymentRecovery(storage, 'user')).toThrow('恢复信息异常');
  expect(entries.size).toBe(1);
});

it('validates before writing and never overwrites valid recovery with an invalid command', () => {
  const { entries, storage } = fixture();
  expect(() => writeSupplierPaymentRecovery(storage, 'user', { ...command, funds: { version: 2, splits: [] } })).toThrow('恢复信息异常');
  expect(entries.size).toBe(0);
});

it('propagates storage failure so callers cannot send an unjournaled payment', () => {
  const { storage } = fixture();
  storage.setItem = () => { throw new Error('storage unavailable'); };
  expect(() => writeSupplierPaymentRecovery(storage, 'user', command)).toThrow('storage unavailable');
  expect(readSupplierPaymentRecovery(storage, 'user')).toBeUndefined();
});
