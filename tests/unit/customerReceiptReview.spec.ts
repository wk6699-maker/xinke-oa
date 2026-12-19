import { describe, expect, it } from 'vitest';
import { receiptReviewView, protectReceiptReviews } from '../../server/customer-receipt-review.mjs';
import { receiveCustomerPaymentWithFunds } from '../../server/customer-receipt-funds.mjs';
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
const submit = (payload = fixture(), cmd = command()) => receiveCustomerPaymentWithFunds(payload, 'admin', cmd, allow);
function reconcileCommand(payload: any) {
  const item = previewFundsHistory(payload, { includePosted: true }).pending.find(value => value.sourceId === 'payment:receipt');
  return { type: 'funds.reconcile', operationId: 'approve', version: payload.funds.version, sourceVersion: 1, key: item.key, fingerprint: item.fingerprint, reason: '凭证已核对', reviewVersion: 1, verificationAttachments: [attachment], splits: [{ accountId: 'a', amountMinor: 6000 }] };
}

describe('customer receipt direct posting', () => {
  it('accepts receipts without attachments and posts straight into the ledger', () => {
    const cmd = command();
    cmd.payment.attachments = [];
    const saved = submit(fixture(), cmd);
    expect(saved.payload.payments[0].attachments).toEqual([]);
    expect(saved.payload.funds.entries).toHaveLength(1);
    expect(saved.payload.funds.events).toHaveLength(1);
    expect(saved.payload.funds.events[0]).toMatchObject({ sourceType: 'customerReceipt', sourceId: 'payment:receipt', direction: 'in', amountMinor: 6000 });
    expect(fundsBalanceMinor(saved.payload, 'a')).toBe(6000);
    expect(receiptReviewView(saved.payload, 'receipt')).toBeUndefined();
    expect(fundsHistoryView(saved.payload, 'admin').pending).toEqual([]);
  });
  it('refuses legacy pending receipts and never reposts an already posted receipt', () => {
    const saved = submit().payload;
    const posted = saved.funds.events[0];
    expect(posted.sourceType).toBe('customerReceipt');
    const legacy = fixture();
    legacy.payments = [command().payment];
    expect(() => receiveCustomerPaymentWithFunds(legacy, 'admin', command(), allow)).toThrow('历史待核实记录');
    expect(receiveCustomerPaymentWithFunds(saved, 'admin', command(), allow).replay).toBe(true);
    expect(saved.funds.entries).toHaveLength(1);
    expect(() => receiveCustomerPaymentWithFunds(saved, 'admin', { ...command(), payment: { ...command().payment, amount: 50 } }, allow)).toThrow('不同请求');
  });
  it('saves the receipt and posts account money atomically in one command', () => {
    const initial = fixture();
    const before = structuredClone(initial);
    const saved = submit(initial);
    expect(initial).toEqual(before);
    expect(saved.payload.payments[0].amount).toBe(60);
    expect(saved.payload.funds.entries).toHaveLength(1);
    expect(fundsBalanceMinor(saved.payload, 'a')).toBe(6000);
    expect(receiptReviewView(saved.payload, 'receipt')).toBeUndefined();
    expect(receiveCustomerPaymentWithFunds(saved.payload, 'admin', command(), allow).replay).toBe(true);
  });
  it('rejects verification actions for a posted receipt', () => {
    const saved = submit().payload;
    expect(() => reconcileFundsHistory(saved, 'admin', reconcileCommand(saved))).toThrow('无需资金核实');
  });
  it('hides legacy receipts until an account has explicitly been selected and saved', () => {
    const initial = fixture();
    initial.payments = [command().payment];
    expect(fundsHistoryView(initial, 'admin').pending).toEqual([]);
    const raw = previewFundsHistory(initial).pending[0];
    expect(raw.sourceId).toBe('payment:receipt');
    expect(() => reconcileFundsHistory(initial, 'admin', { ...raw, type: 'funds.reconcile', key: raw.key, fingerprint: raw.fingerprint, reason: 'test' })).toThrow('无需资金核实');
  });
  it('rejects excess amounts, forged sources and generic-state tampering', () => {
    const initial = fixture();
    const before = structuredClone(initial);
    expect(() => submit(initial, { ...command(), payment: { ...command().payment, amount: 101 }, funds: { version: 1, splits: [{ accountId: 'a', amountMinor: 10100 }] } })).toThrow();
    expect(() => receiveCustomerPaymentWithFunds(initial, 'admin', command(), () => { throw new Error('FORBIDDEN'); })).toThrow('FORBIDDEN');
    expect(initial).toEqual(before);
    const saved = submit().payload;
    expect(() => protectReceiptReviews(saved, { ...saved, payments: [] }, 'admin')).not.toThrow();
    const projected = { ...saved, payments: saved.payments.map(item => ({ ...item, receiptReview: { status: 'verified' } })) };
    expect(() => protectReceiptReviews(saved, projected, 'admin')).not.toThrow();
    expect(projected.payments[0]).not.toHaveProperty('receiptReview');
  });
  it('protects legacy pending receipts from direct edits and skips receipts the user cannot see', () => {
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
    // 管理员看得见这条历史待核实回款，仍受保护。
    expect(() => protectReceiptReviews(payload, { ...payload, payments: [] }, 'admin')).toThrow('不能直接修改或删除');
  });
  it('treats a rebuilt payment with different key order as unchanged', () => {
    const payload = fixture();
    payload.payments = [command().payment];
    payload.funds.receiptReviews = { receipt: { status: 'pending', version: 1, accountId: 'a', history: [] } };
    const original = payload.payments[0];
    const reordered = Object.fromEntries(Object.entries(original).reverse());
    expect(Object.keys(reordered)).not.toEqual(Object.keys(original));
    expect(() => protectReceiptReviews(payload, { ...payload, payments: [reordered] }, 'admin')).not.toThrow();
    expect(() => protectReceiptReviews(payload, { ...payload, payments: [{ ...reordered, amount: 1 }] }, 'admin')).toThrow('不能直接修改或删除');
  });
});
