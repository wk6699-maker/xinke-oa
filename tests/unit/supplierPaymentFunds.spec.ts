import { describe, expect, it } from 'vitest';
import { paySupplierWithFunds } from '../../server/supplier-payment-funds.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';
import { inventoryFundsCommand } from '../../server/inventory-funds-command.mjs';
import { previewFundsHistory } from '../../server/funds-history.mjs';

const fixture = () => ({
  users: [{ id: 'admin', role: '管理员', status: '正常' }],
  inventory: { products: [], documents: [{ id: 'purchase', kind: 'purchase', status: 'confirmed', version: 1, supplierPaidAmount: 0, lines: [{ amount: 10000 }], supplierPayments: [] }], operations: {} },
  funds: { schemaVersion: 1, version: 1, accounts: [{ id: 'a', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 20000, grants: [] }], entries: [], audit: [], operations: {} },
});
const command = () => ({ type: 'supplierPayment.add', operationId: 'payment', data: { id: 'purchase', version: 1, amount: '100', date: '2026-11-02', method: '现金', attachments: [{ id: 'upload-a123.png', name: '凭证', url: '/uploads/upload-a123.png' }] }, funds: { version: 1, splits: [{ accountId: 'a', amountMinor: 10000 }] } });
describe('supplier payment funds candidate', () => {
  it('posts a newly registered supplier payment straight into the ledger', () => {
    const saved = inventoryFundsCommand(fixture(), 'admin', command());
    expect(saved.payload.inventory.documents[0].supplierPaidAmount).toBe(100);
    expect(saved.payload.funds.events || []).toHaveLength(1);
    expect(saved.payload.funds.events[0]).toMatchObject({ sourceType: 'supplierPayment', direction: 'out', amountMinor: 10000 });
    expect(saved.payload.funds.entries).toHaveLength(1);
    expect(fundsBalanceMinor(saved.payload, 'a')).toBe(10000);
  });
  it('commits payment and split once and replays without changing balance', () => {
    const initial = fixture();
    const before = structuredClone(initial);
    const saved = paySupplierWithFunds(initial, 'admin', command());
    expect(initial).toEqual(before);
    expect(saved.payload.inventory.documents[0].supplierPayments).toHaveLength(1);
    expect(fundsBalanceMinor(saved.payload, 'a')).toBe(10000);
    expect(paySupplierWithFunds(saved.payload, 'admin', command()).replay).toBe(true);
    expect(() => paySupplierWithFunds(saved.payload, 'admin', { ...command(), funds: { ...command().funds, splits: [{ accountId: 'a', amountMinor: 9999 }] } })).toThrow();
    expect(saved.payload.funds.entries).toHaveLength(1);
    expect(previewFundsHistory(saved.payload, { includePosted: true }).pending.find(item => item.sourceType === 'supplierPayment')?.issues).toEqual([]);
  });
  it('rejects invalid allocations without mutation and refuses an overdraft before any posting', () => {
    const initial = fixture();
    const before = structuredClone(initial);
    expect(() => paySupplierWithFunds(initial, 'admin', { ...command(), funds: { version: 1, splits: [{ accountId: 'a', amountMinor: 9999 }] } })).toThrow();
    initial.funds.accounts[0].openingBalanceMinor = 0;
    expect(() => paySupplierWithFunds(initial, 'admin', command())).toThrow('账户余额不足');
    expect(initial.funds.entries).toHaveLength(0);
    expect(initial).toEqual({ ...before, funds: { ...before.funds, accounts: [{ ...before.funds.accounts[0], openingBalanceMinor: 0 }] } });
  });
  it('rejects approval submissions, noncash methods, stale versions and malformed requests', () => {
    const initial = fixture();
    const before = structuredClone(initial);
    expect(() => paySupplierWithFunds(initial, 'admin', { ...command(), data: { ...command().data, method: '来往顶账' } })).toThrow('实际付款方式');
    expect(() => paySupplierWithFunds(initial, 'admin', { ...command(), funds: { ...command().funds, version: 0 } })).toThrow('资金版本');
    expect(() => paySupplierWithFunds(initial, 'admin', { ...command(), data: { ...command().data, version: 0 } })).toThrow();
    expect(() => paySupplierWithFunds(initial, 'admin', { ...command(), funds: [] })).toThrow();
    expect(initial).toEqual(before);
  });
  it('requires business and account permissions again on replay', () => {
    const initial = fixture();
    const state = { ...initial, users: [...initial.users, { id: 'cashier', role: '操作员', status: '正常', permissionGroupId: 'cashier' }], permissionGroups: [{ id: 'cashier', permissions: ['inventory', 'inventoryCost', 'supplierPurchaseView', 'supplierPaymentCreate', 'fundsPost'] }] };
    expect(() => paySupplierWithFunds(state, 'cashier', command())).toThrow('无此资金账户操作权限');
    const allowed = structuredClone(state);
    allowed.permissionGroups[0].permissions.push('fundsView');
    const saved = paySupplierWithFunds(allowed, 'cashier', command());
    expect(fundsBalanceMinor(saved.payload, 'a')).toBe(10000);
    saved.payload.permissionGroups[0].permissions = saved.payload.permissionGroups[0].permissions.filter(permission => permission !== 'fundsPost');
    expect(() => paySupplierWithFunds(saved.payload, 'cashier', command())).toThrow('无此资金账户操作权限');
    state.permissionGroups[0].permissions = ['inventory', 'fundsPost'];
    expect(() => paySupplierWithFunds(state, 'cashier', command())).toThrow('FORBIDDEN');
  });
  it('keeps legacy payments pending and refuses to reinterpret them as new cash spending', () => {
    const initial = fixture();
    const { funds: _funds, ...legacy } = command();
    const saved = inventoryFundsCommand(initial, 'admin', legacy);
    expect(saved.payload.funds.entries).toHaveLength(0);
    expect(previewFundsHistory(saved.payload).pending.some(item => item.sourceType === 'supplierPayment')).toBe(true);
    expect(() => inventoryFundsCommand(saved.payload, 'admin', command())).toThrow('历史待核实记录');
  });
  it('voids the original posting when a posted supplier payment is edited or deleted', () => {
    const saved = inventoryFundsCommand(fixture(), 'admin', command());
    const version = saved.result.version;
    const payment = saved.payload.inventory.documents[0].supplierPayments.find(item => item.id === 'payment');
    expect(fundsBalanceMinor(saved.payload, 'a')).toBe(10000);
    const edited = inventoryFundsCommand(saved.payload, 'admin', {
      type: 'supplierPayment.edit', operationId: 'edit', data: { id: 'purchase', version, paymentId: 'payment', expectedUpdatedAt: payment.updatedAt || payment.createdAt, amount: '60', date: '2026-11-05', method: '现金', note: '改过', attachments: payment.attachments }, funds: { version: saved.payload.funds.version, splits: [{ accountId: 'a', amountMinor: 6000 }] },
    });
    expect(edited.payload.inventory.documents[0].supplierPayments.map(item => item.amount)).toEqual([60]);
    expect(edited.payload.inventory.documents[0].supplierPaidAmount).toBe(60);
    expect(fundsBalanceMinor(edited.payload, 'a')).toBe(14000);
    const deleted = inventoryFundsCommand(edited.payload, 'admin', { type: 'supplierPayment.delete', operationId: 'delete', data: { id: 'purchase', version: edited.result.version, paymentId: 'payment' } });
    expect(deleted.payload.inventory.documents[0].supplierPayments).toEqual([]);
    expect(deleted.payload.inventory.documents[0].supplierPaidAmount).toBe(0);
    expect(fundsBalanceMinor(deleted.payload, 'a')).toBe(20000);
    expect(deleted.payload.funds.events.filter(event => event.sourceType === 'supplierPayment')).toEqual([expect.objectContaining({ voided: true }), expect.objectContaining({ voided: true })]);
  });

  it('protects posted payment evidence from attachment edits and bypass retries', () => {
    const saved = inventoryFundsCommand(fixture(), 'admin', command());
    const before = structuredClone(saved.payload);
    const version = saved.result.version;
    expect(() => inventoryFundsCommand(saved.payload, 'admin', { type: 'supplierPayment.attach', operationId: 'attach', data: { id: 'purchase', version, paymentId: 'payment', attachments: [{ id: 'upload-b123.png', name: 'extra', url: '/uploads/upload-b123.png' }] } })).toThrow('已入账收付不可直接修改或删除');
    const { funds: _funds, ...legacy } = command();
    expect(() => inventoryFundsCommand(saved.payload, 'admin', legacy)).toThrow('原资金请求');
    expect(() => inventoryFundsCommand(saved.payload, 'admin', { ...command(), type: 'refund.save' })).toThrow('操作ID');
    expect(saved.payload).toEqual(before);
  });
});
