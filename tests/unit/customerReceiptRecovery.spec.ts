import { describe, expect, it } from 'vitest';
import { clearCustomerReceiptRecovery, readCustomerReceiptRecovery, writeCustomerReceiptRecovery } from '../../src/services/customerReceiptRecovery';
import type { CustomerReceiptCommand } from '../../src/types/customerReceipt';

function storage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
}

const command: CustomerReceiptCommand = {
  operationId: 'receipt-1',
  payment: { id: 'receipt-1', clientId: 'client-1', docId: 'fee-1', paymentDate: '2026-11-22', method: '现金', amount: 10.25, note: '凭证', attachments: [] },
  funds: { version: 2, splits: [{ accountId: 'account-1', amountMinor: 1025 }] },
};

describe('customer receipt recovery', () => {
  it('recovers historical submission and rejected corrections using distinct operation ids', () => {
    for (const reviewVersion of [0, 2]) {
      const store = storage();
      const correction = { ...command, operationId: `resubmit-${reviewVersion}`, reviewVersion };
      writeCustomerReceiptRecovery(store, 'user-1', correction);
      expect(readCustomerReceiptRecovery(store, 'user-1')).toEqual(correction);
      clearCustomerReceiptRecovery(store, 'user-1', correction.operationId);
      expect(readCustomerReceiptRecovery(store, 'user-1')).toBeUndefined();
    }
  });
  it('keeps the exact original request per user and only clears its own operation', () => {
    const store = storage();
    writeCustomerReceiptRecovery(store, 'user-1', command);
    expect(readCustomerReceiptRecovery(store, 'user-1')).toEqual(command);
    expect(readCustomerReceiptRecovery(store, 'user-2')).toBeUndefined();
    expect(() => writeCustomerReceiptRecovery(store, 'user-1', command)).toThrow('尚有未确认回款');
    clearCustomerReceiptRecovery(store, 'user-1', 'other');
    expect(readCustomerReceiptRecovery(store, 'user-1')).toEqual(command);
    clearCustomerReceiptRecovery(store, 'user-1', command.operationId);
    expect(readCustomerReceiptRecovery(store, 'user-1')).toBeUndefined();
  });

  it('rejects damaged or inconsistent recovery records', () => {
    const store = storage();
    const key = 'yunqiao-unconfirmed-customer-receipt:user-1';
    store.setItem(key, '{');
    expect(() => readCustomerReceiptRecovery(store, 'user-1')).toThrow('恢复信息异常');
    store.setItem(key, JSON.stringify({ version: 1, userId: 'user-1', command: { ...command, funds: { ...command.funds, splits: [{ accountId: 'account-1', amountMinor: 1024 }] } } }));
    expect(() => readCustomerReceiptRecovery(store, 'user-1')).toThrow('恢复信息异常');
  });

  it('reports storage failure before a receipt can be submitted', () => {
    const store = storage();
    store.setItem = () => { throw new Error('storage unavailable'); };
    expect(() => writeCustomerReceiptRecovery(store, 'user-1', command)).toThrow('本次回款未提交');
    expect(readCustomerReceiptRecovery(store, 'user-1')).toBeUndefined();
  });
});
