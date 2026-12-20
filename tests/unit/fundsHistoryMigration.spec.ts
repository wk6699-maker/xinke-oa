import { describe, expect, it } from 'vitest';
import { backfillPending, migrateLegacyFundsHistory } from '../../server/funds-history-migration.mjs';
import { previewFundsHistory } from '../../server/funds-history.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';

const attachment = { id: 'proof', name: 'proof.png', url: '/uploads/proof', mime: 'image/png', size: 1 };

function fixture() {
  return {
    users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }],
    clients: [{ id: 'client' }],
    records: [{ id: 'fee', clientId: 'client', docId: 'doc', fee: 1000, paid: 0, method: '', paymentDate: '' }],
    payments: [],
    funds: {
      schemaVersion: 1, version: 1,
      accounts: [{ id: 'a', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 500000, grants: [] }],
      entries: [], events: [], audit: [], operations: {},
    },
  };
}

const legacyReceipt = () => ({ id: 'receipt', clientId: 'client', docId: 'doc', amount: 60, paymentDate: '2026-11-02', method: '现金', note: 'legacy', attachments: [attachment] });

describe('legacy funds history migration', () => {
  it('posts a pending receipt with a chosen account straight into the ledger', () => {
    const payload = fixture();
    payload.payments = [legacyReceipt()];
    payload.funds.receiptReviews = { receipt: { status: 'pending', version: 1, accountId: 'a', submittedBy: 'admin', submittedAt: '2026-11-02T00:00:00.000Z', history: [] } };
    const { payload: next, changed } = migrateLegacyFundsHistory(payload);
    expect(changed).toBe(true);
    expect(next.funds.events).toHaveLength(1);
    expect(next.funds.events[0]).toMatchObject({ sourceType: 'customerReceipt', sourceId: 'payment:receipt', amountMinor: 6000, direction: 'in', occurredOn: '2026-11-02', method: '现金' });
    expect(next.funds.receiptReviews.receipt.status).toBe('verified');
    expect(fundsBalanceMinor(next, 'a')).toBe(506000);
    expect(backfillPending(next)).toEqual({});
    expect(next.funds.historyBackfill.version).toBe(1);
  });

  it('marks a pending receipt without an account as 待补录 and leaves the balance alone', () => {
    const payload = fixture();
    payload.payments = [legacyReceipt()];
    payload.funds.receiptReviews = { receipt: { status: 'pending', version: 1, accountId: '', submittedBy: 'admin', submittedAt: '2026-11-02T00:00:00.000Z', history: [] } };
    const { payload: next, changed } = migrateLegacyFundsHistory(payload);
    expect(changed).toBe(true);
    expect(next.funds.events).toEqual([]);
    expect(next.funds.entries).toEqual([]);
    expect(next.funds.receiptReviews.receipt.status).toBe('pending');
    expect(fundsBalanceMinor(next, 'a')).toBe(500000);
    const pending = backfillPending(next);
    expect(pending[JSON.stringify(['customerReceipt', 'payment:receipt'])]).toMatchObject({ sourceType: 'customerReceipt', sourceId: 'payment:receipt' });
  });

  it('leaves a rejected receipt untouched and does not post it', () => {
    const payload = fixture();
    payload.payments = [legacyReceipt()];
    payload.funds.receiptReviews = { receipt: { status: 'rejected', version: 2, accountId: 'a', rejectionReason: '金额不对', history: [] } };
    const { payload: next } = migrateLegacyFundsHistory(payload);
    expect(next.funds.events).toEqual([]);
    expect(next.funds.receiptReviews.receipt.status).toBe('rejected');
    expect(backfillPending(next)).toEqual({});
    expect(fundsBalanceMinor(next, 'a')).toBe(500000);
  });

  it('is idempotent: a second run changes nothing', () => {
    const payload = fixture();
    payload.payments = [legacyReceipt()];
    payload.funds.receiptReviews = { receipt: { status: 'pending', version: 1, accountId: 'a', history: [] } };
    const first = migrateLegacyFundsHistory(payload);
    const second = migrateLegacyFundsHistory(first.payload);
    expect(second.changed).toBe(false);
    expect(second.payload).toBe(first.payload);
  });

  it('posts a pending borrowing record using the account payment method', () => {
    const payload = fixture();
    payload.funds.borrowingRecords = [{ id: 'rec1', recordNumber: 'JK-20261120-00001', type: '借出', borrowerId: 'b1', amountMinor: 380000, accountId: 'a', occurredOn: '2026-11-20', externalDocNumber: '', note: '', attachments: [{ id: 'att1', name: '借条', url: '/uploads/att1' }], status: 'pending', version: 1, reviewVersion: 0, createdBy: 'admin', createdAt: '2026-11-20T03:00:00.000Z', updatedBy: 'admin', updatedAt: '2026-11-20T03:00:00.000Z' }];
    const { payload: next } = migrateLegacyFundsHistory(payload);
    expect(next.funds.events).toHaveLength(1);
    expect(next.funds.events[0]).toMatchObject({ sourceType: 'borrowing', sourceId: 'borrowing:rec1', amountMinor: 380000, direction: 'out', method: '现金' });
    expect(next.funds.borrowingRecords[0].status).toBe('verified');
    expect(fundsBalanceMinor(next, 'a')).toBe(120000);
    expect(backfillPending(next)).toEqual({});
  });

  it('keeps the old pending preview readable before migration', () => {
    const payload = fixture();
    payload.payments = [legacyReceipt()];
    const item = previewFundsHistory(payload).pending.find(value => value.sourceType === 'customerReceipt');
    expect(item?.sourceId).toBe('payment:receipt');
  });
});
