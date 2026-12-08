import { describe, expect, it } from 'vitest';
import { fundsHistoryView, protectReconciledFundsHistory, reconcileFundsHistory, rejectSubmittedPayment, revokeFundsReconciliation } from '../../server/funds-history.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';
import { payrollFundsCommand } from '../../server/payroll-funds-command.mjs';
import { payrollPaymentView } from '../../server/payroll-payments.mjs';
import { deleteRejectedPayment } from '../../server/rejected-payment-delete.mjs';

const proof = [{ id: 'upload-abc123.png', name: 'proof.png', url: '/uploads/upload-abc123.png' }];

const fixture = () => ({
  users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }],
  payroll: { records: [{ id: 'salary', status: 'draft', version: 1, net: 100, employeeId: 'admin', employeeName: 'Admin', month: '2026-11', paymentRecords: [] }] },
  funds: {
    schemaVersion: 1, version: 1,
    accounts: [{ id: 'cash', name: 'cash', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 100000, grants: [] }],
    entries: [], events: [], audit: [], operations: {},
  },
});

const register = (payload: any, extra: Record<string, unknown> = {}) => ({
  type: 'payroll.payment.register',
  operationId: `op-${Math.random().toString(36).slice(2)}`,
  data: { id: 'salary', fingerprint: payrollPaymentView(payload, 'admin', 'salary').fingerprint, amount: 40, date: '2026-11-15', method: '现金', accountId: 'cash', note: '', attachments: proof, ...extra },
});

const verify = (payload: any, item: any, operationId: string) => reconcileFundsHistory(payload, 'admin', {
  type: 'funds.reconcile', operationId, version: payload.funds.version, sourceVersion: 1,
  key: item.key, fingerprint: item.fingerprint, reason: '核对无误',
  verificationAttachments: proof, splits: [{ accountId: 'cash', amountMinor: item.amountMinor }],
});

const revoke = (payload: any, item: any, operationId: string, reason = '核错了') => revokeFundsReconciliation(payload, 'admin', {
  type: 'funds.reconcile.revoke', operationId, version: payload.funds.version,
  eventId: item.eventId, eventVersion: item.eventVersion, reason,
});

const reject = (payload: any, item: any, operationId: string, reason = '账户有误') => rejectSubmittedPayment(payload, 'admin', {
  type: 'funds.payment.reject', operationId, version: payload.funds.version,
  key: item.key, fingerprint: item.fingerprint, reviewVersion: item.receiptReview.version, reason,
});

const deleteCommand = (item: any, payload: any, operationId: string) => ({
  type: 'funds.payment.delete', operationId, sourceType: 'payrollPayment', sourceId: item.sourceId,
  reviewVersion: item.receiptReview.version, version: payload.funds.version,
});

const salaryPending = (payload: any) => fundsHistoryView(payload, 'admin').pending.filter((row: any) => row.sourceType === 'payrollPayment');
const salaryVerified = (payload: any) => fundsHistoryView(payload, 'admin').verified.filter((row: any) => row.sourceType === 'payrollPayment');

describe('revoking a payroll reconciliation', () => {
  it('puts the revoked installment back to pending and leaves its sibling untouched', () => {
    let state = fixture();
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 60 })).payload;
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 40, date: '2026-11-16' })).payload;
    const [first, second] = salaryPending(state);
    const verifiedFirstState = verify(state, first, 'verify-first').payload;
    const verifiedState = verify(verifiedFirstState, second, 'verify-second').payload;
    expect(salaryVerified(verifiedState).map((row: any) => row.key).sort()).toEqual([first.key, second.key].sort());
    const record = verifiedState.payroll.records[0];
    expect(record.status).toBe('paid');
    const verifiedFirst = salaryVerified(verifiedState).find((row: any) => row.key === first.key)!;
    const before = structuredClone(verifiedState);

    const result = revoke(verifiedState, verifiedFirst, 'revoke-first');
    expect(result.replay).toBe(false);
    // 撤销是纯函数：原状态不被就地改动。
    expect(verifiedState).toEqual(before);
    const revokedRecord = result.payload.payroll.records[0];
    // 明细数组按登记顺序排列，与待核实列表的排序无关，所以按 id 定位而不是按下标。
    const paymentOf = (sourceId: string) => revokedRecord.paymentRecords.find((row: any) => row.id === sourceId.split(':')[2]);
    const revokedFirst = paymentOf(first.sourceId)!;
    const sibling = paymentOf(second.sourceId)!;
    // 只有被撤销的那一笔回到待核实，经办人与核实时间清空，版本自增。
    expect(revokedFirst).toMatchObject({ id: first.sourceId.split(':')[2], status: 'pending', version: 3 });
    expect(revokedFirst.verifiedBy).toBeUndefined();
    expect(revokedFirst.verifiedAt).toBeUndefined();
    // 同一记录下另一笔原样保留，仍是已核实。
    expect(sibling).toMatchObject({ status: 'verified', verifiedBy: 'admin' });
    expect(sibling.version).toBe(2);
    // 记录级按笔级重算：还剩一笔已核实，停在未付清。
    expect(revokedRecord.status).toBe('unpaid');
    // 这一笔重新回到待核实列表，另一笔留在已核实列表。
    expect(salaryPending(result.payload).map((row: any) => row.key)).toEqual([first.key]);
    expect(salaryPending(result.payload)[0].receiptReview).toMatchObject({ status: 'pending' });
    expect(salaryVerified(result.payload).map((row: any) => row.key)).toEqual([second.key]);
  });

  it('returns the record to draft once the last verified installment is revoked', () => {
    let state = fixture();
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 100 })).payload;
    const [only] = salaryPending(state);
    const verifiedState = verify(state, only, 'verify-only').payload;
    expect(verifiedState.payroll.records[0].status).toBe('paid');
    const verifiedOnly = salaryVerified(verifiedState)[0];
    const revoked = revoke(verifiedState, verifiedOnly, 'revoke-only').payload;
    expect(revoked.payroll.records[0].status).toBe('unpaid');
    // 撤销不会删掉明细：这一笔还在，只是回到待核实，所以记录不是草稿而是未付清。
    expect(revoked.payroll.records[0].paymentRecords).toHaveLength(1);
    // 把这一笔删掉（模拟资金核实页删除已驳回付款的同一落点）之后记录才回到草稿。
    const withoutPayments = { ...revoked, payroll: { ...revoked.payroll, records: [{ ...revoked.payroll.records[0], paymentRecords: [] }] } };
    expect(fundsHistoryView(withoutPayments, 'admin').pending).toEqual([]);
  });

  it('writes a reversal event and its negative entries while keeping the original posting', () => {
    let state = fixture();
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 100 })).payload;
    const [only] = salaryPending(state);
    const verifiedState = verify(state, only, 'verify-one').payload;
    const original = verifiedState.funds.events.find((event: any) => event.sourceType === 'payrollPayment');
    expect(fundsBalanceMinor(verifiedState, 'cash')).toBe(100000 - 10000);
    const verifiedOnly = salaryVerified(verifiedState)[0];

    const revoked = revoke(verifiedState, verifiedOnly, 'revoke-one').payload;
    // 原核实事件保留，不被删除。
    expect(revoked.funds.events.find((event: any) => event.id === original.id)).toBeTruthy();
    const reversal = revoked.funds.events.at(-1);
    expect(reversal).toMatchObject({ type: 'fundsReconciliationReversal', reversesEventId: original.id, sourceType: 'payrollPayment', sourceId: original.sourceId, reason: '核错了' });
    // 反向分录：一条负数，指向原分录，金额与原来相反。
    const originalEntries = revoked.funds.entries.filter((entry: any) => entry.eventId === original.id);
    const reversalEntries = revoked.funds.entries.filter((entry: any) => entry.eventId === reversal.id);
    expect(originalEntries).toHaveLength(1);
    expect(reversalEntries).toHaveLength(1);
    expect(reversalEntries[0]).toMatchObject({ reversesEntryId: originalEntries[0].id, amountMinor: -originalEntries[0].amountMinor, kind: 'reversal' });
    // 账户余额回到核实前。
    expect(fundsBalanceMinor(revoked, 'cash')).toBe(100000);
    // 撤销之后这笔业务不再算已入账，保护逻辑不会把它当成被篡改的证据。
    expect(() => protectReconciledFundsHistory(revoked, structuredClone(revoked))).not.toThrow();
    // 撤销之后可以重新核实同一笔（回到待核实，证据指纹未变）。
    const again = salaryPending(revoked)[0];
    expect(again.fingerprint).toBe(only.fingerprint);
    const reverified = verify(revoked, again, 'verify-again').payload;
    expect(reverified.payroll.records[0].status).toBe('paid');
    expect(fundsBalanceMinor(reverified, 'cash')).toBe(100000 - 10000);
  });

  it('is idempotent on the operation id and refuses stale versions', () => {
    let state = fixture();
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 100 })).payload;
    const [only] = salaryPending(state);
    const verifiedState = verify(state, only, 'verify-for-idempotency').payload;
    const verifiedOnly = salaryVerified(verifiedState)[0];
    expect(() => revoke(verifiedState, verifiedOnly, 'revoke-stale', '核错了')).not.toThrow();
    expect(() => revokeFundsReconciliation(verifiedState, 'admin', {
      type: 'funds.reconcile.revoke', operationId: 'revoke-bad-version', version: verifiedState.funds.version + 9,
      eventId: verifiedOnly.eventId, eventVersion: verifiedOnly.eventVersion, reason: '核错了',
    })).toThrow('已变化');
    const command = { type: 'funds.reconcile.revoke', operationId: 'revoke-once', version: verifiedState.funds.version, eventId: verifiedOnly.eventId, eventVersion: verifiedOnly.eventVersion, reason: '核错了' };
    const first = revokeFundsReconciliation(verifiedState, 'admin', command);
    const replay = revokeFundsReconciliation(first.payload, 'admin', command);
    expect(replay.replay).toBe(true);
    expect(replay.payload).toEqual(first.payload);
    // 同一操作 ID 换了请求内容要被挡住。
    expect(() => revokeFundsReconciliation(first.payload, 'admin', { ...command, reason: '换个理由' })).toThrow('同一操作编号');
  });

  it('deletes only the rejected installment and recomputes the record from the survivors', () => {
    let state = fixture();
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 60 })).payload;
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 40, date: '2026-11-16' })).payload;
    const [first, second] = salaryPending(state);
    const rejected = reject(state, first, 'reject-first').payload;
    const rejectedRow = salaryPending(rejected).find((row: any) => row.key === first.key)!;
    expect(rejectedRow.receiptReview).toMatchObject({ status: 'rejected', rejectionReason: '账户有误' });

    const deleted = deleteRejectedPayment(rejected, 'admin', deleteCommand(rejectedRow, rejected, 'delete-first')).payload;
    const record = deleted.payroll.records[0];
    // 只删那一笔：同一记录下另一笔原样保留，仍是待核实。
    expect(record.paymentRecords.map((payment: any) => payment.id)).toEqual([second.sourceId.split(':')[2]]);
    expect(record.status).toBe('unpaid');
    expect(salaryPending(deleted).map((row: any) => row.key)).toEqual([second.key]);
    // 被驳回的那一笔从待核实列表里消失，另一笔不受影响。
    expect(salaryPending(deleted).some((row: any) => row.key === first.key)).toBe(false);
  });

  it('returns the record to draft once the last installment is deleted', () => {
    let state = fixture();
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 100 })).payload;
    const [only] = salaryPending(state);
    const rejected = reject(state, only, 'reject-only-payment').payload;
    const rejectedRow = salaryPending(rejected)[0];
    const deleted = deleteRejectedPayment(rejected, 'admin', deleteCommand(rejectedRow, rejected, 'delete-only')).payload;
    // 删到一条明细都不剩，记录回到草稿而不是被删掉。
    expect(deleted.payroll.records).toHaveLength(1);
    expect(deleted.payroll.records[0]).toMatchObject({ id: 'salary', status: 'draft', paymentRecords: [] });
    expect(fundsHistoryView(deleted, 'admin').pending).toEqual([]);
  });

  it('refuses to verify an installment that was rejected', () => {
    let state = fixture();
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 100 })).payload;
    const [only] = salaryPending(state);
    const rejected = rejectSubmittedPayment(state, 'admin', {
      type: 'funds.payment.reject', operationId: 'reject-one', version: state.funds.version,
      key: only.key, fingerprint: only.fingerprint, reviewVersion: only.receiptReview.version, reason: '账户有误',
    }).payload;
    const pendingAgain = salaryPending(rejected)[0];
    expect(() => verify(rejected, pendingAgain, 'verify-rejected')).toThrow('付款已驳回，请更正并重新提交后核实');
  });
});
