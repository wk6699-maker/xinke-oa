import { describe, expect, it } from 'vitest';
import { payCustomerCostsWithFunds } from '../../server/cost-payment-funds.mjs';
import { fundsHistoryView, previewFundsHistory, protectReconciledFundsHistory, reconcileFundsHistory, revokeFundsReconciliation } from '../../server/funds-history.mjs';
import { fundsLedgerView } from '../../server/funds-report.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';
import { inventoryFundsCommand } from '../../server/inventory-funds-command.mjs';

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

const costCommand = (operationId = 'payment') => ({ operationId, costIds: ['cost'], amount: 30, paymentDate: '2026-11-02', attachments: [proof], funds: { version: 1, method: '现金', splits: [{ accountId: 'a', amountMinor: 3000 }] } });

describe('posted customer receipts and cost payments are immutable', () => {
  it('posts a cost payment straight into the ledger and keeps posted evidence frozen', () => {
    const saved = payCustomerCostsWithFunds(costFixture(), 'admin', costCommand(), allow).payload;
    expect(saved.funds.events).toHaveLength(1);
    expect(saved.costs[0].paymentStatus).toBe('paid');
    const event = saved.funds.events[0];
    expect(() => reconcileFundsHistory(saved, 'admin', { type: 'funds.reconcile', operationId: 'verify', key: event.key ?? JSON.stringify(['costPayment', 'cost:payment']), fingerprint: 'x', version: saved.funds.version, sourceVersion: 1 })).toThrow('无需资金核实');
    expect(() => revokeFundsReconciliation(saved, 'admin', { type: 'funds.reconcile.revoke', operationId: 'revoke', version: saved.funds.version, eventId: event.id, eventVersion: event.version, reason: '核对' })).toThrow('不能撤销核实');
    const changed = structuredClone(saved);
    changed.costs[0].paymentRecords = [];
    expect(() => protectReconciledFundsHistory(saved, changed)).toThrow('不可直接修改或删除');
  });
  it('refuses verification actions for a posted cost payment', () => {
    const saved = payCustomerCostsWithFunds(costFixture(), 'admin', costCommand(), allow).payload;
    const item = previewFundsHistory(saved, { includePosted: true }).pending.find(row => row.sourceType === 'costPayment')!;
    expect(item).toBeTruthy();
    expect(fundsHistoryView(saved, 'admin').pending).toEqual([]);
    expect(() => reconcileFundsHistory(saved, 'admin', { type: 'funds.reconcile', operationId: 'verify-cost', version: saved.funds.version, sourceVersion: 1, key: item.key, fingerprint: item.fingerprint, reason: '核对现金', verificationAttachments: [proof], splits: [{ accountId: 'a', amountMinor: 3000 }] })).toThrow('无需资金核实');
  });
  it('keeps the ledger entries visible and refuses deleting the posted cost installment', () => {
    const saved = payCustomerCostsWithFunds(costFixture(), 'admin', costCommand(), allow).payload;
    expect(fundsLedgerView(saved, 'admin', { accountId: 'a' })).toMatchObject({ expenseMinor: 3000, closingMinor: 7000 });
    expect(fundsBalanceMinor(saved, 'a')).toBe(7000);
    expect(() => inventoryFundsCommand(saved, 'admin', { type: 'costPayment.delete', operationId: 'delete', data: { costId: 'cost', paymentId: 'payment' } })).toThrow();
  });
});
