import { expect, test } from '@playwright/test';
import { inventoryFixture } from '../inventory-fixture.mjs';

// 票 04：借款、工资发放、日常费用付款登记即入账后，资金核实接口不再接受对这三类来源的
// 核实、驳回、撤销核实请求（票 05 下线资金核实页签与弹窗）。这里直接从服务端验拒止。
test('direct-posted borrowing, payroll and daily expense payments refuse reconciliation commands', async () => {
  const api = await inventoryFixture(19421);
  try {
    const version = async () => (await api.request('/api/funds/accounts')).body.version;
    for (const [type, key] of [
      ['funds.reconcile', JSON.stringify(['borrowing', 'borrowing:b1'])],
      ['funds.reconcile.revoke', JSON.stringify(['payrollPayment', 'payroll:p1:p1'])],
      ['funds.payment.reject', JSON.stringify(['dailyExpensePayment', 'expense:d1:e1'])],
    ] as const) {
      const body = { type, operationId: `revoke-${type}`, version: await version(), sourceVersion: 1, key, eventId: 'e', eventVersion: 1, fingerprint: 'f', reason: '账户需要重新核对', splits: [] };
      const response = await api.request('/api/funds/commands', body);
      expect(response.status, JSON.stringify(response.body)).toBe(400);
      if (type === 'funds.payment.reject') expect(response.body.error).toContain('不再支持核实、驳回或撤销核实');
    }
  } finally { await api.close(); }
});
