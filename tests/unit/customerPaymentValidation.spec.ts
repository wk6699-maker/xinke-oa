import { expect, it } from 'vitest';
import { validateCustomerPayments } from '../../server/customer-payment-validation.mjs';

const record = { id: 'fee', clientId: 'client', docId: 'doc', fee: 100, paid: 10 };
const receipt = { id: 'payment', clientId: 'client', docId: 'doc', amount: 70 };
const initial = () => ({ records: [record], payments: [receipt] });

it('counts base collections, prior receipts and refunds in integer cents', () => {
  const current = initial();
  expect(() => validateCustomerPayments(current, { ...current, payments: [receipt, { ...receipt, id: 'new', amount: 20 }] })).not.toThrow();
  expect(() => validateCustomerPayments(current, { ...current, payments: [receipt, { ...receipt, id: 'new', amount: 20.01 }] })).toThrow('剩余欠款');
  expect(() => validateCustomerPayments(current, { ...current, payments: [receipt, { ...receipt, id: 'refund', amount: -10 }, { ...receipt, id: 'new', amount: 30 }] })).not.toThrow();
});

it('retains historical overpayments and permits reductions, but blocks increases', () => {
  const current = { ...initial(), payments: [{ ...receipt, amount: 120 }] };
  expect(() => validateCustomerPayments(current, { ...current, payments: [{ ...current.payments[0], note: 'verified' }] })).not.toThrow();
  expect(() => validateCustomerPayments(current, { ...current, payments: [{ ...receipt, amount: 110 }] })).not.toThrow();
  expect(() => validateCustomerPayments(current, { ...current, payments: [{ ...receipt, amount: 121 }] })).toThrow('剩余欠款');
});

it('never mixes clients sharing a document number and rejects missing identities', () => {
  const current = initial();
  const other = { ...receipt, id: 'other', clientId: 'other', amount: 1000 };
  const next = { ...current, records: [record, { ...record, id: 'other', clientId: 'other', fee: 1000, paid: 0 }], payments: [receipt, other, { ...receipt, id: 'new', amount: 20 }] };
  expect(() => validateCustomerPayments(current, next)).not.toThrow();
  const legacy = { ...receipt, id: 'legacy', clientId: undefined };
  expect(() => validateCustomerPayments({ ...current, payments: [receipt, legacy] }, { ...next, payments: [...next.payments, legacy] })).toThrow('归属待核实');
  expect(() => validateCustomerPayments(current, { ...current, payments: [receipt, receipt] })).toThrow('身份不唯一');
  expect(() => validateCustomerPayments(current, { ...current, payments: [{ ...receipt, id: 'new', docId: 'missing' }] })).toThrow('不存在');
});

it('revalidates increased or reassigned receipts and rejects malformed monetary values', () => {
  const current = initial();
  expect(() => validateCustomerPayments(current, { ...current, payments: [{ ...receipt, amount: 91 }] })).toThrow('剩余欠款');
  for (const amount of [NaN, Infinity, 1.001, Number.MAX_SAFE_INTEGER]) {
    expect(() => validateCustomerPayments(current, { ...current, payments: [{ ...receipt, amount }] })).toThrow();
  }
});
