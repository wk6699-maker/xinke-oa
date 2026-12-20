import { describe, expect, it } from 'vitest';
import { payCustomerCostsWithFunds } from '../../server/cost-payment-funds.mjs';
import { previewFundsHistory, protectReconciledFundsHistory } from '../../server/funds-history.mjs';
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
    const changed = structuredClone(saved);
    changed.costs[0].paymentRecords = [];
    expect(() => protectReconciledFundsHistory(saved, changed)).toThrow('不可直接修改或删除');
  });
  it('keeps the posted cost payment evidence complete and unchanged on replay', () => {
    const saved = payCustomerCostsWithFunds(costFixture(), 'admin', costCommand(), allow).payload;
    const item = previewFundsHistory(saved, { includePosted: true }).pending.find(row => row.sourceType === 'costPayment')!;
    expect(item).toBeTruthy();
    expect(item.issues).toEqual([]);
    const replay = payCustomerCostsWithFunds(saved, 'admin', costCommand(), allow);
    expect(replay.replay).toBe(true);
    expect(replay.payload.funds.events).toHaveLength(1);
  });
  it('keeps the ledger entries visible and refuses deleting the posted cost installment', () => {
    const saved = payCustomerCostsWithFunds(costFixture(), 'admin', costCommand(), allow).payload;
    expect(fundsLedgerView(saved, 'admin', { accountId: 'a' })).toMatchObject({ expenseMinor: 3000, closingMinor: 7000 });
    expect(fundsBalanceMinor(saved, 'a')).toBe(7000);
    expect(() => inventoryFundsCommand(saved, 'admin', { type: 'costPayment.delete', operationId: 'delete', data: { costId: 'cost', paymentId: 'payment' } })).toThrow();
  });
});
