import { expect, it } from 'vitest';
import { inventoryFundsCommand } from '../../server/inventory-funds-command.mjs';
import { inventoryView } from '../../server/inventory.mjs';
import { fundsHistoryView, reconcileFundsHistory, protectReconciledFundsHistory } from '../../server/funds-history.mjs';

function fixture() {
  let state = {
    users: [{ id: 'admin', role: '管理员', status: '正常' }], suppliers: [], clients: [], records: [], payments: [], costs: [],
    funds: { schemaVersion: 1, version: 1, accounts: [{ id: 'cash', name: '采购现金账户', kind: 'cash', enabled: true, version: 1, grants: [] }], entries: [], audit: [], operations: {} },
  };
  const command = (type: string, data: object) => {
    const result = inventoryFundsCommand(state, 'admin', { type, data, operationId: crypto.randomUUID() });
    state = result.payload;
    return result.result;
  };
  const supplier = command('supplier.save', { name: '供应商' });
  const product = command('product.save', { name: '商品', unit: '台' });
  const line = { productId: product.id, quantity: '1', unitPrice: '100', supplierPaymentStatus: 'paid', paymentMethod: '现金', paymentAccountId: 'cash' };
  const save = (lines = [line]) => command('document.save', { kind: 'purchase', date: '2026-11-25', supplierId: supplier.id, lines });
  return { command, save, line, state: () => state };
}

it('persists the paid purchase account through editing and confirmation without posting funds', () => {
  const f = fixture();
  const draft = f.save();
  expect(draft.lines[0]).toMatchObject({ paymentAccountId: 'cash', paymentMethod: '现金' });
  const edited = f.command('document.save', { ...draft, note: 'edited' });
  const confirmed = f.command('document.confirm', { id: edited.id, version: edited.version });
  expect(confirmed.lines[0]).toMatchObject({ paymentAccountId: 'cash', paymentMethod: '现金' });
  expect(f.state().funds.entries).toEqual([]);
});

it('exposes the confirmed paid purchase with its actual amount, date and account for verification', () => {
  const f = fixture();
  const draft = f.save();
  const confirmed = f.command('document.confirm', { id: draft.id, version: draft.version });
  const pending = fundsHistoryView(f.state(), 'admin').pending.filter(item => item.sourceType === 'supplierPayment');
  expect(pending).toHaveLength(1);
  expect(pending[0]).toMatchObject({ amountMinor: 10000, occurredOn: '2026-11-25', method: '现金', accountIds: ['cash'], issues: [] });
  expect(f.state().funds.entries).toEqual([]);
  expect(confirmed.supplierPaidAmount).toBe(100);
  expect(pending[0].counterpartyName).toBe('供应商');
  expect(pending[0].source.records[0].documentId).toBe(confirmed.id);
});

it('recovers previously confirmed explicit accounts read-only without guessing legacy accounts', () => {
  const f = fixture();
  const draft = f.save();
  f.command('document.confirm', { id: draft.id, version: draft.version });
  const document = f.state().inventory.documents[0];
  delete document.supplierPayments;
  delete document.supplierPaidAmount;
  const before = structuredClone(f.state());
  expect(fundsHistoryView(f.state(), 'admin').pending[0]).toMatchObject({ amountMinor: 10000, accountIds: ['cash'], issues: [] });
  expect(f.state()).toEqual(before);
  delete document.lines[0].paymentAccountId;
  expect(fundsHistoryView(f.state(), 'admin').pending).toEqual([]);
  expect(document).toBe(f.state().inventory.documents[0]);
});

it('does not submit drafts or unpaid purchases, and does not duplicate confirmed payments on replay', () => {
  const f = fixture();
  const draft = f.save([{ ...f.line, supplierPaymentStatus: 'onAccount' }]);
  expect(fundsHistoryView(f.state(), 'admin').pending).toEqual([]);
  f.command('document.confirm', { id: draft.id, version: draft.version });
  expect(fundsHistoryView(f.state(), 'admin').pending).toEqual([]);
  const paid = f.save();
  const request = { type: 'document.confirm', operationId: 'confirm-paid', data: { id: paid.id, version: paid.version } };
  const saved = inventoryFundsCommand(f.state(), 'admin', request);
  const replay = inventoryFundsCommand(saved.payload, 'admin', request);
  expect(replay.replay).toBe(true);
  expect(fundsHistoryView(replay.payload, 'admin').pending).toHaveLength(1);
});

it('keeps mixed paid and unpaid lines separate and synchronizes unposted account edits', () => {
  const f = fixture();
  const product = f.command('product.save', { name: '未付款商品', unit: '台' });
  const draft = f.save([f.line, { ...f.line, productId: product.id, supplierPaymentStatus: 'onAccount' }]);
  const confirmed = f.command('document.confirm', { id: draft.id, version: draft.version });
  expect(confirmed.supplierPaidAmount).toBe(100);
  expect(fundsHistoryView(f.state(), 'admin').pending).toHaveLength(1);
  f.state().funds.accounts.push({ ...f.state().funds.accounts[0], id: 'other', name: '另一个账户' });
  f.command('purchasePayment.account', { id: confirmed.id, version: confirmed.version, lineId: confirmed.lines[0].id, accountId: 'other' });
  expect(fundsHistoryView(f.state(), 'admin').pending[0].accountIds).toEqual(['other']);
});

it('posts only after verification and preserves the verified record without duplicates', () => {
  const f = fixture();
  const draft = f.save();
  f.command('document.confirm', { id: draft.id, version: draft.version });
  Object.assign(f.state().funds.accounts[0], { openingDate: '2026-11-01', openingBalanceMinor: 20000 });
  const item = fundsHistoryView(f.state(), 'admin').pending[0];
  const request = { type: 'funds.reconcile', operationId: 'verify', version: f.state().funds.version, sourceVersion: 1, key: item.key, fingerprint: item.fingerprint, reason: '核对采购付款', splits: [{ accountId: 'cash', amountMinor: 10000 }] };
  expect(() => reconcileFundsHistory(f.state(), 'admin', { ...request, splits: [{ accountId: 'other', amountMinor: 10000 }] })).toThrow('核实账户须与采购选择');
  const saved = reconcileFundsHistory(f.state(), 'admin', request);
  expect(saved.payload.funds.entries).toHaveLength(1);
  expect(saved.payload.funds.entries[0].amountMinor).toBe(-10000);
  expect(fundsHistoryView(saved.payload, 'admin').pending).toEqual([]);
  expect(fundsHistoryView(saved.payload, 'admin').verified).toHaveLength(1);
  expect(reconcileFundsHistory(saved.payload, 'admin', request).replay).toBe(true);
  expect(() => protectReconciledFundsHistory(saved.payload, saved.payload)).not.toThrow();
});

it.each([
  ['', '现金', '已支付商品请选择付款账户'],
  ['missing', '现金', '资金账户不存在'],
  ['cash', '银行转账', '付款账户与支付方式不一致'],
])('rejects invalid paid purchase account %s / %s atomically', (paymentAccountId, paymentMethod, error) => {
  const f = fixture();
  const before = structuredClone(f.state());
  expect(() => f.save([{ ...f.line, paymentAccountId, paymentMethod }])).toThrow(error);
  expect(f.state()).toEqual(before);
});

it('rejects an account disabled after saving the draft at confirmation', () => {
  const f = fixture();
  const draft = f.save();
  f.state().funds.accounts[0].enabled = false;
  expect(() => f.command('document.confirm', { id: draft.id, version: draft.version })).toThrow('账户已停用');
  expect(f.state().inventory.documents[0].status).toBe('draft');
});

it('clears stale account data on unpaid lines and preserves legacy purchases without guessed accounts', () => {
  const f = fixture();
  const draft = f.save();
  const edited = f.command('document.save', { ...draft, lines: [{ ...draft.lines[0], supplierPaymentStatus: 'onAccount' }] });
  expect(edited.lines[0].paymentAccountId).toBeUndefined();
  expect(edited.lines[0].paymentMethod).toBeUndefined();
  const { paymentAccountId, paymentMethod, ...legacyLine } = f.line;
  const legacy = f.save([legacyLine]);
  expect(legacy.lines[0].paymentAccountId).toBeUndefined();
});

it('edits a confirmed historical line account without changing settlement or posting funds', () => {
  const f = fixture();
  const { paymentAccountId, paymentMethod, ...legacy } = f.line;
  const draft = f.save([legacy]);
  const confirmed = f.command('document.confirm', { id: draft.id, version: draft.version });
  const before = structuredClone(f.state().inventory.documents[0]);
  f.command('purchasePayment.account', { id: confirmed.id, version: confirmed.version, lineId: confirmed.lines[0].id, accountId: 'cash' });
  const document = f.state().inventory.documents[0];
  expect(document.lines[0]).toMatchObject({ paymentAccountId: 'cash', paymentMethod: '现金' });
  expect(document.supplierPaidAmount).toBe(before.supplierPaidAmount);
  expect(document.lines[0].amount).toBe(before.lines[0].amount);
  expect(f.state().funds.entries).toEqual([]);
  expect(inventoryView(f.state(), 'admin').documents[0].lines[0].paymentAccountName).toBe('采购现金账户');
  expect(document.paymentAccountHistory).toHaveLength(1);
});

it('protects account edits with permissions, version, account validation and replay', () => {
  const f = fixture();
  const draft = f.save();
  const confirmed = f.command('document.confirm', { id: draft.id, version: draft.version });
  const data = { id: confirmed.id, version: confirmed.version, lineId: confirmed.lines[0].id, accountId: 'cash' };
  expect(() => f.command('purchasePayment.account', { ...data, version: 0 })).toThrow('单据已更新');
  expect(() => f.command('purchasePayment.account', { ...data, accountId: 'missing' })).toThrow('资金账户不存在');
  expect(() => inventoryFundsCommand(f.state(), 'missing', { type: 'purchasePayment.account', operationId: 'denied', data })).toThrow('FORBIDDEN');
  const command = { type: 'purchasePayment.account', operationId: 'same', data };
  const saved = inventoryFundsCommand(f.state(), 'admin', command);
  expect(inventoryFundsCommand(saved.payload, 'admin', command).replay).toBe(true);
  expect(() => inventoryFundsCommand(saved.payload, 'admin', { ...command, data: { ...data, accountId: 'other' } })).toThrow('操作ID已用于不同请求');
  f.state().funds.events = [{ sourceType: 'supplierPayment', sourceId: `summary:${confirmed.id}` }];
  expect(() => f.command('purchasePayment.account', data)).toThrow('已核实入账');
});
