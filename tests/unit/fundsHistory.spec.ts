import { expect, it } from 'vitest';
import { fundsHistoryView, previewFundsHistory } from '../../server/funds-history.mjs';

it('omits incomplete historical evidence from verification until the original payments are corrected', () => {
  const payload = {
    users: [{ id: 'admin', role: '管理员', status: '正常' }],
    records: [{ id: 'legacy-receipt', paid: 500, method: '银行转账' }],
    dailyExpenses: [{ id: 'legacy-expense', amount: 100 }],
    inventory: { documents: [{ id: 'legacy-purchase', kind: 'purchase', status: 'confirmed', supplierPaidAmount: 50 }] },
    // 工资记录上的付款字段不再产生证据：付款只在 paymentRecords 明细上，明细证据不完整时才缺字段。
    payroll: { records: [
      { id: 'missing-date', status: 'unpaid', net: 20, paymentRecords: [{ id: 'p1', amount: 20, method: '现金' }] },
      { id: 'missing-method', status: 'unpaid', net: 30, paymentRecords: [{ id: 'p2', amount: 30, date: '2026-11-26' }] },
    ] },
  };
  const before = structuredClone(payload);
  expect(previewFundsHistory(payload).pending).toHaveLength(5);
  expect(fundsHistoryView(payload, 'admin').pending).toEqual([]);
  expect(payload).toEqual(before);
  payload.dailyExpenses[0].paymentRecords = [{ id: 'actual', amount: 100, date: '2026-11-26', method: '实际账户' }];
  payload.inventory.documents[0].supplierPayments = [{ id: 'actual', amount: 50, date: '2026-11-26', method: '实际账户' }];
  payload.payroll.records[0].paymentRecords[0].date = '2026-11-26';
  payload.payroll.records[1].paymentRecords[0].method = '实际账户';
  // 票 04：日常费用付款与工资付款登记即入账，不再进入资金核实列表；
  // 证据预览仍按旧口径把「字段补全后的历史明细」列出来，但 fundsHistoryView 不再给核实入口。
  expect(previewFundsHistory(payload).pending.filter(item => item.sourceType === 'dailyExpensePayment' || item.sourceType === 'payrollPayment')).toHaveLength(3);
  expect(fundsHistoryView(payload, 'admin').pending.filter(item => item.sourceType === 'dailyExpensePayment' || item.sourceType === 'payrollPayment')).toEqual([]);
  expect(fundsHistoryView(payload, 'admin').verified).toEqual([]);
});

it('keeps a verified historical payroll payment out of the verification lists after the direct-posting switch', () => {
  // 票 03：客户回款已登记即入账，不再出现在核实列表；票 04：工资明细同样登记即入账。
  const payload = {
    users: [{ id: 'admin', role: '管理员', status: '正常' }],
    payroll: { records: [{ id: 'legacy', status: 'paid', net: 500, paymentRecords: [{ id: 'p', amount: 500, method: '银行转账', status: 'verified' }] }] },
    funds: { schemaVersion: 1, version: 1, accounts: [], entries: [], audit: [], operations: {}, events: [] },
  };
  const before = structuredClone(payload);
  const view = fundsHistoryView(payload, 'admin');
  expect(view.pending).toEqual([]);
  expect(view.verified).toEqual([]);
  // 证据预览仍能按旧口径列出这条已核实的工资明细，说明过滤只发生在核实清单视图层。
  expect(previewFundsHistory(payload, { includePosted: true }).pending).toContainEqual(expect.objectContaining({ sourceId: 'payroll:legacy:p' }));
  expect(payload).toEqual(before);
});

it('uses the cost payment business number instead of its internal identity', () => {
  for (const recordNumber of ['FK202611250002', 'FK-20261125-00002']) {
    const payload = { costs: [{ id: 'cost', paymentRecords: [{ id: 'a063f3aa-82f7-4868-899f-ef633b41d83f', recordNumber, amount: 500, totalAmount: 500, paymentDate: '2026-11-25', method: '银行转账' }] }] };
    const before = structuredClone(payload);
    expect(previewFundsHistory(payload).pending[0]).toMatchObject({
      sourceId: 'cost:a063f3aa-82f7-4868-899f-ef633b41d83f', documentNumber: 'FK202611250002', amountMinor: 50000, issues: [],
    });
    expect(payload).toEqual(before);
  }
});

it('shows receipt business numbers and sorts actual dates descending with unknown dates last', () => {
  const payload = {
    payments: [
      { id: 'new-internal', docId: '2026112400001', recordNumber: '2026112400002', amount: 10, paymentDate: '2026-09-01', method: '现金' },
      { id: 'old-internal', docId: '2026111900001', amount: 20, paymentDate: '2026-11-19', method: '现金' },
    ],
    records: [{ id: 'unknown', paid: 5, method: '现金' }],
  };
  const preview = previewFundsHistory(payload);
  expect(preview.pending.map(item => item.sourceId)).toEqual(['payment:old-internal', 'payment:new-internal', 'base:unknown']);
  expect(preview.pending[1]).toMatchObject({ documentNumber: '2026112400001', recordNumber: '2026112400002' });
});

it('previews evidence without guessing dates, accounts or changing payload', () => {
  const payload = {
    records: [{ id: 'fee', paid: 12, paymentDate: '2026-11-01', method: '现金' }],
    payments: [{ id: 'receipt', amount: 20, paymentDate: '2026-11-02', method: '银行转账' }, { id: 'offset', amount: 5, paymentDate: '2026-11-02', method: '来往顶账' }],
    dailyExpenses: [{ id: 'expense', amount: 100, recordDate: '2026-11-01' }],
    payroll: { records: [{ id: 'salary', status: 'unpaid', net: 200, paymentRecords: [{ id: 'part', amount: 200, date: '2026-11-02', method: '现金' }] }, { id: 'draft', status: 'draft', net: 200 }] },
  };
  const before = structuredClone(payload);
  const preview = previewFundsHistory(payload);
  expect(payload).toEqual(before);
  expect(preview).toEqual(previewFundsHistory(JSON.parse(JSON.stringify(payload))));
  expect(preview.affectsBalances).toBe(false);
  expect(preview.pending).toHaveLength(5);
  expect(preview.pending.every(item => item.accountId === null && item.status === 'pending')).toBe(true);
  expect(preview.pending.find(item => item.sourceId === 'base:fee').occurredOn).toBeNull();
  expect(preview.pending.find(item => item.sourceId === 'expense:expense').amountMinor).toBeNull();
  expect(preview.pending.find(item => item.sourceId === 'payment:receipt').amountMinor).toBe(2000);
  expect(preview.excluded).toHaveLength(0);
});

it('groups merged cost payments by identity without summing repeated totals', () => {
  const payment = { id: 'merged', totalAmount: 30, paymentDate: '2026-11-02', supplier: 'supplier' };
  const payload = { costs: [
    { id: 'a', paymentRecords: [{ ...payment, amount: 10 }] },
    { id: 'b', paymentRecords: [{ ...payment, amount: 20 }] },
  ] };
  const pending = previewFundsHistory(payload).pending;
  expect(pending).toHaveLength(1);
  expect(pending[0].amountMinor).toBe(3000);
  expect(pending[0].issues).toEqual(['methodEvidenceMissing']);
  payload.costs[1].paymentRecords[0].amount = 25;
  expect(previewFundsHistory(payload).pending[0].issues).toContain('costAllocationsInconsistent');
  expect(previewFundsHistory(payload).pending[0].fingerprint).not.toBe(pending[0].fingerprint);
});

it('counts a customer refund once and flags mismatched or orphan mirrors', () => {
  const refund = { id: 'r', clientId: 'client', docId: 'doc', amount: 8, date: '2026-11-02', method: '现金' };
  const payment = { id: 'r', sourceId: 'r', inventoryRefund: true, clientId: 'client', docId: 'doc', amount: -8 };
  const payload = { payments: [payment], inventory: { refunds: [refund], documents: [{ id: 'return-id', kind: 'customerReturn', recordNumber: 'TK-20261102-00001' }] } };
  refund.sourceId = 'return-id';
  expect(previewFundsHistory(payload).pending).toHaveLength(1);
  expect(previewFundsHistory(payload).pending[0]).toMatchObject({ sourceId: 'refund:r', documentNumber: 'TK-20261102-00001', issues: [] });
  const fingerprint = previewFundsHistory(payload).pending[0].fingerprint;
  payment.amount = -9;
  expect(previewFundsHistory(payload).pending[0].issues).toContain('refundMirrorInconsistent');
  expect(previewFundsHistory(payload).pending[0].fingerprint).not.toBe(fingerprint);
  expect(previewFundsHistory({ payments: [payment] }).pending[0].issues).toContain('refundSourceMissing');
  expect(previewFundsHistory({ inventory: { refunds: [{ ...refund, status: 'cancelled' }] } }).pending).toEqual([]);
});

it('shows customer and supplier refund business document numbers without changing internal identity', () => {
  const payload = {
    inventory: {
      refunds: [
        { id: 'customer-refund', sourceId: 'customer-return', clientId: 'client', docId: 'fee', amount: 8, date: '2026-11-02', method: '现金' },
        { id: 'supplier-refund', sourceId: 'supplier-return', supplierId: 'supplier', amount: 12, date: '2026-11-03', method: '银行转账', recordNumber: '退款记录-2' },
        { id: 'missing-source', sourceId: 'missing-return', supplierId: 'supplier', amount: 5, date: '2026-11-01', method: '现金', recordNumber: '退款记录-3' },
      ],
      documents: [
        { id: 'customer-return', kind: 'customerReturn', recordNumber: 'TK-20261102-00001' },
        { id: 'supplier-return', kind: 'supplierReturn', recordNumber: 'TK-20261103-00002' },
      ],
    },
    payments: [{ id: 'customer-refund', sourceId: 'customer-refund', inventoryRefund: true, clientId: 'client', docId: 'fee', amount: -8 }],
  };
  const pending = previewFundsHistory(payload).pending;
  expect(pending.find(item => item.sourceId === 'refund:customer-refund')).toMatchObject({ documentNumber: 'TK-20261102-00001' });
  expect(pending.find(item => item.sourceId === 'refund:supplier-refund')).toMatchObject({ documentNumber: 'TK-20261103-00002', recordNumber: '退款记录-2' });
  expect(pending.find(item => item.sourceId === 'refund:missing-source')).toMatchObject({ documentNumber: '退款记录-3' });
});

it('resolves historical refund source documents through exact refundId ledger links', () => {
  const payload = {
    inventory: {
      refunds: [
        { id: 'customer-refund', sourceId: 'stale-source', clientId: 'client', docId: 'fee', amount: 8, date: '2026-11-02', method: '现金' },
        { id: 'supplier-refund', supplierId: 'supplier', amount: 12, date: '2026-11-03', method: '银行转账' },
      ],
      documents: [
        { id: 'customer-return', kind: 'customerReturn', recordNumber: 'TK-20261102-00001' },
        { id: 'supplier-return', kind: 'supplierReturn', recordNumber: 'TK-20261103-00002' },
      ],
      profitLoss: [
        { id: 'pl-customer', refundId: 'customer-refund', documentId: 'customer-return', kind: 'customerReturn' },
        { id: 'pl-supplier', refundId: 'supplier-refund', documentId: 'supplier-return', kind: 'supplierReturn' },
      ],
    },
    payments: [{ id: 'customer-refund', sourceId: 'customer-refund', inventoryRefund: true, clientId: 'client', docId: 'fee', amount: -8 }],
  };
  const pending = previewFundsHistory(payload).pending;
  expect(pending.find(item => item.sourceId === 'refund:customer-refund')).toMatchObject({ documentNumber: 'TK-20261102-00001', issues: ['refundDocumentLinkInconsistent'] });
  expect(pending.find(item => item.sourceId === 'refund:supplier-refund')).toMatchObject({ documentNumber: 'TK-20261103-00002', issues: [] });
});

it('does not expose an internal refund UUID as a business source number when the return document is missing', () => {
  const pending = previewFundsHistory({ inventory: { refunds: [{ id: 'refund-uuid-12345678', sourceId: 'missing-return', amount: 12, date: '2026-11-03', method: '现金' }] } }).pending;
  expect(pending[0].documentNumber).toBeUndefined();
  expect(pending[0].issues).toContain('refundDocumentNumberMissing');
});

it('leaves cumulative supplier totals unconfirmed and excludes already posted evidence', () => {
  const payload = { inventory: { documents: [{ id: 'purchase', kind: 'purchase', status: 'confirmed', supplierPaidAmount: 50, supplierPayments: [{ id: 'p', amount: 20, date: '2026-11-02', method: '现金' }] }] } };
  const preview = previewFundsHistory(payload);
  expect(preview.pending).toHaveLength(2);
  expect(preview.pending.find(item => item.sourceId === 'summary:purchase').amountMinor).toBeNull();
  const funds = { schemaVersion: 1, version: 1, accounts: [], entries: [], audit: [], operations: {}, events: [{ sourceType: 'supplierPayment', sourceId: 'purchase:purchase:p' }] };
  expect(previewFundsHistory({ ...payload, funds }).pending).toHaveLength(1);
});

it('flags duplicate identities and malformed money instead of coercing financial facts', () => {
  const payment = { id: 'duplicate', amount: 12, paymentDate: '2026-11-02', method: '现金' };
  const duplicate = previewFundsHistory({ payments: [payment, payment] }).pending;
  expect(duplicate).toHaveLength(1);
  expect(duplicate[0].amountMinor).toBeNull();
  expect(duplicate[0].issues).toContain('duplicateSourceIdentity');
  expect(previewFundsHistory({ payments: [{ ...payment, amount: '12' }] }).pending[0].issues).toContain('amountEvidenceMissing');
  expect(previewFundsHistory({ payments: [{ ...payment, method: ' 来往顶账 ' }] }).excluded).toHaveLength(0);
});

it('carries payroll and daily expense payment numbers into the verification list', () => {
  const payload = {
    payroll: { records: [{ id: 'salary', recordNumber: 'GZ-20261120-00001', status: 'pending', net: 100, paymentRecords: [
      { id: 'paid', recordNumber: 'FK-20261120-00002', amount: 60, date: '2026-11-20', method: '银行转账' },
      { id: 'unpaid', amount: 40, date: '2026-11-21', method: '银行转账' },
    ] }] },
    dailyExpenses: [
      { id: 'de', docId: '202609225000', recordNumber: 'RC-20260922-00001', recordDate: '2026-09-22', amount: 100, paymentRecords: [
        { id: 'expense-payment', recordNumber: 'FK-20260923-00001', amount: 100, date: '2026-09-23', method: '银行转账' },
      ] },
      { id: 'legacy-de', docId: '202608295000', recordDate: '2026-08-29', amount: 200, paymentRecords: [
        { id: 'legacy-payment', amount: 200, date: '2026-08-30', method: '银行转账' },
      ] },
    ],
  };
  const pending = previewFundsHistory(payload).pending;
  const bySource = (sourceId: string) => pending.find(item => item.sourceId === sourceId);
  // 明细有自己的付款单号时用它，没有就回退到记录单号，都没有才留空。
  expect(bySource('payroll:salary:paid')).toMatchObject({ documentNumber: 'FK-20261120-00002' });
  expect(bySource('payroll:salary:unpaid')).toMatchObject({ documentNumber: 'GZ-20261120-00001' });
  expect(bySource('expense:de:expense-payment')).toMatchObject({ documentNumber: 'FK-20260923-00001' });
  expect(bySource('expense:legacy-de:legacy-payment')).toMatchObject({ documentNumber: '202608295000' });
});
