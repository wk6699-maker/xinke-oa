import { expect, it } from 'vitest';
import { fundsSourceIndex } from '../../server/funds-source.mjs';
import { fundsLedgerView } from '../../server/funds-report.mjs';
import { fundsHistoryView } from '../../server/funds-history.mjs';

function fixture() {
  return {
    users: [{ id: 'admin', role: '管理员', status: '正常' }, { id: 'reader', role: '会计', status: '正常', permissionGroupId: 'finance' }],
    permissionGroups: [{ id: 'finance', permissions: ['fundsView'] }],
    payments: [{ id: 'receipt', clientId: 'client', docId: 'fee', amount: 1, paymentDate: '2026-11-23', method: '现金', privateNote: 'secret' }],
    costs: ['a', 'b'].map(id => ({ id, docId: 'fee', clientId: 'client', paymentRecords: [{ id: 'combined', amount: 1 }] })),
    inventory: { documents: [{ id: 'purchase', kind: 'purchase', status: 'confirmed', supplierPayments: [{ id: 'paid', date: '2026-11-23' }] }], refunds: [{ id: 'refund', supplierId: 'supplier' }, { id: 'cancelled', status: 'cancelled' }] },
    payroll: { records: [{ id: 'salary', status: 'paid', privateNote: 'salary-secret', paymentRecords: [{ id: 'part', amount: 3500, date: '2026-11-23', method: '现金', accountId: 'cash', status: 'verified', version: 2 }] }] },
    dailyExpenses: [{ id: 'expense', docId: 'DAY-1', paymentRecords: [{ id: 'part', date: '2026-11-23' }] }],
    funds: { schemaVersion: 1, version: 1, accounts: [{ id: 'cash', version: 1, openingDate: '2026-11-01', openingBalanceMinor: 0, grants: [{ userId: 'reader', rights: ['view'] }] }],
      events: [{ id: 'event', sourceType: 'customerReceipt', sourceId: 'payment:receipt' }],
      entries: [{ id: 'entry', eventId: 'event', accountId: 'cash', occurredOn: '2026-11-23', amountMinor: 100, kind: 'income' }], audit: [], operations: {} },
  };
}
const key = (type: string, id: string) => JSON.stringify([type, id]);

it('uses employees and reimbursers consistently in source index and account ledger', () => {
  const payload = fixture();
  Object.assign(payload.payroll.records[0], {
    employeeName: '工资员工', net: 3500, status: 'paid',
    paymentRecords: [{ id: 'part', amount: 3500, date: '2026-11-23', method: '现金', accountId: 'cash', status: 'verified', version: 1 }],
  });
  Object.assign(payload.dailyExpenses[0], { reimburser: '费用报销人', amount: 5000 });
  Object.assign(payload.dailyExpenses[0].paymentRecords[0], { amount: 5000, method: '现金', accountId: 'cash', fundsSubmitted: true, status: 'verified', version: 1 });
  // 票 04：工资与日常费用付款登记即入账，不再进资金核实的待核实清单；
  // 来源索引（业务身份）与账户流水仍然要取到员工与报销人姓名。
  const history = fundsHistoryView(payload, 'admin');
  expect(history.pending.filter(item => item.sourceType === 'payrollPayment' || item.sourceType === 'dailyExpensePayment')).toEqual([]);
  const sources = fundsSourceIndex(payload, 'admin');
  expect(sources.get(key('payrollPayment', 'payroll:salary:part'))?.counterpartyName).toBe('工资员工');
  expect(sources.get(key('dailyExpensePayment', 'expense:expense:part'))?.counterpartyName).toBe('费用报销人');
  for (const [type, id, name] of [['payrollPayment', 'payroll:salary:part', '工资员工'], ['dailyExpensePayment', 'expense:expense:part', '费用报销人']]) {
    payload.funds.events.push({ id: type, sourceType: type, sourceId: id });
    payload.funds.entries.push({ id: type, eventId: type, accountId: 'cash', occurredOn: '2026-11-23', amountMinor: -100, kind: 'expense' });
    expect(fundsLedgerView(payload, 'admin', { accountId: 'cash' }).entries.find(entry => entry.id === type)?.counterpartyName).toBe(name);
  }
});

it('uses the same authorized supplier and note metadata in the ledger view', () => {
  const payload = { ...fixture(), supplierEntities: [{ id: 'supplier', name: '退款供应商' }] };
  Object.assign(payload.inventory.refunds[0], { amount: 12, date: '2026-11-25', method: '现金', note: '退款说明' });
  const sources = fundsSourceIndex(payload, 'admin');
  const item = sources.get(key('supplierRefund', 'refund:refund'));
  expect(item).toMatchObject({ label: '供应商退款', counterpartyName: '退款供应商', note: '退款说明' });
  // 票 03：退款登记即入账，历史核实列表不再出现供应商退款。
  const result = fundsHistoryView(payload, 'admin');
  expect(result.pending.find((row: { sourceId: string }) => row.sourceId === 'refund:refund')).toBeUndefined();
});

it('projects exact authorized business identities without copying business payloads', () => {
  const payload = fixture();
  const before = structuredClone(payload);
  const sources = fundsSourceIndex(payload, 'admin');
  expect(sources.get(key('customerReceipt', 'payment:receipt'))).toMatchObject({ label: '客户回款', records: [{ id: 'receipt', documentId: 'fee', clientId: 'client' }] });
  expect(sources.get(key('costPayment', 'cost:combined')).records.map((record: { id: string }) => record.id)).toEqual(['a', 'b']);
  expect(sources.has(key('supplierPayment', 'purchase:purchase:paid'))).toBe(true);
  expect(sources.has(key('supplierRefund', 'refund:refund'))).toBe(true);
  expect(sources.has(key('customerRefund', 'refund:cancelled'))).toBe(false);
  expect(sources.has(key('payrollPayment', 'payroll:salary:part'))).toBe(true);
  expect(sources.has(key('dailyExpensePayment', 'expense:expense:part'))).toBe(true);
  expect(JSON.stringify([...sources.values()])).not.toContain('secret');
  expect(payload).toEqual(before);
});

it('account access alone does not reveal source identities; revocation hides them immediately', () => {
  const payload = fixture();
  const read = () => fundsLedgerView(payload, 'reader', { accountId: 'cash' }).entries[0];
  expect(read()).not.toHaveProperty('source');
  payload.permissionGroups[0].permissions.push('payment');
  expect(read().source).toMatchObject({ id: 'payment:receipt' });
  payload.permissionGroups[0].permissions = ['fundsView'];
  expect(read()).not.toHaveProperty('source');
  expect(fundsSourceIndex(payload, 'missing').size).toBe(0);
});

it('never guesses missing sources or exposes supplier costs without cost visibility', () => {
  const payload = fixture();
  payload.permissionGroups[0].permissions.push('supplierPurchaseView');
  expect(fundsSourceIndex(payload, 'reader').size).toBe(0);
  payload.permissionGroups[0].permissions.push('inventoryCost');
  expect(fundsSourceIndex(payload, 'reader').size).toBe(1);
  payload.funds.events[0].sourceId = 'payment:missing';
  expect(fundsLedgerView(payload, 'admin', { accountId: 'cash' }).entries[0]).not.toHaveProperty('source');
});

it('shows readable receipt and cost payment numbers without replacing internal identities', () => {
  const payload = {
    ...fixture(),
    clients: [{ id: 'client', company: '客户公司', name: '联系人' }],
    payments: [{ id: 'internal-payment', docId: 'sale-2026112410001-1', clientId: 'client', recordNumber: 'HK-20261125-00002', amount: 30, note: '回款备注' }],
    costs: [{ id: 'internal-cost', docId: '202609050001', supplier: '成本供应商', paymentRecords: [{ id: 'internal-cost-payment', recordNumber: 'FK-20261125-00001', note: '付款备注' }] }],
  };
  const sources = fundsSourceIndex(payload, 'admin');
  expect(sources.get(key('customerReceipt', 'payment:internal-payment')).records[0]).toMatchObject({
    id: 'internal-payment', documentId: 'sale-2026112410001-1', paymentId: 'internal-payment',
    sourceNumber: 'HK-20261125-00002', counterpartyName: '客户公司', note: '回款备注',
  });
  expect(sources.get(key('costPayment', 'cost:internal-cost-payment')).records[0]).toMatchObject({
    sourceNumber: 'FK202611250001', counterpartyName: '成本供应商', note: '付款备注',
  });
  expect(fundsSourceIndex(payload, 'reader').size).toBe(0);
});

it('does not show UUIDs as business numbers and uses the linked refund document when available', () => {
  const id = 'a6a51d14-c0d3-4a79-83ed-cde30fc8c247';
  const payload = {
    ...fixture(), supplierEntities: [{ id: 'supplier', name: '采购供应商' }],
    inventory: { documents: [{ id: '2026112500001', kind: 'supplierReturn', recordNumber: 'GT-20261125-00001' }],
      refunds: [{ id, supplierId: 'supplier', sourceId: '2026112500001', note: '退款备注' }, { id: 'old-refund', supplierId: 'supplier' }] },
  };
  const sources = fundsSourceIndex(payload, 'admin');
  expect(sources.get(key('supplierRefund', `refund:${id}`)).records[0]).toMatchObject({
    id, paymentId: id, sourceNumber: '2026112500001', counterpartyName: '采购供应商', note: '退款备注',
  });
  expect(sources.get(key('supplierRefund', 'refund:old-refund')).records[0].sourceNumber).toBe('');
});

it('resolves record-level payroll events written before payments were split', () => {
  const payload = fixture();
  Object.assign(payload.payroll.records[0], {
    employeeName: '工资员工', net: 3500,
    paymentRecords: [{ id: 'part', amount: 3500, date: '2026-11-23', method: '现金', accountId: 'cash', status: 'verified', recordNumber: 'FK-20261125-00001' }],
  });
  // 旧版事件只有记录级 sourceId，没有笔级后缀。
  payload.funds.events = [{ id: 'legacy-event', sourceType: 'payrollPayment', sourceId: 'payroll:salary' }];
  payload.funds.entries = [{ id: 'legacy-entry', eventId: 'legacy-event', accountId: 'cash', occurredOn: '2026-11-23', amountMinor: -3500, kind: 'expense' }];
  const entry = fundsLedgerView(payload, 'admin', { accountId: 'cash' }).entries.find(item => item.id === 'legacy-entry');
  expect(entry?.source?.records[0]).toMatchObject({ sourceNumber: 'FK202611250001', counterpartyName: '工资员工' });
});

it('does not guess a record-level payroll source when the record has several payments', () => {
  const payload = fixture();
  Object.assign(payload.payroll.records[0], {
    paymentRecords: [
      { id: 'part-a', amount: 2000, date: '2026-11-23', method: '现金', accountId: 'cash', status: 'verified', recordNumber: 'FK-20261125-00001' },
      { id: 'part-b', amount: 1500, date: '2026-11-24', method: '现金', accountId: 'cash', status: 'verified', recordNumber: 'FK-20261125-00002' },
    ],
  });
  const sources = fundsSourceIndex(payload, 'admin');
  expect(sources.has(key('payrollPayment', 'payroll:salary'))).toBe(false);
  expect(sources.get(key('payrollPayment', 'payroll:salary:part-a')).records[0].sourceNumber).toBe('FK202611250001');
});

it('resolves record-level daily expense events written before payments were split', () => {
  const payload = fixture();
  Object.assign(payload.dailyExpenses[0], { docId: '202608275000', reimburser: '费用报销人' });
  payload.funds.events = [{ id: 'legacy-expense', sourceType: 'dailyExpensePayment', sourceId: 'expense:expense' }];
  payload.funds.entries = [{ id: 'legacy-expense-entry', eventId: 'legacy-expense', accountId: 'cash', occurredOn: '2026-11-23', amountMinor: -5000, kind: 'expense' }];
  const entry = fundsLedgerView(payload, 'admin', { accountId: 'cash' }).entries.find(item => item.id === 'legacy-expense-entry');
  expect(entry?.source?.records[0]).toMatchObject({ sourceNumber: '202608275000', counterpartyName: '费用报销人' });
});
