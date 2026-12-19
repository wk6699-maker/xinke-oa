import { describe, expect, it } from 'vitest';
import { customerRefundView, inventoryCommand } from '../../server/inventory.mjs';
import { inventoryFundsCommand } from '../../server/inventory-funds-command.mjs';
import { fundsHistoryView, reconcileFundsHistory } from '../../server/funds-history.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';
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
  state.users[0].status = '正常';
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
  it('退款登记保存后直接入账，账户余额与流水立即变化，不再有待核实动作', () => {
    const f = fixture();
    f.state().funds = { schemaVersion: 1, version: 1, accounts: [{ id: 'cash', name: '退款现金账户', kind: 'cash', enabled: true, version: 1, openingDate: '2026-01-01', openingBalanceMinor: 100000, grants: [] }], events: [], entries: [], audit: [], operations: {} };
    const command = { type: 'refund.save', data: { ...f.values, accountId: 'cash' }, operationId: crypto.randomUUID() };
    const saved = inventoryFundsCommand(f.state(), 'admin', command);
    expect(saved.result.accountId).toBe('cash');
    expect(saved.payload.funds.entries).toHaveLength(1);
    expect(saved.payload.funds.events).toHaveLength(1);
    expect(saved.payload.funds.events[0]).toMatchObject({ sourceType: 'customerRefund', direction: 'out', amountMinor: 4000 });
    expect(fundsBalanceMinor(saved.payload, 'cash')).toBe(96000);
    expect(fundsHistoryView(saved.payload, 'admin').pending).toEqual([]);
    expect(inventoryFundsCommand(saved.payload, 'admin', command).replay).toBe(true);
    expect(saved.payload.funds.entries).toHaveLength(1);
    const item = { key: JSON.stringify(['customerRefund', `refund:${saved.result.id}`]), fingerprint: 'x' };
    expect(() => reconcileFundsHistory(saved.payload, 'admin', { type: 'funds.reconcile', operationId: crypto.randomUUID(), version: saved.payload.funds.version, sourceVersion: 1, key: item.key, fingerprint: item.fingerprint, reason: '核对退款凭证', splits: [{ accountId: 'cash', amountMinor: 4000 }] })).toThrow('无需资金核实');
  });
  it('历史退款未指定账户时不能被重新解释为入账', () => {
    const f = fixture();
    const refund = f.run('refund.save', f.values, 'admin');
    f.state().funds = { schemaVersion: 1, version: 1, accounts: [{ id: 'cash', name: '现金', kind: 'cash', enabled: true, version: 1, openingDate: '2026-01-01', openingBalanceMinor: 100000, grants: [] }], events: [], entries: [], audit: [], operations: {} };
    expect(f.state().funds.entries).toEqual([]);
    expect(fundsHistoryView(f.state(), 'admin').pending).toEqual([]);
    expect(refund.id).toBeTruthy();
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
