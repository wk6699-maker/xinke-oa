import { describe, expect, it } from 'vitest';
import { customerRefundView, inventoryCommand } from '../../server/inventory.mjs';
import { inventoryFundsCommand } from '../../server/inventory-funds-command.mjs';
import { fundsHistoryView, reconcileFundsHistory } from '../../server/funds-history.mjs';
import { updatePermissionSelection, type PermissionHierarchy } from '../../src/services/permissions';

function fixture() {
  let state: any = { users: [{ id: 'admin', role: '管理员' }], clients: [{ id: 'client', company: '退款客户' }], records: [], costs: [], payments: [] };
  const run = (type: string, data: any, user = 'admin', operationId = crypto.randomUUID()) => {
    const result = inventoryCommand(state, user, { type, data, operationId });
    state = result.payload;
    return result.result;
  };
  const confirm = (data: any) => { const draft = run('document.save', { date: '2026-11-15', ...data }); return run('document.confirm', { id: draft.id, version: draft.version }); };
  const product = run('product.save', { name: '退款测试商品', unit: '台' });
  confirm({ kind: 'opening', lines: [{ productId: product.id, quantity: '1', unitPrice: '100' }] });
  const sale = confirm({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '经理', lines: [{ productId: product.id, quantity: '1', unitPrice: '150', paymentStatus: 'paid', paymentMethod: '现金' }] });
  const returned = confirm({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: product.id, quantity: '1' }] });
  state.users.push({ id: 'finance', role: '财务', permissionGroupId: 'finance' });
  state.permissionGroups = [{ id: 'finance', permissions: ['customerRefunds', 'customerRefundCreate', 'customerRefundEdit', 'customerRefundDelete'] }];
  const values = { sourceId: returned.id, clientId: 'client', docId: sale.feeDocId, amount: '40', date: '2026-11-15', method: '现金', attachments: [{ id: 'upload-1234-abcd.txt', name: 'refund.txt', url: '/uploads/upload-1234-abcd.txt' }] };
  return { run, values, state: () => state, view: () => customerRefundView(state, 'finance') };
}

describe('客户退款管理', () => {
  it('新增和修改退款必须保留有效附件，失败不改变账目', () => {
    const f = fixture();
    const before = structuredClone(f.state());
    expect(() => f.run('refund.save', { ...f.values, attachments: [] })).toThrow('请上传退款附件');
    expect(f.state()).toEqual(before);
    const attachments = [{ id: 'upload-1234-abcd.txt', name: 'refund.txt', url: '/uploads/upload-1234-abcd.txt' }];
    const saved = f.run('refund.save', { ...f.values, attachments });
    const original = structuredClone(f.state());
    for (const files of [undefined, [], [{ ...attachments[0], url: '/invalid' }]]) {
      expect(() => f.run('refund.edit', { ...f.values, id: saved.id, version: 1, attachments: files })).toThrow('附件');
      expect(f.state()).toEqual(original);
    }
  });
  it('历史退款未指定账户时核实也必须上传凭证', () => {
    const f = fixture();
    const refund = f.run('refund.save', { ...f.values, attachments: [{ id: 'upload-1234-abcd.txt', name: 'refund.txt', url: '/uploads/upload-1234-abcd.txt' }] });
    f.state().users[0].status = '正常';
    f.state().funds = { schemaVersion: 1, version: 1, accounts: [{ id: 'cash', name: '现金', kind: 'cash', enabled: true, version: 1, openingDate: '2026-01-01', openingBalanceMinor: 100000, grants: [] }], events: [], entries: [], audit: [], operations: {} };
    const item = fundsHistoryView(f.state(), 'admin').pending.find(row => row.sourceId === `refund:${refund.id}`);
    const request = { type: 'funds.reconcile', operationId: crypto.randomUUID(), version: 1, sourceVersion: 1, key: item.key, fingerprint: item.fingerprint, reason: '退款核实', splits: [{ accountId: 'cash', amountMinor: 4000 }] };
    const before = structuredClone(f.state());
    expect(() => reconcileFundsHistory(f.state(), 'admin', request)).toThrow('请上传核实凭证附件');
    expect(f.state()).toEqual(before);
    const verificationAttachments = [{ id: 'proof', name: 'proof.txt', url: '/uploads/proof' }];
    const verified = reconcileFundsHistory(f.state(), 'admin', { ...request, verificationAttachments });
    expect(verified.payload.funds.events.at(-1).verificationAttachments).toEqual(verificationAttachments);
  });
  it('保存账户后只提交待核实，编辑保留账户，人工核实才记流水', () => {
    const f = fixture();
    f.state().users[0].status = '正常';
    f.state().funds = { schemaVersion: 1, version: 1, accounts: [{ id: 'cash', name: '退款现金账户', kind: 'cash', enabled: true, version: 1, openingDate: '2026-01-01', openingBalanceMinor: 100000, grants: [] }], events: [], entries: [], audit: [], operations: {} };
    const command = { type: 'refund.save', data: { ...f.values, accountId: 'cash' }, operationId: crypto.randomUUID() };
    const saved = inventoryFundsCommand(f.state(), 'admin', command);
    expect(saved.result.accountId).toBe('cash');
    expect(saved.payload.funds.entries).toEqual([]);
    const pending = fundsHistoryView(saved.payload, 'admin').pending.find(item => item.sourceType === 'customerRefund');
    expect(pending).toMatchObject({ status: 'pending', amountMinor: 4000, accountIds: ['cash'] });
    expect(inventoryFundsCommand(saved.payload, 'admin', command).replay).toBe(true);
    const edited = inventoryFundsCommand(saved.payload, 'admin', { type: 'refund.edit', data: { ...command.data, id: saved.result.id, version: 1, amount: '50' }, operationId: crypto.randomUUID() });
    expect(edited.result).toMatchObject({ accountId: 'cash', amount: 50 });
    const item = fundsHistoryView(edited.payload, 'admin').pending.find(item => item.sourceType === 'customerRefund');
    const verify = { type: 'funds.reconcile', operationId: crypto.randomUUID(), version: edited.payload.funds.version, sourceVersion: 1, key: item.key, fingerprint: item.fingerprint, reason: '核对退款凭证', splits: [{ accountId: 'cash', amountMinor: 5000 }] };
    expect(() => reconcileFundsHistory(edited.payload, 'admin', verify)).toThrow('凭证');
    const verified = reconcileFundsHistory(edited.payload, 'admin', { ...verify, verificationAttachments: [{ id: 'proof', name: 'proof.txt', url: '/uploads/proof' }] });
    expect(verified.payload.funds.entries).toHaveLength(1);
    expect(fundsHistoryView(verified.payload, 'admin').verified.some(row => row.sourceId === item.sourceId)).toBe(true);
    expect(() => inventoryFundsCommand(verified.payload, 'admin', { type: 'refund.delete', data: { id: saved.result.id, version: 2 }, operationId: crypto.randomUUID() })).toThrow('不可直接修改或删除');
  });
  it('以真实资金来源标记已入账退款，不凭金额或状态推断', () => {
    const f = fixture();
    const refund = f.run('refund.save', f.values, 'finance');
    expect(f.view().refunds[0].fundsPosted).toBe(false);
    f.state().funds = { events: [{ sourceType: 'supplierRefund', sourceId: `refund:${refund.id}` }] };
    expect(f.view().refunds[0].fundsPosted).toBe(false);
    f.state().funds.events.push({ sourceType: 'customerRefund', sourceId: `refund:${refund.id}` });
    expect(f.view().refunds[0].fundsPosted).toBe(true);
  });
  it('取消最后一个操作权限时仍保留查看权限', () => {
    const hierarchy: PermissionHierarchy = { clientSubPermissions: [], feeSubPermissions: [], paymentSubPermissions: [], costSubPermissions: [], infoSubPermissions: [], companyExpensePermissions: [], dailyExpenseSubPermissions: [], companyInfoSubPermissions: [] };
    expect(updatePermissionSelection([], 'customerRefundEdit', true, hierarchy)).toEqual(expect.arrayContaining(['financial', 'customerRefunds', 'customerRefundEdit']));
    expect(updatePermissionSelection(['financial', 'customerRefunds', 'customerRefundEdit'], 'customerRefundEdit', false, hierarchy)).toEqual(['financial', 'customerRefunds']);
  });
  it('财务无需库存权限即可分批退款、修改和删除，同步客户账目', () => {
    const f = fixture();
    expect(f.view().documents[0]).toMatchObject({ refundable: 150, refunded: 0 });
    expect(f.view()).not.toHaveProperty('products');
    const first = f.run('refund.save', f.values, 'finance');
    expect(f.view().documents[0]).toMatchObject({ refundable: 110, refunded: 40, refundStatus: 'partial' });
    const second = f.run('refund.save', { ...f.values, amount: '110' }, 'finance');
    expect(f.view().documents[0]).toMatchObject({ refundable: 0, refunded: 150, refundStatus: 'refunded' });
    const edited = f.run('refund.edit', { ...f.values, id: first.id, version: 1, amount: '20' }, 'finance');
    expect(edited.version).toBe(2);
    expect(f.view().documents[0]).toMatchObject({ refundable: 20, refunded: 130 });
    expect(f.state().payments.filter((item: any) => item.inventoryRefund).reduce((sum: number, item: any) => sum + item.amount, 0)).toBe(-130);
    expect(() => f.run('refund.delete', { id: first.id, version: 1 }, 'finance')).toThrow('退款记录已变更');
    f.run('refund.delete', { id: first.id, version: 2 }, 'finance');
    f.run('refund.delete', { id: second.id, version: 1 }, 'finance');
    expect(f.view().refunds).toHaveLength(0);
    expect(f.view().documents[0]).toMatchObject({ refundable: 150, refunded: 0 });
    expect(f.state().payments.filter((item: any) => item.inventoryRefund)).toHaveLength(0);
  });

  it('禁止超额退款，失败不修改账目，重复请求不重复入账', () => {
    const f = fixture();
    const operationId = crypto.randomUUID();
    const refund = f.run('refund.save', f.values, 'finance', operationId);
    expect(f.run('refund.save', f.values, 'finance', operationId).id).toBe(refund.id);
    expect(() => f.run('refund.save', { ...f.values, amount: '111' }, 'finance')).toThrow('退款金额超过可退余额');
    expect(() => f.run('refund.edit', { ...f.values, id: refund.id, version: 1, amount: '151' }, 'finance')).toThrow('退款金额超过可退余额');
    expect(f.view().documents[0]).toMatchObject({ refundable: 110, refunded: 40 });
    expect(f.view().refunds).toHaveLength(1);
  });

  it('查看、新增、修改、删除权限独立验证，撤权后不能重放写入', () => {
    const f = fixture();
    const operationId = crypto.randomUUID();
    const refund = f.run('refund.save', f.values, 'finance', operationId);
    f.state().permissionGroups[0].permissions = ['customerRefunds'];
    expect(f.view().permissions).toEqual(['customerRefunds']);
    expect(() => f.run('refund.save', f.values, 'finance', operationId)).toThrow('FORBIDDEN');
    expect(() => f.run('refund.edit', { ...f.values, id: refund.id, version: 1 }, 'finance')).toThrow('FORBIDDEN');
    expect(() => f.run('refund.delete', { id: refund.id, version: 1 }, 'finance')).toThrow('FORBIDDEN');
    f.state().permissionGroups[0].permissions = [];
    expect(() => f.view()).toThrow('FORBIDDEN');
  });
});
