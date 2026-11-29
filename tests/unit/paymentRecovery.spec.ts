import { expect, it } from 'vitest';
import { clearPaymentRecovery, readPaymentRecovery, writePaymentRecovery } from '../../src/services/paymentRecovery';
import type { PaymentItem } from '../../src/types/domain';

it('keeps the exact receipt scoped to its user and only clears the confirmed identity', () => {
  const entries = new Map<string, string>();
  const storage = { getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => { entries.set(key, value); }, removeItem: (key: string) => { entries.delete(key); } };
  const payment: PaymentItem = { id: 'stable', clientId: 'client', docId: 'doc', paymentDate: '2026-11-22', method: '现金', amount: 25, note: 'evidence', attachments: [] };
  writePaymentRecovery(storage, 'first', payment, false);
  expect(readPaymentRecovery(storage, 'first')).toEqual({ payment, editing: false });
  expect(readPaymentRecovery(storage, 'second')).toBeUndefined();
  clearPaymentRecovery(storage, 'second', payment.id);
  clearPaymentRecovery(storage, 'first', 'different');
  expect(readPaymentRecovery(storage, 'first')).toEqual({ payment, editing: false });
  writePaymentRecovery(storage, 'first', payment, true);
  expect(readPaymentRecovery(storage, 'first')).toEqual({ payment, editing: true });
  clearPaymentRecovery(storage, 'first', payment.id);
  expect(readPaymentRecovery(storage, 'first')).toBeUndefined();
});

it('does not silently discard malformed recovery data', () => {
  const storage = { getItem: () => '{"version":1,"userId":"first","payment":{}}', setItem: () => {}, removeItem: () => {} };
  expect(() => readPaymentRecovery(storage, 'first')).toThrow('恢复信息异常');
});
