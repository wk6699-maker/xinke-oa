import { describe, expect, it } from 'vitest';
import { protectInventorySync, redactInventory, inventoryCommand, inventoryView } from '../../server/inventory.mjs';

const payload = () => ({
  users: [{ id: 'u', role: '操作员', permissionGroupId: 'g' }],
  permissionGroups: [{ id: 'g', permissions: ['inventory', 'inventoryCost'] }],
  inventory: { products: [], documents: [], balances: [], devices: [], movements: [], refunds: [], locks: [], operations: {} },
  records: [{ id: 'sale', docId: 'sale-doc', sourceId: 'dispatch', fee: 800 }],
  payments: [{ id: 'paid', docId: 'sale-doc', amount: 800 }], costs: [], suppliers: [],
});

describe('库存权限交叉组合', () => {
  it('查看者可查看库存，但不能通过命令修改或重放写操作', () => {
    const state = payload();
    state.users[0].role = '查看者';
    state.permissionGroups[0].permissions.push('inventoryProducts');
    expect(() => inventoryView(state, 'u')).not.toThrow();
    expect(inventoryView(state, 'u').permissions).not.toContain('inventoryProducts');
    expect(() => inventoryCommand(state, 'u', { operationId: 'viewer', type: 'product.save', data: { code: 'P', name: 'Test', unit: '台' } })).toThrow('FORBIDDEN');
  });
  it('分笔小额回款以整数分结算，不生成虚假应退款', () => {
    const state = payload();
    state.permissionGroups[0].permissions.push('inventorySalePrice', 'clients');
    state.clients = [{ id: 'client' }];
    state.records[0].fee = 0.3;
    state.payments = [{ id: 'a', docId: 'sale-doc', amount: 0.1 }, { id: 'b', docId: 'sale-doc', amount: 0.2 }];
    const view = inventoryView(state, 'u');
    expect(view.settlements[0]).toMatchObject({ received: 0.3, refundable: 0, debt: 0 });
  });
  it('成本查看不能读取销售退款金额，但可以读取供应商到账金额', () => {
    const state = payload();
    const view = redactInventory({ refunds: [{ docId: 'sale-doc', amount: 800 }, { supplierId: 'supplier', method: '转账', amount: 100 }] }, state, 'u');
    expect(view.refunds[0].amount).toBeUndefined();
    expect(view.refunds[1].amount).toBe(100);
  });
  it('隐藏来源账目在全量同步和无关模块同步中保留，伪造修改被拒绝', () => {
    const state = payload();
    const visible = { ...structuredClone(state), records: [], payments: [] };
    protectInventorySync(state, visible, 'u');
    expect(visible.records).toEqual(state.records);
    expect(visible.payments).toEqual(state.payments);
    expect(() => protectInventorySync(state, structuredClone(state), 'u')).not.toThrow();
    const forged = structuredClone(state);
    forged.records[0].fee = 1;
    expect(() => protectInventorySync(state, forged, 'u')).toThrow('FORBIDDEN');
  });
  it('自动账目的附件只比 id 与 url，浏览器补出的 mime/size 不算篡改', () => {
    const state = payload();
    state.inventory.financeWorkflow = { enabled: true };
    state.payments = [
      {
        id: 'refund-payment',
        docId: 'refund-doc',
        sourceId: 'refund-doc',
        amount: 120,
        attachments: [{ id: 'upload-a.png', name: 'refund.png', url: '/uploads/upload-a.png' }],
      },
    ];
    // 浏览器端 normalizeAttachments 会补 mime 与 size，再整包 PUT 回来。
    const echoed = structuredClone(state);
    echoed.payments[0].attachments = [
      { id: 'upload-a.png', name: 'refund.png', mime: '', size: 0, url: '/uploads/upload-a.png' },
    ];
    expect(() => protectInventorySync(state, echoed, 'u')).not.toThrow();
    const swapped = structuredClone(state);
    swapped.payments[0].attachments = [
      { id: 'upload-b.png', name: 'refund.png', mime: '', size: 0, url: '/uploads/upload-b.png' },
    ];
    expect(() => protectInventorySync(state, swapped, 'u')).toThrow('自动账目只能从来源单据调整');
  });
  it('重试操作在权限撤销后仍需重新授权', () => {
    const state = payload();
    state.permissionGroups[0].permissions.push('inventoryOpening');
    state.inventory.products.push({ id: 'p', name: '商品', precision: 0 });
    const command = { operationId: 'opening', type: 'document.save', data: { kind: 'opening', date: '2026-10-12', lines: [{ productId: 'p', quantity: '1', unitPrice: '1' }] } };
    const saved = inventoryCommand(state, 'u', command).payload;
    saved.permissionGroups[0].permissions = ['inventory'];
    expect(() => inventoryCommand(saved, 'u', command)).toThrow('FORBIDDEN');
  });
});
