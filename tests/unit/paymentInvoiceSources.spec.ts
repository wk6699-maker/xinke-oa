import { expect, it } from 'vitest';
import { paymentInvoiceSources } from '../../src/services/paymentInvoiceSources';
import type { RecordItem } from '../../src/types/domain';

const fee: RecordItem = { id: 'fee', clientId: 'client', docId: 'doc', fee: 100, paid: 0, feeType: 'service', start: '', end: '', recordDate: '2026-11-21', paymentDate: '', method: '', note: '' };

it('offers every manual fee under the exact client and document without choosing one implicitly', () => {
  const second = { ...fee, id: 'second' };
  expect(paymentInvoiceSources([fee, second], fee)).toEqual([fee, second]);
});

it('excludes other clients, documents, reversals and non-fee line identifiers', () => {
  expect(paymentInvoiceSources([
    fee, { ...fee, clientId: 'other' }, { ...fee, docId: 'other' },
    { ...fee, reversed: true }, { ...fee, sourceLineId: 'line' },
  ], fee)).toEqual([fee]);
});

it('keeps generated sale fee identities for trusted server-side inventory line resolution', () => {
  const sale = { ...fee, id: 'sale-fee', sourceId: 'dispatch' };
  expect(paymentInvoiceSources([sale], fee)).toEqual([sale]);
  expect(sale.sourceId).toBe('dispatch');
});

it('leaves missing sources empty without changing receipt or fees', () => {
  const records = [fee];
  const payment = { clientId: 'client', docId: 'missing' };
  expect(paymentInvoiceSources(records, payment)).toEqual([]);
  expect(records).toEqual([fee]);
  expect(payment.docId).toBe('missing');
});
