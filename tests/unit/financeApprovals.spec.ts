import { describe, expect, it } from 'vitest';
import { inventoryCommand, inventoryView, customerRefundView, protectInventorySync } from '../../server/inventory.mjs';
import { financeApprovalView } from '../../server/finance-approvals.mjs';
import { permits } from '../../server/inventory.mjs';

const attachments = [{ id: 'upload-1234-abcd.png', name: 'proof.png', url: '/uploads/upload-1234-abcd.png' }];
function fixture() {
  const base = ['financeApprovalView', 'inventory', 'inventoryCost', 'inventoryRefund', 'supplierPurchaseView', 'supplierPaymentCreate', 'customerRefunds', 'customerRefundCreate'];
  let state = { users: ['maker', 'reviewer', 'approver', 'cashier'].map(id => ({ id, role: '操作员', permissionGroupId: id })).concat([{ id: 'admin', role: '管理员', permissionGroupId: '' }]), permissionGroups: [
    { id: 'maker', permissions: [...base, 'financeApprovalRequest'] },
    { id: 'reviewer', permissions: [...base, 'financeApprovalReview'] },
    { id: 'approver', permissions: [...base, 'financeApprovalApprove'] },
    { id: 'cashier', permissions: [...base, 'financeApprovalPay'] },
  ], suppliers: [], records: [], payments: [], costs: [] };
  const run = (userId, type, data = {}, operationId = crypto.randomUUID()) => {
    const response = inventoryCommand(state, userId, { type, data, operationId });
    state = response.payload; return response;
  };
  const product = run('admin', 'product.save', { name: '商品', unit: '台' }).result;
  const supplier = run('admin', 'supplier.save', { name: '供应商' }).result;
  const draft = run('admin', 'document.save', { kind: 'purchase', supplierId: supplier.id, date: '2026-11-15', lines: [{ productId: product.id, quantity: '1', unitPrice: '100', supplierPaymentStatus: 'onAccount' }] }).result;
  const purchase = run('admin', 'document.confirm', { id: draft.id, version: draft.version }).result;
  const payment = { id: purchase.id, version: purchase.version, amount: '60', date: '2026-11-15', method: '转账', attachments };
  run('admin', 'approval.enable');
  const submit = () => run('maker', 'supplierPayment.add', payment).result;
  const advance = item => {
    item = run('reviewer', 'approval.review', { id: item.id, version: item.version, pass: true }).result;
    return run('approver', 'approval.approve', { id: item.id, version: item.version, pass: true }).result;
  };
  return { run, submit, advance, purchase, payment, get state() { return state; } };
}
describe('付款审批后端约束', () => {
  it('执行付款不能夹带更正金额，失败保留原审批且不记付款', () => {
    const f = fixture();
    const approved = f.advance(f.submit());
    const before = structuredClone(f.state);
    for (const override of [{ amount: '70' }, { amountMinor: 7000 }, { amount: undefined }]) {
      expect(() => f.run('cashier', 'approval.pay', {
        id: approved.id, version: approved.version, date: '2026-11-15', method: '转账', attachments, ...override,
      })).toThrow('金额更正须重新审批');
      expect(f.state).toEqual(before);
    }
    f.run('cashier', 'approval.pay', { id: approved.id, version: approved.version, date: '2026-11-15', method: '转账', attachments });
    expect(f.state.inventory.documents[0].supplierPaidAmount).toBe(60);
  });
  it('仅管理员可关闭，无待办时恢复直接付款并保留历史，支持重放和重新启用', () => {
    const f = fixture();
    const item = f.submit();
    f.run('maker', 'approval.cancel', { id: item.id, version: item.version });
    const history = structuredClone(f.state.inventory.financeApprovals);
    expect(() => f.run('maker', 'approval.disable')).toThrow('FORBIDDEN');
    f.run('admin', 'approval.disable', {}, 'disable-once');
    expect(f.run('admin', 'approval.disable', {}, 'disable-once').replay).toBe(true);
    expect(f.state.inventory.financeWorkflow).toMatchObject({ enabled: false, disabledBy: 'admin' });
    expect(f.state.inventory.financeWorkflow.history.map(item => item.enabled)).toEqual([true, false]);
    expect(f.state.inventory.financeApprovals).toEqual(history);
    f.run('maker', 'supplierPayment.add', f.payment);
    expect(f.state.inventory.documents[0].supplierPaidAmount).toBe(60);
    f.run('admin', 'approval.enable');
    expect(f.state.inventory.financeWorkflow.enabled).toBe(true);
    expect(f.state.inventory.financeApprovals).toEqual(history);
  });
  it('审核、审批和待付款阶段均禁止关闭，失败不改变开关', () => {
    const f = fixture(); let item = f.submit();
    const blocked = () => {
      expect(() => f.run('admin', 'approval.disable')).toThrow('未完成');
      expect(f.state.inventory.financeWorkflow.enabled).toBe(true);
    };
    blocked();
    item = f.run('reviewer', 'approval.review', { id: item.id, version: item.version, pass: true }).result;
    blocked();
    f.run('approver', 'approval.approve', { id: item.id, version: item.version, pass: true });
    blocked();
  });
  it('客户退款审批完成后才同步负回款，通用同步不能改写退款账目', () => {
    const f = fixture();
    f.state.clients = [{ id: 'client', company: '退款客户' }];
    const confirm = data => {
      const draft = f.run('admin', 'document.save', { date: '2026-11-15', ...data }).result;
      return f.run('admin', 'document.confirm', { id: draft.id, version: draft.version }).result;
    };
    const productId = f.purchase.lines[0].productId;
    const sale = confirm({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '经理', lines: [{ productId, quantity: '1', unitPrice: '150', paymentStatus: 'paid', paymentMethod: '现金' }] });
    const returned = confirm({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId, quantity: '1' }] });
    const submitted = f.run('maker', 'refund.save', { sourceId: returned.id, clientId: 'client', docId: sale.feeDocId, amount: '40', date: '2026-11-15', method: '现金', attachments }).result;
    expect(customerRefundView(f.state, 'maker').documents[0].refunded).toBe(0);
    const approved = f.advance(submitted);
    f.run('cashier', 'approval.pay', { id: approved.id, version: approved.version, date: '2026-11-15', method: '现金', attachments });
    expect(customerRefundView(f.state, 'maker').documents[0].refunded).toBe(40);
    const unchanged = structuredClone(f.state);
    unchanged.payments.reverse();
    expect(() => protectInventorySync(f.state, unchanged, 'admin')).not.toThrow();
    const modified = structuredClone(f.state);
    modified.payments.find(item => item.inventoryRefund).amount = -1;
    expect(() => protectInventorySync(f.state, modified, 'admin')).toThrow('审批退款');
  });
  it('申请、审核、审批不记账，出纳付款后只记一笔且幂等', () => {
    const f = fixture(); const submitted = f.submit();
    expect(f.state.inventory.documents[0].supplierPaidAmount || 0).toBe(0);
    const approved = f.advance(submitted);
    expect(f.state.inventory.documents[0].supplierPayments || []).toHaveLength(0);
    const values = { id: approved.id, version: approved.version, date: '2026-11-15', method: '转账', attachments };
    expect(f.run('cashier', 'approval.pay', values, 'pay-once').result.status).toBe('paid');
    expect(f.run('cashier', 'approval.pay', values, 'pay-once').replay).toBe(true);
    expect(f.state.inventory.documents[0]).toMatchObject({ supplierPaidAmount: 60 });
    expect(f.state.inventory.documents[0].supplierPayments).toHaveLength(1);
    expect(() => f.run('cashier', 'approval.pay', values)).toThrow('版本');
  });
  it('阻止越权、自审、同人审批和自行付款，包括管理员', () => {
    const f = fixture(); const item = f.submit();
    expect(() => f.run('maker', 'approval.review', { id: item.id, version: 1, pass: true })).toThrow('FORBIDDEN');
    const own = f.run('admin', 'approval.review', { id: item.id, version: 1, pass: true }).result;
    expect(() => f.run('admin', 'approval.approve', { id: own.id, version: own.version, pass: true })).toThrow('不同操作员');
    const approved = f.run('approver', 'approval.approve', { id: own.id, version: own.version, pass: true }).result;
    expect(() => f.run('admin', 'approval.pay', { id: approved.id, version: approved.version, date: '2026-11-15', method: '转账', attachments })).toThrow('分离');
  });
  it('同单不能重复申请，驳回须有原因，撤回后允许重新申请', () => {
    const f = fixture(); const item = f.submit();
    expect(() => f.submit()).toThrow('待处理');
    expect(() => f.run('reviewer', 'approval.review', { id: item.id, version: 1, pass: false })).toThrow('原因');
    const rejected = f.run('reviewer', 'approval.review', { id: item.id, version: 1, pass: false, note: '附件不完整' }).result;
    expect(rejected.history[0]).toMatchObject({ note: '附件不完整', status: 'rejected', by: 'reviewer' });
    const resubmitted = f.submit();
    f.run('maker', 'approval.cancel', { id: resubmitted.id, version: resubmitted.version });
    expect(f.submit().status).toBe('review');
  });
  it('付款必须有凭证，且重新校验原单状态和剩余应付', () => {
    const f = fixture(); const item = f.advance(f.submit());
    expect(() => f.run('cashier', 'approval.pay', { id: item.id, version: item.version, date: '2026-11-15', method: '转账', attachments: [] })).toThrow('凭证');
    f.state.inventory.documents[0].supplierPaidAmount = 90;
    expect(() => f.run('cashier', 'approval.pay', { id: item.id, version: item.version, date: '2026-11-15', method: '转账', attachments })).toThrow('不能超过未付款');
    expect(f.state.inventory.financeApprovals[0].status).toBe('approved');
    f.state.inventory.documents[0].status = 'reversed';
    expect(() => f.run('cashier', 'approval.pay', { id: item.id, version: item.version, date: '2026-11-15', method: '转账', attachments })).toThrow('失效');
  });
  it('审批列表独立授权，原库存接口不泄露申请，付款禁止覆盖和删除', () => {
    const f = fixture(); f.submit();
    expect(financeApprovalView(f.state, 'reviewer', permits).requests).toHaveLength(1);
    expect(() => financeApprovalView(f.state, 'missing', permits)).toThrow('FORBIDDEN');
    expect(inventoryView(f.state, 'maker').financeApprovals).toBeUndefined();
    for (const type of ['supplierPayment.save', 'supplierPayment.delete', 'refund.edit', 'refund.delete', 'refund.cancel']) expect(() => f.run('admin', type)).toThrow('不能直接');
  });
  it('未经授权不能启用，审批开启后采购不能以已付款绕过', () => {
    const f = fixture();
    expect(() => f.run('maker', 'approval.enable')).toThrow('FORBIDDEN');
    const draft = f.run('admin', 'document.save', { kind: 'purchase', supplierId: f.purchase.supplierId, date: '2026-11-15', lines: [{ productId: f.purchase.lines[0].productId, quantity: '1', unitPrice: '100', supplierPaymentStatus: 'paid' }] }).result;
    expect(() => f.run('admin', 'document.confirm', { id: draft.id, version: draft.version })).toThrow('先挂账');
  });
});
