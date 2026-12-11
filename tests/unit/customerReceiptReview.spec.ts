import { describe, expect, it } from 'vitest';
import { submitCustomerReceiptForReview, rejectCustomerReceipt, deleteRejectedCustomerReceipt, receiptReviewView, protectReceiptReviews } from '../../server/customer-receipt-review.mjs';
import { fundsHistoryView, previewFundsHistory, reconcileFundsHistory } from '../../server/funds-history.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';
import { publicPayload } from '../../server/access.mjs';

const attachment = { id: 'proof', name: 'proof.png', url: '/uploads/proof', mime: 'image/png', size: 1 };
const fixture = () => ({
  users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }],
  clients: [{ id: 'client' }], records: [{ id: 'fee', clientId: 'client', docId: 'doc', fee: 100, paid: 0, method: '', paymentDate: '' }], payments: [],
  funds: { schemaVersion: 1, version: 1, accounts: [{ id: 'a', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 0, grants: [] }], entries: [], events: [], audit: [], operations: {} },
});
const command = () => ({ operationId: 'receipt', payment: { id: 'receipt', clientId: 'client', docId: 'doc', amount: 60, paymentDate: '2026-11-02', method: '现金', note: 'receipt', attachments: [attachment] }, funds: { version: 1, splits: [{ accountId: 'a', amountMinor: 6000 }] } });
const allow = () => {};
const submit = (payload = fixture(), cmd = command()) => submitCustomerReceiptForReview(payload, 'admin', cmd, allow).payload;
function rejectCommand(payload) { return { type: 'funds.receipt.reject', operationId: 'reject', paymentId: 'receipt', reviewVersion: payload.funds.receiptReviews.receipt.version, version: payload.funds.version, reason: '账户凭证不符' }; }
function approveCommand(payload) {
  const item = previewFundsHistory(payload).pending.find(value => value.sourceId === 'payment:receipt');
  return { type: 'funds.reconcile', operationId: 'approve', version: payload.funds.version, sourceVersion: 1, key: item.key, fingerprint: item.fingerprint, reason: '凭证已核对', reviewVersion: payload.funds.receiptReviews.receipt.version, verificationAttachments: [attachment], splits: [{ accountId: 'a', amountMinor: 6000 }] };
}

describe('customer receipt verification lifecycle', () => {
  it('accepts receipts without attachments and still requires proof for verification', () => {
    const cmd = command();
    cmd.payment.attachments = [];
    const saved = submit(fixture(), cmd);
    expect(saved.payments[0].attachments).toEqual([]);
    expect(receiptReviewView(saved, 'receipt')?.status).toBe('pending');
    expect(saved.funds.entries).toEqual([]);
    expect(() => reconcileFundsHistory(saved, 'admin', { ...approveCommand(saved), verificationAttachments: [] })).toThrow('核实凭证');
  });
  it('deletes only rejected unposted receipts, retains audit, and retries safely', () => {
    const saved = submit();
    const rejected = rejectCustomerReceipt(saved, 'admin', rejectCommand(saved)).payload;
    const cmd = { type: 'funds.receipt.delete', operationId: 'delete', paymentId: 'receipt', reviewVersion: 2, version: rejected.funds.version };
    expect(() => deleteRejectedCustomerReceipt(saved, 'admin', { ...cmd, version: saved.funds.version, reviewVersion: 1 })).toThrow();
    expect(() => deleteRejectedCustomerReceipt(rejected, 'missing', cmd)).toThrow('权限');
    expect(() => deleteRejectedCustomerReceipt(rejected, 'admin', { ...cmd, reviewVersion: 1 })).toThrow('已变化');
    const deleted = deleteRejectedCustomerReceipt(rejected, 'admin', cmd).payload;
    expect(deleted.payments).toEqual([]);
    expect(deleted.records).toEqual(rejected.records);
    expect(deleted.funds.entries).toEqual([]);
    expect(fundsHistoryView(deleted, 'admin').pending).toEqual([]);
    expect(deleted.funds.receiptReviews.receipt.history.at(-1).action).toBe('deleted');
    expect(deleteRejectedCustomerReceipt(deleted, 'admin', cmd).replay).toBe(true);
    expect(() => submit(deleted)).toThrow('已删除');
    expect(() => protectReceiptReviews(deleted, { ...deleted, payments: rejected.payments })).toThrow('已删除');
    expect(fundsHistoryView(rejected, 'admin').pending[0].canDeleteRejected).toBe(true);
    expect(() => protectReceiptReviews(rejected, { ...rejected, payments: [] })).not.toThrow();
    expect(() => protectReceiptReviews(rejected, { ...rejected, payments: [{ ...rejected.payments[0], amount: 1 }] })).toThrow();
    const posted = structuredClone(rejected);
    posted.funds.events.push({ sourceType: 'customerReceipt', sourceId: 'payment:receipt' });
    expect(() => deleteRejectedCustomerReceipt(posted, 'admin', cmd)).toThrow('已入账');
    expect(() => protectReceiptReviews(posted, { ...posted, payments: [] })).toThrow();
  });
  it('saves the receipt but does not post any account money before verification', () => {
    const initial = fixture();
    const before = structuredClone(initial);
    const saved = submit(initial);
    expect(initial).toEqual(before);
    expect(saved.payments[0].amount).toBe(60);
    expect(saved.funds.events).toEqual([]);
    expect(saved.funds.entries).toEqual([]);
    expect(fundsBalanceMinor(saved, 'a')).toBe(0);
    expect(fundsHistoryView(saved, 'admin').pending[0].receiptReview).toMatchObject({ status: 'pending', accountId: 'a' });
    expect(submitCustomerReceiptForReview(saved, 'admin', command(), allow).replay).toBe(true);
  });

  it('retains the customer receipt and debt on rejection, then allows correction and resubmission', () => {
    const saved = submit();
    const rejection = rejectCommand(saved);
    const rejected = rejectCustomerReceipt(saved, 'admin', rejection).payload;
    expect(rejected.payments).toEqual(saved.payments);
    expect(rejected.records).toEqual(saved.records);
    expect(fundsBalanceMinor(rejected, 'a')).toBe(0);
    expect(receiptReviewView(rejected, 'receipt')).toMatchObject({ status: 'rejected', rejectionReason: '账户凭证不符' });
    expect(rejectCustomerReceipt(rejected, 'admin', rejection).replay).toBe(true);
    expect(() => reconcileFundsHistory(rejected, 'admin', approveCommand(rejected))).toThrow('已驳回');
    const corrected = submit(rejected, { ...command(), operationId: 'resubmit', reviewVersion: 2, payment: { ...command().payment, note: '更正凭证' }, funds: { ...command().funds, version: rejected.funds.version } });
    expect(corrected.payments).toHaveLength(1);
    expect(corrected.payments[0].note).toBe('更正凭证');
    expect(receiptReviewView(corrected, 'receipt')).toMatchObject({ status: 'pending', version: 3, rejectionReason: '' });
    expect(corrected.funds.receiptReviews.receipt.history[1].reason).toBe('账户凭证不符');
  });

  it('requires proof and posts once; posted receipts cannot be rejected or resubmitted', () => {
    const saved = submit();
    const approval = approveCommand(saved);
    expect(() => reconcileFundsHistory(saved, 'admin', { ...approval, verificationAttachments: [] })).toThrow('核实凭证');
    const verified = reconcileFundsHistory(saved, 'admin', approval).payload;
    expect(fundsBalanceMinor(verified, 'a')).toBe(6000);
    expect(verified.funds.events).toHaveLength(1);
    expect(receiptReviewView(verified, 'receipt')?.status).toBe('verified');
    expect(fundsHistoryView(verified, 'admin').pending).toEqual([]);
    expect(reconcileFundsHistory(verified, 'admin', approval).replay).toBe(true);
    expect(() => rejectCustomerReceipt(verified, 'admin', rejectCommand(verified))).toThrow();
    expect(() => submit(verified, { ...command(), operationId: 'new', reviewVersion: 2 })).toThrow('已入账');
  });

  it('hides legacy receipts until an account has explicitly been selected and saved', () => {
    const initial = fixture();
    initial.payments = [command().payment];
    expect(fundsHistoryView(initial, 'admin').pending).toEqual([]);
    const raw = previewFundsHistory(initial).pending[0];
    expect(() => reconcileFundsHistory(initial, 'admin', { ...raw, type: 'funds.reconcile', key: raw.key, fingerprint: raw.fingerprint, reason: 'test' })).toThrow('选择账户并保存');
    const saved = submit(initial, { ...command(), operationId: 'migrate', reviewVersion: 0 });
    expect(saved.payments).toHaveLength(1);
    expect(fundsHistoryView(saved, 'admin').pending).toHaveLength(1);
    expect(fundsBalanceMinor(saved, 'a')).toBe(0);
  });

  it('rejects blank reasons, stale versions, excess amounts and generic-state tampering', () => {
    const saved = submit();
    expect(() => rejectCustomerReceipt(saved, 'admin', { ...rejectCommand(saved), reason: ' ' })).toThrow('驳回原因');
    expect(() => rejectCustomerReceipt(saved, 'admin', { ...rejectCommand(saved), reviewVersion: 0 })).toThrow('已变化');
    expect(() => submit(fixture(), { ...command(), payment: { ...command().payment, amount: 101 }, funds: { version: 1, splits: [{ accountId: 'a', amountMinor: 10100 }] } })).toThrow();
    expect(() => submitCustomerReceiptForReview(fixture(), 'admin', command(), () => { throw new Error('FORBIDDEN'); })).toThrow('FORBIDDEN');
    expect(() => rejectCustomerReceipt(saved, 'missing', rejectCommand(saved))).toThrow('权限');
    expect(() => protectReceiptReviews(saved, { ...saved, payments: [] }, 'admin')).toThrow('不能直接修改或删除');
    const projected = { ...saved, payments: saved.payments.map(item => ({ ...item, receiptReview: { status: 'verified' } })) };
    expect(() => protectReceiptReviews(saved, projected, 'admin')).not.toThrow();
    expect(projected.payments[0]).not.toHaveProperty('receiptReview');
  });
  it('skips pending receipts the user cannot see instead of rejecting every save', () => {
    // 销售分组看不到库存来源单据上的回款：publicPayload 会把这些回款整条摘掉，
    // 前端因此不可能把它们原样带回。保护逻辑必须跳过这些条目，否则该用户
    // 每一次整包保存（含新增费用明细）都会被判成篡改，刷新后记录就消失了。
    const payload = fixture();
    payload.inventory = { documents: [] };
    payload.permissionGroups = [{ id: 'sales', name: '销售部', permissions: ['feeCreate'] }];
    payload.users = [
      { id: 'admin', name: 'Admin', role: '管理员', status: '正常' },
      { id: 'sales', name: 'Sales', role: '销售部', permissionGroupId: 'sales', status: '正常' },
    ];
    payload.records = [{ id: 'fee', clientId: 'client', docId: 'doc', fee: 100, paid: 0, method: '', paymentDate: '' }, { id: 'auto', clientId: 'client', docId: 'auto-doc', fee: 50, sourceId: 'inv-1' }];
    payload.payments = [{ id: 'hidden', clientId: 'client', docId: 'auto-doc', amount: 50, paymentDate: '2026-11-03', method: '现金', attachments: [] }];
    payload.funds.receiptReviews = { hidden: { status: 'pending', version: 1, accountId: 'a', submittedBy: 'admin', submittedAt: '2026-11-03T00:00:00.000Z', history: [] } };
    const view = publicPayload(payload, 'sales');
    expect(view.payments).toEqual([]);
    const next = structuredClone(view);
    next.records = [...next.records, { id: 'new', clientId: 'client', docId: '202612100001', fee: 100, recordDate: '2026-12-10' }];
    expect(() => protectReceiptReviews(payload, next, 'sales')).not.toThrow();
    // 管理员看得见这条回款，仍然受保护。
    expect(() => protectReceiptReviews(payload, { ...payload, payments: [] }, 'admin')).toThrow('不能直接修改或删除');
  });
  it('treats a rebuilt payment with different key order as unchanged', () => {
    // 前端保存时会重建回款对象（{...editingPayment, ...formPayment}），键序与库里的不同。
    // 相等性判定若带上键序，值完全没改也会被判成篡改，整包保存全被拒，
    // 用户新增的费用明细刷新后就消失了。
    const saved = submit();
    const original = saved.payments[0];
    const reordered = Object.fromEntries(Object.entries(original).reverse());
    expect(Object.keys(reordered)).not.toEqual(Object.keys(original));
    expect(() => protectReceiptReviews(saved, { ...saved, payments: [reordered] }, 'admin')).not.toThrow();
    // 真正的改动仍然要拦下来。
    expect(() => protectReceiptReviews(saved, { ...saved, payments: [{ ...reordered, amount: 1 }] }, 'admin')).toThrow('不能直接修改或删除');
  });
});
