import { expect, it } from 'vitest';
import { inventoryView } from '../../server/inventory.mjs';

it('returns the actual linked collection account name without changing stored data', () => {
  const payload = {
    users: [{ id: 'admin', role: '管理员', status: '正常' }],
    payments: [{ id: 'payment', sourceId: 'dispatch', sourceLineId: 'line', method: '银行转账' }],
    funds: { accounts: [{ id: 'bank', name: '公司工商银行' }], receiptReviews: { payment: { accountId: 'bank', version: 2 } } },
    inventory: { documents: [{ id: 'dispatch', kind: 'dispatch', mode: 'sale', status: 'confirmed', lines: [{ id: 'line' }] }] },
  };
  const before = structuredClone(payload);
  expect(inventoryView(payload, 'admin').documents[0].lines[0]).toMatchObject({ paymentAccountId: 'bank', paymentAccountName: '公司工商银行', receiptReviewVersion: 2 });
  expect(payload).toEqual(before);
  payload.funds.accounts = [];
  expect(inventoryView(payload, 'admin').documents[0].lines[0].paymentAccountName).toBe('');
});
