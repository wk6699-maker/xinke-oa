import { expect, it } from 'vitest';
import { previewFundsHistory } from '../../server/funds-history.mjs';
import { changePaymentAmount, paymentCorrectionSource } from '../../server/payment-correction-source.mjs';
import { assignRecordNumbers } from '../../server/record-numbering.mjs';

function fixture() {
  const payment = { id: 'payment', amount: 60, date: '2026-11-02', method: '现金', attachments: [] };
  const payload = { dailyExpenses: [{ id: 'expense', docId: 'DAY', amount: 100, reimburser: 'Fixture', paymentRecords: [payment] }] };
  const evidence = previewFundsHistory(payload).pending[0];
  const event = { ...evidence, evidenceFingerprint: evidence.fingerprint };
  return { payload, event };
}

it('accepts legacy evidence after numbering but still rejects business changes', () => {
  const { payload, event } = fixture();
  assignRecordNumbers({}, payload, new Date('2026-11-26T00:00:00Z'));
  expect(payload.dailyExpenses[0].paymentRecords[0]).toHaveProperty('recordNumber');
  expect(paymentCorrectionSource(payload, event).payment).toBe(payload.dailyExpenses[0].paymentRecords[0]);
  payload.dailyExpenses[0].paymentRecords[0].method = 'Changed';
  expect(() => paymentCorrectionSource(payload, event)).toThrow('证据已变化');
});

it('rejects duplicate expense and payment identities rather than selecting the first source', () => {
  for (const duplicate of ['expense', 'payment']) {
    const { payload, event } = fixture();
    if (duplicate === 'expense') payload.dailyExpenses.push(structuredClone(payload.dailyExpenses[0]));
    else payload.dailyExpenses[0].paymentRecords.push(structuredClone(payload.dailyExpenses[0].paymentRecords[0]));
    expect(() => paymentCorrectionSource(payload, event)).toThrow('不唯一');
  }
});

it('rechecks the original daily expense evidence and rejects missing sources', () => {
  const { payload, event } = fixture();
  expect(paymentCorrectionSource(payload, event).payment).toBe(payload.dailyExpenses[0].paymentRecords[0]);
  payload.dailyExpenses[0].reimburser = 'Changed';
  expect(() => paymentCorrectionSource(payload, event)).toThrow('证据已变化');
  payload.dailyExpenses = [];
  expect(() => paymentCorrectionSource(payload, event)).toThrow('不存在');
});

it('includes other daily payments in the execution limit without changing them', () => {
  const { payload, event } = fixture();
  payload.dailyExpenses[0].paymentRecords.push({ id: 'second', amount: 30, date: '2026-11-03', method: '现金', attachments: [] });
  const context = paymentCorrectionSource(payload, event);
  const before = structuredClone(payload);
  expect(() => changePaymentAmount(context, 7001, 6000)).toThrow('超过');
  expect(payload).toEqual(before);
  changePaymentAmount(context, 7000, 6000);
  expect(context.payment.amount).toBe(70);
  expect(payload.dailyExpenses[0].paymentRecords[1]).toEqual(before.dailyExpenses[0].paymentRecords[1]);
});

it('checks receipt limits and existing refunds without rewriting original evidence', () => {
  const payment = { id: 'receipt', clientId: 'client', docId: 'fee', amount: 60, paymentDate: '2026-11-02', method: '现金' };
  const payload = { clients: [{ id: 'client' }], records: [{ clientId: 'client', docId: 'fee', fee: 100, paid: 0 }], payments: [payment, { ...payment, id: 'refund', amount: -50 }] };
  const evidence = previewFundsHistory(payload).pending.find(item => item.sourceType === 'customerReceipt')!;
  const context = paymentCorrectionSource(payload, { ...evidence, evidenceFingerprint: evidence.fingerprint });
  const before = structuredClone(payload);
  expect(() => changePaymentAmount(context, 4000, 6000)).toThrow('覆盖已登记退款');
  expect(() => changePaymentAmount(context, 15100, 6000)).toThrow('剩余欠款');
  expect(payload).toEqual(before);
  changePaymentAmount(context, 7000, 6000);
  expect(payment.amount).toBe(70);
  expect(payload.payments[1]).toEqual(before.payments[1]);
});

function costFixture() {
  const payment = { id: 'merged', costIds: ['a', 'b'], supplier: 'Supplier', amount: 40, totalAmount: 60, paymentDate: '2026-11-02', method: '现金', operatorId: 'maker', attachments: [] };
  const payload = { costs: [
    { id: 'a', supplier: 'Supplier', amount: 40, paymentStatus: 'paid', paymentRecords: [payment] },
    { id: 'b', supplier: 'Supplier', amount: 60, paymentStatus: 'unpaid', paymentRecords: [{ ...payment, amount: 20 }] },
  ] };
  const evidence = previewFundsHistory(payload).pending[0];
  return { payload, event: { ...evidence, evidenceFingerprint: evidence.fingerprint } };
}

it('redistributes merged cost corrections in the original selection order and preserves other payments', () => {
  const { payload, event } = costFixture();
  const other = { ...payload.costs[1].paymentRecords[0], id: 'other', amount: 10, totalAmount: 10, costIds: ['b'] };
  payload.costs[1].paymentRecords.push(other);
  const context = paymentCorrectionSource(payload, event);
  const before = structuredClone(payload);
  expect(() => changePaymentAmount(context, 9001, 6000)).toThrow('超过');
  expect(payload).toEqual(before);
  changePaymentAmount(context, 7000, 6000);
  expect(context.fundsAllocations).toEqual([{ sourceId: 'a', amountMinor: 4000 }, { sourceId: 'b', amountMinor: 3000 }]);
  expect(payload.costs[1].paymentRecords).toContainEqual(other);
  expect(previewFundsHistory(payload).pending.find(item => item.sourceId === 'cost:merged')).toMatchObject({ amountMinor: 7000, issues: [] });
  const current = previewFundsHistory(payload).pending.find(item => item.sourceId === 'cost:merged')!;
  const nextContext = paymentCorrectionSource(payload, { ...current, evidenceFingerprint: current.fingerprint });
  changePaymentAmount(nextContext, 2000, 7000);
  expect(payload.costs.map(cost => cost.paymentStatus)).toEqual(['unpaid', 'unpaid']);
  expect(payload.costs[1].paymentRecords).toEqual([other]);
});

it('rejects missing, duplicate and inconsistent merged cost identities', () => {
  for (const corruption of ['missing', 'duplicate', 'selection', 'supplier']) {
    const { payload, event } = costFixture();
    if (corruption === 'missing') payload.costs.pop();
    if (corruption === 'duplicate') payload.costs.push(structuredClone(payload.costs[0]));
    if (corruption === 'selection') payload.costs[1].paymentRecords[0].costIds = ['b'];
    if (corruption === 'supplier') payload.costs[1].supplier = 'Changed';
    expect(() => paymentCorrectionSource(payload, event)).toThrow();
  }
});
