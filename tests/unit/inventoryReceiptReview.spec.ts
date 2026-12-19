import { expect, it } from 'vitest';
import { inventoryFundsCommand } from '../../server/inventory-funds-command.mjs';
import { fundsHistoryView } from '../../server/funds-history.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';

it('paid inventory sales post straight into the chosen account without a receipt review', () => {
  let state: any = { users: [{ id: 'admin', role: '管理员', status: '正常' }], clients: [{ id: 'client', name: 'Client' }], records: [], payments: [], costs: [], funds: { schemaVersion: 1, version: 1, accounts: [{ id: 'cash', kind: 'cash', enabled: true, version: 1, openingDate: '2026-11-01', openingBalanceMinor: 0, grants: [] }], entries: [], audit: [], operations: {} } };
  const command = (type: string, data: object, operationId = crypto.randomUUID()) => {
    const result = inventoryFundsCommand(state, 'admin', { type, data, operationId });
    state = result.payload;
    return result;
  };
  const product = command('product.save', { name: 'Camera', unit: 'piece' }).result;
  const opening = command('document.save', { kind: 'opening', date: '2026-11-25', lines: [{ productId: product.id, quantity: '2', unitPrice: '100' }] }).result;
  command('document.confirm', { id: opening.id, version: opening.version });
  const draft = command('document.save', { kind: 'dispatch', mode: 'sale', clientId: 'client', employee: 'Manager', date: '2026-11-25', lines: [{ productId: product.id, quantity: '1', unitPrice: '150', paymentStatus: 'paid', paymentMethod: '现金', paymentAccountId: 'cash' }] }).result;
  const data = { id: draft.id, version: draft.version };
  const before = JSON.stringify(state);
  const invalid = structuredClone(state);
  invalid.inventory.documents.find((item: any) => item.id === draft.id).lines[0].paymentAccountId = 'missing';
  expect(() => inventoryFundsCommand(invalid, 'admin', { type: 'document.confirm', data, operationId: 'invalid-account' })).toThrow('资金账户不存在');
  expect(JSON.stringify(state)).toBe(before);
  const mismatched = structuredClone(state);
  mismatched.funds.accounts[0].kind = 'bank';
  expect(() => inventoryFundsCommand(mismatched, 'admin', { type: 'document.confirm', data, operationId: 'wrong-kind' })).toThrow('收款账户与支付方式不一致');
  command('document.confirm', data, 'confirm-sale');
  const payment = state.payments[0];
  expect(payment).toMatchObject({ amount: 150, method: '现金' });
  expect(state.funds.entries).toHaveLength(1);
  expect(state.funds.events).toHaveLength(1);
  expect(state.funds.events[0]).toMatchObject({ sourceType: 'customerReceipt', sourceId: `payment:${payment.id}`, direction: 'in', amountMinor: 15000 });
  expect(fundsBalanceMinor(state, 'cash')).toBe(15000);
  expect(state.funds.receiptReviews).toBeUndefined();
  expect(fundsHistoryView(state, 'admin').pending).toEqual([]);
  expect(fundsHistoryView(state, 'admin').verified).toEqual([]);
  // 重放同一确认请求不重复入账。
  command('document.confirm', data, 'confirm-sale');
  expect(state.payments).toHaveLength(1);
  expect(state.funds.entries).toHaveLength(1);
  expect(state.funds.events).toHaveLength(1);
  const document = state.inventory.documents.find((item: any) => item.id === draft.id);
  const edit = { id: document.id, version: document.version, lineId: document.lines[0].id, reviewVersion: 0, accountId: 'cash' };
  // 已入账的回款不能再改支付方式。
  expect(() => command('salePayment.account', edit, 'edit-account')).toThrow('已入账的回款不能修改支付方式');
  expect(state.funds.entries).toHaveLength(1);
});
