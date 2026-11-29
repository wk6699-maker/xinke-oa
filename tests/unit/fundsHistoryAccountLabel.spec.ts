import { expect, it } from 'vitest';
import { displaySourceNumber, historyAccountLabel } from '../../src/services/fundsHistoryPresentation';
import type { FundsAccount } from '../../src/types/funds';

const bank: FundsAccount = { id: 'bank', version: 1, name: '公司基本户', kind: 'bank', ownership: 'corporate', custodian: '', institution: '工商银行', last4: '1234', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 0, enabled: true, createdBy: 'admin', createdAt: '', updatedBy: 'admin', updatedAt: '' };

it('shows the explicitly selected bank instead of a generic payment method', () => {
  expect(historyAccountLabel({ accountIds: ['bank'], method: '银行转账' }, [bank])).toBe('公司基本户');
  expect(historyAccountLabel({ receiptReview: { accountId: 'bank' }, method: '银行转账' }, [bank])).toBe('公司基本户');
});

it('does not guess accounts and handles unavailable or multiple accounts', () => {
  const cash = { ...bank, id: 'cash', name: '现金账户', kind: 'cash' as const, institution: '', last4: '' };
  expect(historyAccountLabel({ accountIds: ['bank', 'cash'], method: '现金' }, [bank, cash])).toBe('公司基本户；现金账户');
  expect(historyAccountLabel({ accountIds: ['private'], method: '银行转账' }, [bank])).toBe('账户不可查看');
  expect(historyAccountLabel({ method: '银行转账' }, [bank])).toBe('银行转账');
  expect(historyAccountLabel({ method: null }, [bank])).toBe('待核实');
});

it('uses the receipt number without changing other source document numbers', () => {
  const item = { sourceType: 'customerReceipt', sourceId: 'payment:p', documentNumber: 'sale-2026112510002-1', recordNumber: 'HK-20261125-00002' };
  expect(displaySourceNumber(item)).toBe('HK-20261125-00002');
  expect(displaySourceNumber({ ...item, sourceType: 'supplierPayment' })).toBe(item.documentNumber);
  expect(displaySourceNumber({ ...item, recordNumber: null })).toBe(item.documentNumber);
});

it('uses the customer refund record number instead of the return document number', () => {
  const item = { sourceType: 'customerRefund', sourceId: 'refund:refund-id', documentNumber: '2026112500002', recordNumber: 'TK-20261126-00002' };
  expect(displaySourceNumber(item)).toBe('TK-20261126-00002');
  expect(displaySourceNumber({ ...item, recordNumber: null })).toBe('2026112500002');
});

it('prefers explicit account IDs over review data without exposing inaccessible accounts', () => {
  expect(historyAccountLabel({ accountIds: ['hidden'], receiptReview: { accountId: 'bank' }, method: '银行转账' }, [bank])).toBe('账户不可查看');
  expect(historyAccountLabel({ accountIds: [], receiptReview: { accountId: 'bank' }, method: null }, [bank])).toBe('公司基本户');
});

it('keeps refund identifiers private when no business number exists', () => {
  for (const sourceType of ['customerRefund', 'supplierRefund']) {
    expect(displaySourceNumber({ sourceType, sourceId: 'refund:internal-uuid' })).toBe('-');
    expect(displaySourceNumber({ sourceType, sourceId: 'refund:internal-uuid', recordNumber: 'TK-20261126-00002' })).toBe('TK-20261126-00002');
  }
});

it('uses legacy purchase business numbers only in the recognized format', () => {
  expect(displaySourceNumber({ sourceType: 'supplierPayment', sourceId: 'purchase:2026112400007:payment-id' })).toBe('2026112400007');
  expect(displaySourceNumber({ sourceType: 'supplierPayment', sourceId: 'purchase:20261124:payment-id' })).toBe('供应商付款 · payment-');
});

it('falls back to a short labeled reference for other sources', () => {
  expect(displaySourceNumber({ sourceType: 'payrollPayment', sourceId: 'payroll:abcdefghijkl' })).toBe('工资发放 · abcdefgh');
  expect(displaySourceNumber({ sourceType: 'futureSource', sourceId: 'short' })).toBe('futureSource · short');
  expect(displaySourceNumber({ sourceType: 'costPayment', sourceId: 'cost:internal', recordNumber: 'FK202611250001' })).toBe('FK202611250001');
});
