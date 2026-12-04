import { describe, expect, it } from 'vitest';
import { paySupplierWithFunds } from '../../server/supplier-payment-funds.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';
import { inventoryFundsCommand } from '../../server/inventory-funds-command.mjs';
import { previewFundsHistory, reconcileFundsHistory } from '../../server/funds-history.mjs';

const fixture = () => ({
  users: [{ id: 'admin', role: '管理员', status: '正常' }],
  inventory: { products: [], documents: [{ id: 'purchase', kind: 'purchase', status: 'confirmed', version: 1, supplierPaidAmount: 0, lines: [{ amount: 10000 }], supplierPayments: [] }], operations: {} },
  funds: { schemaVersion: 1, version: 1, accounts: [{ id: 'a', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 20000, grants: [] }], entries: [], audit: [], operations: {} },
});
const command = () => ({ type: 'supplierPayment.add', operationId: 'payment', data: { id: 'purchase', version: 1, amount: '100', date: '2026-11-02', method: '现金', attachments: [{ id: 'upload-a123.png', name: '凭证', url: '/uploads/upload-a123.png' }] }, funds: { version: 1, splits: [{ accountId: 'a', amountMinor: 10000 }] } });
const verification = (payload: ReturnType<typeof fixture>) => {
  const item = previewFundsHistory(payload).pending.find(item => item.sourceType === 'supplierPayment')!;
  return { type: 'funds.reconcile', operationId: 'verify-payment', version: payload.funds.version, sourceVersion: 1, key: item.key, fingerprint: item.fingerprint, reason: '核对付款凭证', verificationAttachments: command().data.attachments, splits: command().funds.splits };
};

describe('supplier payment funds candidate', () => {
  it('keeps a newly registered supplier payment pending until manual funds verification', () => {
    const saved = inventoryFundsCommand(fixture(), 'admin', command());
    expect(saved.payload.inventory.documents[0].supplierPaidAmount).toBe(100);
    expect(saved.payload.funds.events || []).toHaveLength(0);
    expect(saved.payload.funds.entries).toHaveLength(0);
    expect(fundsBalanceMinor(saved.payload, 'a')).toBe(20000);
  });
  it('commits payment and split once and replays without changing balance', () => {
    const initial = fixture();
    const before = structuredClone(initial);
    const saved = paySupplierWithFunds(initial, 'admin', command());
    expect(initial).toEqual(before);
    expect(saved.payload.inventory.documents[0].supplierPayments).toHaveLength(1);
    expect(fundsBalanceMinor(saved.payload, 'a')).toBe(20000);
    expect(paySupplierWithFunds(saved.payload, 'admin', command()).replay).toBe(true);
    expect(() => paySupplierWithFunds(saved.payload, 'admin', { ...command(), funds: { ...command().funds, splits: [{ accountId: 'a', amountMinor: 9999 }] } })).toThrow();
    const request = verification(saved.payload);
    expect(() => reconcileFundsHistory(saved.payload, 'admin', { ...request, verificationAttachments: [] })).toThrow('凭证');
    expect(() => reconcileFundsHistory(saved.payload, 'admin', { ...request, splits: [{ accountId: 'other', amountMinor: 10000 }] })).toThrow();
    expect(() => reconcileFundsHistory(saved.payload, 'admin', { ...request, splits: [{ accountId: 'a', amountMinor: 9999 }] })).toThrow();
    const verified = reconcileFundsHistory(saved.payload, 'admin', request);
    expect(fundsBalanceMinor(verified.payload, 'a')).toBe(10000);
    expect(verified.payload.funds.events[0].verificationReason).toBe('核对付款凭证');
    expect(reconcileFundsHistory(verified.payload, 'admin', request).replay).toBe(true);
    expect(paySupplierWithFunds(verified.payload, 'admin', command()).replay).toBe(true);
    expect(verified.payload.funds.entries).toHaveLength(1);
  });
  it('rejects invalid allocations without mutation and defers balance changes until verification', () => {
    const initial = fixture();
    const before = structuredClone(initial);
    expect(() => paySupplierWithFunds(initial, 'admin', { ...command(), funds: { version: 1, splits: [{ accountId: 'a', amountMinor: 9999 }] } })).toThrow();
    initial.funds.accounts[0].openingBalanceMinor = 0;
    const pending = paySupplierWithFunds(initial, 'admin', command()).payload;
    expect(fundsBalanceMinor(pending, 'a')).toBe(0);
    expect(() => reconcileFundsHistory(pending, 'admin', verification(pending))).toThrow();
    expect(pending.funds.entries).toHaveLength(0);
    initial.funds.accounts[0].openingBalanceMinor = 20000;
    expect(initial).toEqual(before);
  });
  it('rejects approval submissions, noncash methods, stale versions and malformed requests', () => {
    const initial = fixture();
    const before = structuredClone(initial);
    expect(() => paySupplierWithFunds({ ...initial, inventory: { ...initial.inventory, financeWorkflow: { enabled: true } } }, 'admin', command())).toThrow('审批付款');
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
    expect(fundsBalanceMinor(saved.payload, 'a')).toBe(20000);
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
    expect(() => inventoryFundsCommand(saved.payload, 'admin', command())).toThrow('历史资金核实');
  });
  it('protects posted payment evidence from delete, attachment edits and bypass retries', () => {
    const pending = inventoryFundsCommand(fixture(), 'admin', command());
    const saved = { ...pending, payload: reconcileFundsHistory(pending.payload, 'admin', verification(pending.payload)).payload };
    const before = structuredClone(saved.payload);
    const version = saved.result.version;
    expect(() => inventoryFundsCommand(saved.payload, 'admin', { type: 'supplierPayment.delete', operationId: 'delete', data: { id: 'purchase', version, paymentId: 'payment' } })).toThrow('先撤销核实');
    expect(() => inventoryFundsCommand(saved.payload, 'admin', { type: 'supplierPayment.attach', operationId: 'attach', data: { id: 'purchase', version, paymentId: 'payment', attachments: [{ id: 'upload-b123.png', name: 'extra', url: '/uploads/upload-b123.png' }] } })).toThrow('先撤销核实');
    const { funds: _funds, ...legacy } = command();
    expect(() => inventoryFundsCommand(saved.payload, 'admin', legacy)).toThrow('原资金请求');
    expect(() => inventoryFundsCommand(saved.payload, 'admin', { ...command(), type: 'refund.save' })).toThrow('操作ID');
    expect(saved.payload).toEqual(before);
  });
});
