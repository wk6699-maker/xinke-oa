import { expect, it, vi } from 'vitest';
import { describePaymentDifference, readConfirmedPayment, readSavedPayment } from '../../src/services/confirmedPayment';
import type { PaymentItem } from '../../src/types/domain';

const payment: PaymentItem = { id: 'receipt', clientId: 'client', docId: 'doc', amount: 3000, paymentDate: '2026-11-24', expectedPaymentDate: '2026-11-29', method: '银行转账', note: '凭证', attachments: [] };

it('confirms an identical stored receipt using a fresh read without submitting money', async () => {
  const remote = { version: 10, payload: { payments: [{ ...payment, operatorName: '经办人' }] } };
  const api = vi.fn(async () => new Response(JSON.stringify(remote)));
  expect(await readConfirmedPayment(api, payment)).toEqual(remote);
  expect(api).toHaveBeenCalledExactlyOnceWith('/api/state', { headers: { accept: 'application/json' }, cache: 'no-store' });
});

it('does not confirm changed amounts, dates, notes, attachments or another receipt', async () => {
  for (const changed of [{ amount: 500 }, { expectedPaymentDate: '2026-11-19' }, { paymentDate: '2026-11-23' }, { note: '不同' }, { attachments: [{ id: 'other' }] }, { id: 'other' }]) {
    const api = vi.fn(async () => new Response(JSON.stringify({ version: 10, payload: { payments: [{ ...payment, ...changed }] } })));
    expect(await readConfirmedPayment(api, payment)).toBeNull();
  }
});

it('keeps recovery unresolved when the server cannot verify the receipt', async () => {
  await expect(readConfirmedPayment(async () => new Response('', { status: 401 }), payment)).rejects.toThrow('无法核实');
  await expect(readConfirmedPayment(async () => new Response(JSON.stringify({ version: 10, payload: null })), payment)).rejects.toThrow('不完整');
});

it('restores only the exact server receipt belonging to the selected customer', async () => {
  const remote = { version: 10, payload: { payments: [{ ...payment, expectedPaymentDate: '2026-11-19' }] } };
  const api = vi.fn(async () => new Response(JSON.stringify(remote)));
  expect((await readSavedPayment(api, payment.id, payment.clientId)).payment.expectedPaymentDate).toBe('2026-11-19');
  await expect(readSavedPayment(api, 'missing', payment.clientId)).rejects.toThrow('原回款');
  await expect(readSavedPayment(api, payment.id, 'other-client')).rejects.toThrow('原回款');
  expect(api).toHaveBeenCalledTimes(3);
  expect(api).toHaveBeenLastCalledWith('/api/state', { headers: { accept: 'application/json' }, cache: 'no-store' });
});

it('identifies the exact remaining payment date conflict without treating it as a saved draft', () => {
  const actual = { ...payment, expectedPaymentDate: '2026-11-19' };
  expect(describePaymentDifference(actual, payment)).toBe('剩余尾款支付时间：已保存“2026-11-19”，窗口“2026-11-29”');
});
