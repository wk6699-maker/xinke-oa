import { describe, expect, it } from 'vitest';
import { payCustomerCostsWithFunds } from '../../server/cost-payment-funds.mjs';
import { fundsHistoryView, previewFundsHistory } from '../../server/funds-history.mjs';
import { rejectSubmittedPayment } from '../../server/funds-history.mjs';
import { payrollFundsCommand } from '../../server/payroll-funds-command.mjs';
import { payrollPaymentView } from '../../server/payroll-payments.mjs';
import { salaryFields } from '../../server/payroll.mjs';
import { deleteRejectedPayment, canDeleteRejected } from '../../server/rejected-payment-delete.mjs';

const proof = { id: 'proof', name: 'proof.png', url: '/uploads/proof', mime: 'image/png', size: 1 };
const allow = () => {};

function costFixture() {
  return {
    users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }],
    clients: [{ id: 'client' }],
    records: [{ id: 'fee', docId: 'doc', clientId: 'client', fee: 1000, paid: 0 }],
    costs: [{ id: 'cost', clientId: 'client', docId: 'doc', amount: 30, supplier: 'Supplier', paymentStatus: 'unpaid', note: 'Cost', reimburser: 'Admin', costType: 'Hardware', attachments: [proof] }],
    funds: { schemaVersion: 1, version: 1, accounts: [{ id: 'a', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 10000, grants: [] }], entries: [], events: [], audit: [], operations: {} },
  };
}

// 票 03：成本付款登记即入账，不再有待核实/已驳回状态，因此没有「驳回后删除」这条路径。
function postedCost() {
  return payCustomerCostsWithFunds(costFixture(), 'admin', { operationId: 'payment', costIds: ['cost'], amount: 30, paymentDate: '2026-11-02', attachments: [proof], funds: { version: 1, method: '现金', splits: [{ accountId: 'a', amountMinor: 3000 }] } }, allow).payload;
}

const deleteCost = (payload, extra = {}) => ({ type: 'funds.payment.delete', operationId: 'delete-cost', sourceType: 'costPayment', sourceId: 'cost:payment', reviewVersion: 2, version: payload.funds.version, ...extra });

describe('rejected payment deletion', () => {
  it('posts a cost payment directly and never offers a rejected-deletion path for it', () => {
    const posted = postedCost();
    expect(posted.funds.entries).toHaveLength(1);
    expect(posted.costs[0].paymentStatus).toBe('paid');
    expect(fundsHistoryView(posted, 'admin').pending).toEqual([]);
    expect(fundsHistoryView(posted, 'admin').verified).toEqual([]);
    expect(previewFundsHistory(posted, { includePosted: true }).pending.find(item => item.sourceId === 'cost:payment')?.issues).toEqual([]);
    expect(canDeleteRejected(posted, 'admin', 'costPayment', { status: 'pending' })).toBe(false);
    const restricted = { ...posted, users: [...posted.users, { id: 'clerk', name: 'Clerk', role: '财务', status: '正常', permissionGroupId: 'clerk-group' }], permissionGroups: [{ id: 'clerk-group', name: '财务组', permissions: ['costPaymentStatistics', 'costPaymentEdit'] }] };
    expect(canDeleteRejected(restricted, 'clerk', 'costPayment', { status: 'rejected' })).toBe(false);
    expect(() => deleteRejectedPayment(restricted, 'clerk', deleteCost(restricted))).toThrow('权限');
  });

  it('refuses to delete a posted cost payment through the rejected-deletion command', () => {
    const posted = postedCost();
    const before = structuredClone(posted);
    expect(() => deleteRejectedPayment(posted, 'admin', deleteCost(posted))).toThrow('付款核实状态已变化');
    expect(posted).toEqual(before);
    expect(fundsHistoryView(posted, 'admin').pending).toEqual([]);
  });

  it('refuses to delete a record that still carries an active posting even with a legacy rejected review', () => {
    const posted = postedCost();
    const legacy = structuredClone(posted);
    legacy.funds.costPaymentReviews = { payment: { status: 'rejected', version: 2, accountId: 'a', history: [] } };
    expect(() => deleteRejectedPayment(legacy, 'admin', deleteCost(legacy))).toThrow('已入账付款不能删除');
    expect(legacy.costs[0].paymentStatus).toBe('paid');
    expect(legacy.funds.entries).toHaveLength(1);
  });

  it('posts a payroll installment immediately and refuses the retired reject and delete path', () => {
    const data = { employeeId: 'admin', month: '2026-11', ...Object.fromEntries(salaryFields.map((key: string) => [key, 0])), base: 3500 };
    const state = {
      users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }], employees: ['Admin'],
      funds: { schemaVersion: 1, version: 1, accounts: [{ id: 'cash', name: 'cash', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 1000000, grants: [] }], events: [], entries: [], audit: [], operations: {} },
    };
    const saved = payrollFundsCommand(state, 'admin', { type: 'save', data });
    const recordId = saved.result.id;
    const proofId = 'upload-22222222-2222-2222-2222-222222222222.png';
    const registered = payrollFundsCommand(saved.payload, 'admin', { type: 'payroll.payment.register', operationId: 'wage-payment', data: { id: recordId, fingerprint: payrollPaymentView(saved.payload, 'admin', recordId).fingerprint, amount: 3500, date: '2026-11-26', method: '现金', accountId: 'cash', note: '', attachments: [{ id: proofId, name: 'proof.png', url: `/uploads/${proofId}` }] } });
    // 票 04：工资付款登记即入账——明细直接已入账，分录当场出现，记录状态变为已付款。
    expect(registered.payload.funds.entries).toHaveLength(1);
    const paymentId = registered.payload.payroll.records[0].paymentRecords[0].id;
    expect(registered.payload.payroll.records[0].paymentRecords).toMatchObject([{ status: 'verified', amount: 3500 }]);
    expect(registered.payload.payroll.records[0].status).toBe('paid');
    expect(fundsHistoryView(registered.payload, 'admin').pending.filter((row: any) => row.sourceType === 'payrollPayment')).toEqual([]);
    // 已入账的工资付款不再提供驳回路径：驳回被拒止，也就没有「驳回后删除」这条链。
    const item = previewFundsHistory(registered.payload, { includePosted: true }).pending.find((row: any) => row.sourceId === `payroll:${recordId}:${paymentId}`)!;
    expect(item).toBeDefined();
    expect(() => rejectSubmittedPayment(registered.payload, 'admin', { type: 'funds.payment.reject', operationId: 'reject-wages', version: registered.payload.funds.version, key: item.key, fingerprint: item.fingerprint, reviewVersion: 1, reason: '账户有误' })).toThrow('不再支持核实、驳回或撤销核实');
    // 用驳回删除命令硬删也会被「已入账付款不能删除」挡住，状态与分录不变。
    const before = structuredClone(registered.payload);
    expect(() => deleteRejectedPayment(registered.payload, 'admin', { type: 'funds.payment.delete', operationId: 'delete-wages', sourceType: 'payrollPayment', sourceId: `payroll:${recordId}:${paymentId}`, reviewVersion: 1, version: registered.payload.funds.version })).toThrow('已入账付款不能删除');
    expect(registered.payload).toEqual(before);
    expect(registered.payload.funds.entries).toHaveLength(1);
  });

  it('deletes the rejected daily expense payment only', () => {
    const payload = {
      users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }],
      dailyExpenses: [{ id: 'expense', docId: 'DAY-1', amount: 100, reimburser: '张三', paymentRecords: [{ id: 'pay', amount: 60, date: '2026-11-15', method: '现金', fundsSubmitted: true, status: 'rejected', version: 2 }, { id: 'other', amount: 10, date: '2026-11-16', method: '现金' }] }],
      funds: { schemaVersion: 1, version: 5, accounts: [], entries: [], events: [], audit: [], operations: {} },
    };
    const command = { type: 'funds.payment.delete', operationId: 'delete-expense', sourceType: 'dailyExpensePayment', sourceId: 'expense:expense:pay', reviewVersion: 2, version: 5 };
    expect(() => deleteRejectedPayment(payload, 'admin', { ...command, sourceId: 'expense:expense:other' })).toThrow('已变化');
    const deleted = deleteRejectedPayment(payload, 'admin', command);
    expect(deleted.payload.dailyExpenses[0].paymentRecords.map((record: any) => record.id)).toEqual(['other']);
    expect(deleted.payload.funds.version).toBe(6);
    expect(payload.dailyExpenses[0].paymentRecords).toHaveLength(2);
  });

  it('posts a borrowing record immediately and refuses the retired reject and delete path', () => {
    const payload = {
      users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }],
      funds: { schemaVersion: 1, version: 5, accounts: [], entries: [], events: [], audit: [], operations: {}, borrowers: [{ id: 'b1', name: '李伟', phone: '', cardNumber: '', status: '启用', version: 1 }], borrowingRecords: [{ id: 'r1', version: 1, type: '借出', borrowerId: 'b1', borrowerName: '李伟', amountMinor: 150000, accountId: 'a', occurredOn: '2026-11-23', note: '部分归还', status: 'verified' }] },
    };
    // 票 04：借款登记即入账，已入账的借款不再出现在核实清单，也没有驳回后删除这条路径。
    const view = fundsHistoryView(payload, 'admin').pending.find(item => item.sourceId === 'borrowing:r1');
    expect(view).toBeUndefined();
    expect(fundsHistoryView(payload, 'admin').verified.find(item => item.sourceId === 'borrowing:r1')).toBeUndefined();
    expect(() => deleteRejectedPayment(payload, 'admin', { type: 'funds.payment.delete', operationId: 'delete-borrowing', sourceType: 'borrowing', sourceId: 'borrowing:r1', reviewVersion: 1, version: 5 })).toThrow();
    expect(payload.funds.borrowingRecords).toHaveLength(1);
    expect(payload.funds.borrowingRecords[0].status).toBe('verified');
  });
});
