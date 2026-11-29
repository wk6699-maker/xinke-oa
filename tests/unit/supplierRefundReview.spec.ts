import { expect, it } from 'vitest';
import { inventoryFundsCommand } from '../../server/inventory-funds-command.mjs';
import { fundsHistoryView, reconcileFundsHistory } from '../../server/funds-history.mjs';

const proof = [{ id: 'upload-1234-abcd.txt', name: 'refund.txt', url: '/uploads/upload-1234-abcd.txt' }];
function fixture(): any {
  return {
    users: [{ id: 'admin', role: '管理员', status: '正常' }], supplierEntities: [{ id: 'supplier', name: 'Supplier' }],
    inventory: { products: [], documents: [{ id: '2026112400007', kind: 'supplierReturn', supplierId: 'supplier', status: 'confirmed', version: 1, receivable: 500, received: 0, lines: [{ cost: 40000 }] }], refunds: [], operations: {} },
    funds: { schemaVersion: 1, version: 1, accounts: ['cash', 'other'].map(id => ({ id, name: id, kind: 'cash', enabled: true, version: 1, currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 0, grants: [] })), events: [], entries: [], audit: [], operations: {} },
  };
}
const command = () => ({ type: 'supplierRefund.save', operationId: crypto.randomUUID(), data: { id: '2026112400007', amount: '120.25', date: '2026-11-25', method: '现金', accountId: 'cash', attachments: proof } });

it('supplier refund requires attachments and a valid matching account without mutating failed submissions', () => {
  const state = fixture();
  const before = structuredClone(state);
  const input = command();
  for (const attachments of [undefined, [], [{ ...proof[0], url: '/invalid' }]]) {
    expect(() => inventoryFundsCommand(state, 'admin', { ...input, data: { ...input.data, attachments } })).toThrow('附件');
  }
  expect(() => inventoryFundsCommand(state, 'admin', { ...input, data: { ...input.data, accountId: '' } })).toThrow();
  expect(() => inventoryFundsCommand(state, 'admin', { ...input, data: { ...input.data, method: '银行转账' } })).toThrow('账户');
  expect(state).toEqual(before);
});

it('supplier refund stays pending until manual verification with proof, then posts once to its chosen account', () => {
  const state = fixture();
  const input = command();
  const saved = inventoryFundsCommand(state, 'admin', input);
  expect(saved.result.accountId).toBe('cash');
  expect(saved.payload.funds.entries).toEqual([]);
  expect(saved.payload.funds.events).toEqual([]);
  const item = fundsHistoryView(saved.payload, 'admin').pending.find(row => row.sourceType === 'supplierRefund');
  expect(item).toMatchObject({ status: 'pending', accountIds: ['cash'], amountMinor: 12025 });
  expect(inventoryFundsCommand(saved.payload, 'admin', input).replay).toBe(true);
  const verify = { type: 'funds.reconcile', operationId: crypto.randomUUID(), version: 1, sourceVersion: 1, key: item.key, fingerprint: item.fingerprint, reason: 'Checked refund', splits: [{ accountId: 'cash', amountMinor: 12025 }] };
  expect(() => reconcileFundsHistory(saved.payload, 'admin', verify)).toThrow('凭证');
  expect(() => reconcileFundsHistory(saved.payload, 'admin', { ...verify, verificationAttachments: proof, splits: [{ accountId: 'other', amountMinor: 12025 }] })).toThrow('账户');
  const request = { ...verify, verificationAttachments: proof };
  const verified = reconcileFundsHistory(saved.payload, 'admin', request);
  expect(verified.payload.funds.entries).toEqual([expect.objectContaining({ accountId: 'cash', amountMinor: 12025 })]);
  expect(verified.payload.funds.events.at(-1).verificationAttachments).toEqual(proof);
  expect(fundsHistoryView(verified.payload, 'admin').pending).toEqual([]);
  expect(fundsHistoryView(verified.payload, 'admin').verified).toHaveLength(1);
  expect(reconcileFundsHistory(verified.payload, 'admin', request).replay).toBe(true);
});
