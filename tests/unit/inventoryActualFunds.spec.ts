import { describe, expect, it } from 'vitest';
import { inventoryFundsCommand } from '../../server/inventory-funds-command.mjs';
import { fundsBalanceMinor, reallocateFundsEvent } from '../../server/funds-ledger.mjs';
import { supplierPaymentCorrection } from '../../server/supplier-payment-correction.mjs';
import { previewFundsHistory, protectReconciledFundsHistory, reconcileFundsHistory } from '../../server/funds-history.mjs';
import { assignRecordNumbers } from '../../server/record-numbering.mjs';

const proof = [{ id: 'upload-1234-abcd.png', name: 'proof.png', url: '/uploads/upload-1234-abcd.png' }];
function fixture() {
  let state: any = {
    users: ['maker', 'reviewer', 'approver', 'cashier', 'admin'].map(id => ({ id, role: '管理员', status: '正常' })),
    suppliers: [], records: [], payments: [], costs: [],
    funds: { schemaVersion: 1, version: 1, accounts: [{ id: 'cash', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 20000, grants: [] }], entries: [], audit: [], operations: {} },
  };
  const run = (type: string, data: any = {}, user = 'admin', operationId = crypto.randomUUID(), funds?: any) => {
    const command = { type, data, operationId, ...(funds ? { funds } : {}) };
    const result = inventoryFundsCommand(state, user, command);
    state = result.payload;
    return result;
  };
  const product = run('product.save', { name: 'Product', unit: 'unit' }).result;
  const supplier = run('supplier.save', { name: 'Supplier' }).result;
  const confirm = (data: any) => {
    const draft = run('document.save', { date: '2026-11-15', ...data }).result;
    return run('document.confirm', { id: draft.id, version: draft.version }).result;
  };
  const purchase = confirm({ kind: 'purchase', supplierId: supplier.id, lines: [{ productId: product.id, quantity: '1', unitPrice: '100', supplierPaymentStatus: 'onAccount' }] });
  const approve = (item: any) => {
    item = run('approval.review', { id: item.id, version: item.version, pass: true }, 'reviewer').result;
    return run('approval.approve', { id: item.id, version: item.version, pass: true }, 'approver').result;
  };
  const verifySupplier = () => {
    const item = previewFundsHistory(state).pending.find(item => item.sourceType === 'supplierPayment')!;
    state = reconcileFundsHistory(state, 'admin', { type: 'funds.reconcile', operationId: crypto.randomUUID(), version: state.funds.version, sourceVersion: 1, key: item.key, fingerprint: item.fingerprint, reason: '核对付款凭证', verificationAttachments: proof, splits: [{ accountId: 'cash', amountMinor: item.amountMinor }] }).payload;
  };
  return { run, confirm, approve, verifySupplier, purchase, product, get state() { return state; } };
}
const funds = (amountMinor = 6000) => ({ version: 1, splits: [{ accountId: 'cash', amountMinor }] });

for (const supplier of [false, true]) it(`atomically corrects ${supplier ? 'supplier' : 'customer'} refunds after four-role approval`, () => {
  const f = fixture();
  let returned: any;
  let sale: any;
  if (supplier) {
    f.run('supplierPayment.add', { id: f.purchase.id, version: f.purchase.version, amount: '100', date: '2026-11-15', method: '现金', attachments: proof });
    returned = f.confirm({ kind: 'supplierReturn', sourceId: f.purchase.id, supplierId: f.purchase.supplierId, lines: [{ productId: f.product.id, quantity: '1', unitPrice: '100' }] });
  } else {
    f.state.clients = [{ id: 'client', company: 'Client' }];
    sale = f.confirm({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: 'Manager', lines: [{ productId: f.product.id, quantity: '1', unitPrice: '150', paymentStatus: 'paid', paymentMethod: '现金' }] });
    returned = f.confirm({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: f.product.id, quantity: '1' }] });
  }
  f.run(supplier ? 'supplierRefund.save' : 'refund.save', { ...(supplier ? { id: returned.id } : { sourceId: returned.id, clientId: 'client', docId: sale.feeDocId }), amount: '60', date: '2026-11-15', method: '现金', attachments: proof }, 'maker', 'initial-refund', funds());
  let state = f.state;
  const run = (type: string, data: any, user: string, allocation?: any, operationId = crypto.randomUUID()) => {
    const command = { type, data, operationId, ...(allocation ? { funds: allocation } : {}) };
    const result = supplierPaymentCorrection(state, user, command);
    state = result.payload;
    return { ...result, command };
  };
  const approve = (amountMinor: number) => {
    let item = run('correction.request', { eventId: state.funds.events[0].id, eventVersion: 1, amountMinor, reason: 'Verify refund' }, 'maker').result;
    item = run('correction.review', { id: item.id, version: item.version, pass: true }, 'reviewer').result;
    return run('correction.approve', { id: item.id, version: item.version, pass: true }, 'approver').result;
  };
  const original = structuredClone(state);
  const over = approve(supplier ? 10001 : 15001);
  const beforeFailure = structuredClone(state);
  expect(() => run('correction.execute', { id: over.id, version: over.version }, 'cashier', { version: 2, splits: [{ accountId: 'cash', amountMinor: supplier ? 10001 : 15001 }] })).toThrow('超过');
  expect(state).toEqual(beforeFailure);
  run('correction.cancel', { id: over.id, version: over.version }, 'maker');
  const item = approve(7000);
  expect(state.inventory.refunds).toEqual(original.inventory.refunds);
  expect(state.funds).toEqual(original.funds);
  expect(() => run('correction.execute', { id: item.id, version: item.version }, 'maker', { version: 2, splits: [{ accountId: 'cash', amountMinor: 7000 }] })).toThrow('分离');
  const execution = run('correction.execute', { id: item.id, version: item.version }, 'cashier', { version: 2, splits: [{ accountId: 'cash', amountMinor: 7000 }] });
  expect(state.inventory.refunds).toHaveLength(1);
  expect(state.inventory.refunds[0].amount).toBe(70);
  expect(fundsBalanceMinor(state, 'cash')).toBe(supplier ? 27000 : 13000);
  expect(state.funds.events).toHaveLength(3);
  if (supplier) {
    expect(state.inventory.documents.find((doc: any) => doc.id === returned.id).received).toBe(70);
    expect(state.inventory.profitLoss.at(-1)).toMatchObject({ event: 'refundCorrection', amount: 0, createdBy: 'cashier' });
  } else {
    expect(state.payments.filter((payment: any) => payment.inventoryRefund)).toHaveLength(1);
    expect(state.payments.find((payment: any) => payment.inventoryRefund).amount).toBe(-70);
  }
  expect(supplierPaymentCorrection(state, 'cashier', execution.command).replay).toBe(true);
});

describe('inventory actual funds boundary', () => {
  it('keeps posted refund evidence valid after server record numbering without allowing deletion', () => {
    const f = fixture();
    f.run('supplierPayment.add', { id: f.purchase.id, version: f.purchase.version, amount: '100', date: '2026-11-15', method: '现金', attachments: proof });
    const returned = f.confirm({ kind: 'supplierReturn', sourceId: f.purchase.id, supplierId: f.purchase.supplierId, lines: [{ productId: f.product.id, quantity: '1', unitPrice: '100' }] });
    const before = structuredClone(f.state);
    f.run('supplierRefund.save', { id: returned.id, amount: '60', date: '2026-11-15', method: '现金', attachments: proof }, 'maker', 'numbered-refund', funds());
    assignRecordNumbers(before, f.state);
    expect(() => protectReconciledFundsHistory(f.state, structuredClone(f.state))).not.toThrow();
    const deleted = structuredClone(f.state);
    deleted.inventory.refunds = [];
    expect(() => protectReconciledFundsHistory(f.state, deleted)).toThrow('受控更正');
    const changed = structuredClone(f.state);
    changed.inventory.refunds[0].amount = 61;
    expect(() => protectReconciledFundsHistory(f.state, changed)).toThrow('受控更正');
  });
  it('does not post funds twice when paid procurement becomes a linked customer cost', () => {
    const f = fixture();
    f.run('supplierPayment.add', { id: f.purchase.id, version: f.purchase.version, amount: '100', date: '2026-11-15', method: '现金', attachments: proof }, 'maker', 'paid-procurement', funds(10000));
    f.verifySupplier();
    const paidFunds = structuredClone(f.state.funds);
    f.state.clients = [{ id: 'client', company: 'Client' }];
    f.state.records = [{ id: 'fee', docId: 'fee-doc', clientId: 'client', fee: 150, paid: 0 }];
    const dispatch = f.confirm({ kind: 'dispatch', mode: 'linked', clientId: 'client', feeDocId: 'fee-doc', lines: [{ productId: f.product.id, quantity: '1' }] });
    expect(f.state.costs).toHaveLength(1);
    expect(f.state.costs[0]).toMatchObject({ sourceId: dispatch.id, amount: 100, costType: '商品出库' });
    expect(f.state.funds).toEqual(paidFunds);
    expect(fundsBalanceMinor(f.state, 'cash')).toBe(10000);
    expect(previewFundsHistory(f.state).pending).toEqual([]);
    expect(previewFundsHistory(JSON.parse(JSON.stringify(f.state))).pending).toEqual([]);
  });
  it('allows withdrawing a stale proposal after account correction without changing funds', () => {
    const f = fixture();
    f.run('supplierPayment.add', { id: f.purchase.id, version: f.purchase.version, amount: '60', date: '2026-11-15', method: '现金', attachments: proof }, 'maker', 'payment-before-correction', funds());
    f.verifySupplier();
    const event = f.state.funds.events[0];
    const requested = supplierPaymentCorrection(f.state, 'maker', { type: 'correction.request', operationId: 'stale-proposal', data: { eventId: event.id, eventVersion: event.version, amountMinor: 7000, reason: 'Verify amount' } });
    requested.payload.funds.accounts.push({ ...requested.payload.funds.accounts[0], id: 'other-cash' });
    const corrected = reallocateFundsEvent(requested.payload, 'admin', { type: 'funds.event.reallocate', operationId: 'correct-account-first', version: requested.payload.funds.version, eventId: event.id, eventVersion: event.version, reason: 'Account verified', splits: [{ accountId: 'other-cash', amountMinor: 6000 }] });
    const cancelled = supplierPaymentCorrection(corrected.payload, 'maker', { type: 'correction.cancel', operationId: 'withdraw-stale', data: { id: 'stale-proposal', version: 1 } });
    expect(cancelled.result.status).toBe('cancelled');
    expect(cancelled.payload.funds).toEqual(corrected.payload.funds);
    expect(cancelled.payload.inventory.documents).toEqual(corrected.payload.inventory.documents);
    expect(() => supplierPaymentCorrection(corrected.payload, 'reviewer', { type: 'correction.cancel', operationId: 'withdraw-other', data: { id: 'stale-proposal', version: 1 } })).toThrow('自己');
  });
  it('reapproves changed supplier amounts without mutating original payment until atomic execution', () => {
    const f = fixture();
    f.run('approval.enable');
    const approved = f.approve(f.run('supplierPayment.add', { id: f.purchase.id, version: f.purchase.version, amount: '60', date: '2026-11-15', method: '现金', attachments: proof }, 'maker').result);
    f.run('approval.pay', { id: approved.id, version: approved.version, date: '2026-11-15', method: '现金', attachments: proof }, 'cashier', 'initial-pay', funds());
    f.verifySupplier();
    const original = structuredClone(f.state);
    let state = f.state;
    const run = (type: string, data: any, user: string, operationId = crypto.randomUUID(), allocation?: any) => {
      const request = { type, operationId, data, ...(allocation ? { funds: allocation } : {}) };
      const executed = supplierPaymentCorrection(state, user, request);
      state = executed.payload;
      return { ...executed, request };
    };
    // Disabling new-payment approval must not allow corrections to bypass reapproval.
    state.inventory.financeWorkflow.enabled = false;
    let proposal = run('correction.request', { eventId: state.funds.events[0].id, eventVersion: 1, amountMinor: 7000, reason: '核对原付款' }, 'maker').result;
    expect(state.funds).toEqual(original.funds);
    expect(state.inventory.documents).toEqual(original.inventory.documents);
    expect(() => run('correction.request', { eventId: state.funds.events[0].id, eventVersion: 1, amountMinor: 8000, reason: '重复申请' }, 'maker')).toThrow('已有待处理');
    expect(() => run('correction.review', { id: proposal.id, version: proposal.version, pass: true }, 'maker')).toThrow('分离');
    proposal = run('correction.review', { id: proposal.id, version: proposal.version, pass: true }, 'reviewer').result;
    proposal = run('correction.approve', { id: proposal.id, version: proposal.version, pass: true }, 'approver').result;
    const beforeExecute = structuredClone(state);
    const data = { id: proposal.id, version: proposal.version };
    expect(() => run('correction.execute', { ...data, amountMinor: 8000 }, 'cashier')).toThrow('字段');
    expect(() => run('correction.execute', data, 'maker', 'invalid', { version: 3, splits: [{ accountId: 'cash', amountMinor: 7000 }] })).toThrow('分离');
    expect(() => run('correction.execute', data, 'cashier', 'invalid-split', { version: 3, splits: [{ accountId: 'cash', amountMinor: 6999 }] })).toThrow();
    expect(state).toEqual(beforeExecute);
    const overpaid = structuredClone(state);
    overpaid.inventory.financeApprovals[1].data.amountMinor = 11000;
    expect(() => supplierPaymentCorrection(overpaid, 'cashier', { type: 'correction.execute', operationId: 'overpay', data, funds: { version: 3, splits: [{ accountId: 'cash', amountMinor: 11000 }] } })).toThrow('超过采购应付');
    const executed = run('correction.execute', data, 'cashier', 'execute-correction', { version: 3, splits: [{ accountId: 'cash', amountMinor: 7000 }] });
    expect(state.inventory.documents[0].supplierPayments).toHaveLength(1);
    expect(state.inventory.documents[0].supplierPayments[0].amount).toBe(70);
    expect(state.inventory.documents[0].supplierPaidAmount).toBe(70);
    expect(state.inventory.financeApprovals[0]).toEqual(original.inventory.financeApprovals[0]);
    expect(state.funds.events).toHaveLength(3);
    expect(fundsBalanceMinor(state, 'cash')).toBe(13000);
    expect(supplierPaymentCorrection(state, 'cashier', executed.request).replay).toBe(true);
    expect(() => supplierPaymentCorrection(state, 'admin', executed.request)).toThrow('不同请求');
    const denied = structuredClone(state);
    denied.users.find((user: any) => user.id === 'cashier').status = '停用';
    expect(() => supplierPaymentCorrection(denied, 'cashier', executed.request)).toThrow('权限');
  });
  it('keeps approved supplier payment pending until verification and replays only the original request', () => {
    const f = fixture();
    f.run('approval.enable');
    const approved = f.approve(f.run('supplierPayment.add', { id: f.purchase.id, version: f.purchase.version, amount: '60', date: '2026-11-15', method: '现金', attachments: proof }, 'maker').result);
    expect(f.state.funds.entries).toHaveLength(0);
    const data = { id: approved.id, version: approved.version, date: '2026-11-15', method: '现金', attachments: proof };
    const before = structuredClone(f.state);
    expect(() => f.run('approval.pay', data, 'cashier', 'pay', funds(5999))).toThrow();
    expect(f.state).toEqual(before);
    f.run('approval.pay', data, 'cashier', 'pay', funds());
    expect(fundsBalanceMinor(f.state, 'cash')).toBe(20000);
    expect(f.state.funds.entries).toHaveLength(0);
    expect(f.state.inventory.documents[0].supplierPayments).toHaveLength(1);
    expect(f.run('approval.pay', data, 'cashier', 'pay', funds()).replay).toBe(true);
    expect(() => f.run('approval.pay', data, 'cashier', 'pay')).toThrow('原资金请求');
    expect(() => f.run('approval.pay', data, 'cashier', 'pay', funds(5900))).toThrow();
    f.verifySupplier();
    expect(fundsBalanceMinor(f.state, 'cash')).toBe(14000);
    expect(f.run('approval.pay', data, 'cashier', 'pay', funds()).replay).toBe(true);
  });

  it('customer refunds preserve one negative receipt mirror and immutable posted evidence', () => {
    const f = fixture();
    f.state.clients = [{ id: 'client', company: 'Client' }];
    const sale = f.confirm({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: 'Manager', lines: [{ productId: f.product.id, quantity: '1', unitPrice: '150', paymentStatus: 'paid', paymentMethod: '现金' }] });
    const returned = f.confirm({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: f.product.id, quantity: '1' }] });
    const data = { sourceId: returned.id, clientId: 'client', docId: sale.feeDocId, amount: '60', date: '2026-11-15', method: '现金', attachments: proof };
    const result = f.run('refund.save', data, 'admin', 'refund', funds());
    expect(fundsBalanceMinor(f.state, 'cash')).toBe(14000);
    expect(f.state.payments.filter((item: any) => item.inventoryRefund)).toHaveLength(1);
    expect(f.run('refund.save', data, 'admin', 'refund', funds()).replay).toBe(true);
    expect(() => f.run('refund.save', data, 'admin', 'refund')).toThrow('原资金请求');
    expect(() => f.run('refund.delete', { id: result.result.id, version: result.result.version })).toThrow('受控更正');
  });

  it('supplier refund is an income, never a payment or duplicate on replay', () => {
    const f = fixture();
    f.run('supplierPayment.add', { id: f.purchase.id, version: f.purchase.version, amount: '100', date: '2026-11-15', method: '现金', attachments: proof });
    const returned = f.confirm({ kind: 'supplierReturn', sourceId: f.purchase.id, supplierId: f.purchase.supplierId, lines: [{ productId: f.product.id, quantity: '1', unitPrice: '100' }] });
    const data = { id: returned.id, amount: '60', date: '2026-11-15', method: '现金', attachments: proof };
    const before = structuredClone(f.state);
    expect(() => f.run('supplierRefund.save', data, 'admin', 'supplier-refund', funds(5999))).toThrow();
    expect(f.state).toEqual(before);
    f.run('supplierRefund.save', data, 'admin', 'supplier-refund', funds());
    expect(fundsBalanceMinor(f.state, 'cash')).toBe(26000);
    expect(f.state.funds.events[0]).toMatchObject({ sourceType: 'supplierRefund', direction: 'in' });
    expect(f.run('supplierRefund.save', data, 'admin', 'supplier-refund', funds()).replay).toBe(true);
    expect(f.state.inventory.refunds).toHaveLength(1);
  });

  it('approval refund only posts at actual payment and rejects replay by another user', () => {
    const f = fixture();
    f.state.clients = [{ id: 'client', company: 'Client' }];
    const sale = f.confirm({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: 'Manager', lines: [{ productId: f.product.id, quantity: '1', unitPrice: '150', paymentStatus: 'paid', paymentMethod: '现金' }] });
    const returned = f.confirm({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: f.product.id, quantity: '1' }] });
    f.run('approval.enable');
    const approved = f.approve(f.run('refund.save', { sourceId: returned.id, clientId: 'client', docId: sale.feeDocId, amount: '60', date: '2026-11-15', method: '现金', attachments: proof }, 'maker').result);
    expect(f.state.funds.entries).toHaveLength(0);
    const data = { id: approved.id, version: approved.version, date: '2026-11-15', method: '现金', attachments: proof };
    f.state.funds.accounts[0].openingBalanceMinor = 100;
    const before = structuredClone(f.state);
    expect(() => f.run('approval.pay', data, 'cashier', 'refund-pay', funds())).toThrow('余额不足');
    expect(f.state).toEqual(before);
    f.state.funds.accounts[0].openingBalanceMinor = 20000;
    f.run('approval.pay', data, 'cashier', 'refund-pay', funds());
    expect(f.state.inventory.financeApprovals[0].status).toBe('paid');
    expect(f.state.payments.filter((item: any) => item.inventoryRefund)).toHaveLength(1);
    expect(fundsBalanceMinor(f.state, 'cash')).toBe(14000);
    expect(() => f.run('approval.pay', data, 'admin', 'refund-pay', funds())).toThrow();
  });
});
