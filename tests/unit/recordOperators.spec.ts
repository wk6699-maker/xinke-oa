import { expect, it } from 'vitest';
import { stampRecordOperators } from '../../server/record-operators.mjs';
import { previewFundsHistory } from '../../server/funds-history.mjs';

it('preserves attribution when object keys are reordered by state normalization', () => {
  const row = { id: 'cost', amount: 120, note: 'same', operatorId: 'admin', operatorUpdatedAt: 'original' };
  const current = { costs: [row], users: [{ id: 'reader', name: 'Reader' }] };
  const next = { costs: [{ note: 'same', amount: 120, id: 'cost' }] };
  stampRecordOperators(current, next, 'reader');
  expect(next.costs[0]).toEqual(row);
});

it('records the authenticated operator for new and edited fees and daily expenses', () => {
  for (const key of ['records', 'dailyExpenses', 'payments', 'costs', 'customerInfos', 'companyInfoEntries']) {
    const current = { users: [{ id: 'user', name: '操作人员' }], [key]: [{ id: 'old', amount: 10, operatorId: 'creator', operatorName: '创建人员' }] };
    const next = { [key]: [{ id: 'old', amount: 20, operatorId: 'spoof', operatorName: '伪造人员' }, { id: 'new', amount: 30 }] };
    stampRecordOperators(current, next, 'user');
    expect(next[key]).toEqual([
      expect.objectContaining({ id: 'old', operatorId: 'user', operatorName: '操作人员' }),
      expect.objectContaining({ id: 'new', operatorId: 'user', operatorName: '操作人员' }),
    ]);
  }
});

it('preserves existing attribution and missing history on unchanged records', () => {
  const records = [{ id: 'old', amount: 10, operatorId: 'creator', operatorName: '创建人员' }, { id: 'legacy', amount: 20 }];
  const next = { records: records.map(item => ({ ...item, operatorId: 'spoof', operatorName: '伪造人员' })) };
  stampRecordOperators({ users: [{ id: 'user', name: '操作人员' }], records }, next, 'user');
  expect(next.records[0]).toMatchObject({ operatorId: 'creator', operatorName: '创建人员' });
  expect(next.records[1]).not.toHaveProperty('operatorId');
});

it('preserves refund evidence fingerprints during an unchanged background state save', () => {
  const current = {
    users: [{ id: 'user', name: 'Operator' }],
    inventory: { refunds: [{ id: 'refund', amount: 50, date: '2026-11-15', method: 'cash' }] },
    payments: [{ id: 'refund', sourceId: 'refund', inventoryRefund: true, amount: -50,
      operatorId: 'user', operatorName: 'Operator', operatorUpdatedAt: '2026-11-26T01:00:00Z',
      recordNumber: 'HK-20261126-00001' }],
  };
  const fingerprint = previewFundsHistory(current).pending[0].fingerprint;
  const next = structuredClone(current);
  next.payments[0].operatorName = 'Spoofed';
  stampRecordOperators(current, next, 'user');
  expect(previewFundsHistory(next).pending[0].fingerprint).toBe(fingerprint);
  expect(next.payments[0]).toEqual(current.payments[0]);
  next.inventory.refunds[0].amount = 60;
  expect(previewFundsHistory(next).pending[0].fingerprint).not.toBe(fingerprint);
});
