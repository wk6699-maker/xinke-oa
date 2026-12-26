import { describe, expect, it } from 'vitest';
import { inventoryCommand, inventoryView } from '../../server/inventory.mjs';

function fixture(standalone = false) {
  const state = {
    users: [{ id: 'admin', role: '管理员' }],
    inventory: {
      products: [{ id: 'p', name: '商品', precision: 0 }],
      documents: [{ id: 'purchase', supplierId: 'supplier', kind: 'purchase', status: 'confirmed', version: 1, lines: [{ id: 'line', productId: 'p', quantity: 10, amount: 100000, invoiceStatus: 'vat3Special' }] }],
      balances: [], devices: [], movements: [], refunds: [], operations: {},
    },
  };
  return inventoryCommand(state, 'admin', { type: 'invoice.add', operationId: crypto.randomUUID(), data: {
    standalone, kind: 'purchase', invoiceType: 'vat3Special', partyName: '上下游', productName: '商品',
    documentId: 'purchase', productId: 'p', lineId: 'line', version: 1,
    date: '2026-11-23', number: 'INV-1', note: '原始备注', quantity: '2', amount: '200',
  } });
}
function correction(first: ReturnType<typeof fixture>, extra = {}) {
  return { type: 'invoice.correctLegacy', operationId: crypto.randomUUID(), data: {
    entryId: first.result.id, entryVersion: 1, version: 2, reason: '登记错误',
    date: '2026-11-22', number: 'INV-2', note: '更正备注', quantity: '3', amount: '300', ...extra,
  } };
}
describe('旧登记与独立发票更正', () => {
  it('尚未建立库存时可读取初始页面，不生成虚假历史', () => {
    const view = inventoryView({ users: [{ id: 'admin', role: '管理员' }] }, 'admin');
    expect(view.invoiceHistory).toEqual([]);
    expect(view.invoiceAudit).toBeUndefined();
  });
  for (const standalone of [false, true]) {
    it(`保留身份、来源及前后快照，精确重试不重复（独立=${standalone}）`, () => {
      const first = fixture(standalone);
      const input = correction(first);
      const saved = inventoryCommand(first.payload, 'admin', input);
      expect(saved.result).toMatchObject({ id: first.result.id, number: 'INV-2', amount: 300, quantity: 3, version: 2, createdAt: first.result.createdAt, createdBy: 'admin', updatedBy: 'admin' });
      expect(saved.payload.inventory.invoiceEntries).toHaveLength(1);
      expect(saved.payload.inventory.invoiceAudit.at(-1)).toMatchObject({ reason: '登记错误', before: { number: 'INV-1', amount: 200 }, snapshot: { number: 'INV-2', amount: 300 } });
      expect(inventoryCommand(saved.payload, 'admin', input).replay).toBe(true);
      expect(saved.payload.inventory.balances).toEqual(first.payload.inventory.balances);
      if (standalone) expect(saved.payload.inventory.documents).toEqual(first.payload.inventory.documents);
    });
  }
  it('拒绝过期版本、缺失原因、来源变更和超额，失败不改变原数据', () => {
    const first = fixture();
    const before = structuredClone(first.payload);
    for (const extra of [{ entryVersion: 2 }, { reason: ' ' }, { documentId: 'other' }, { amount: '1000.01' }, { quantity: '11' }, { version: 1 }]) {
      expect(() => inventoryCommand(first.payload, 'admin', correction(first, extra))).toThrow();
      expect(first.payload).toEqual(before);
    }
  });
  it('不将其他有效发票排除在去重和累计金额之外', () => {
    const first = fixture();
    const other = inventoryCommand(first.payload, 'admin', { type: 'invoice.add', operationId: crypto.randomUUID(), data: { documentId: 'purchase', productId: 'p', lineId: 'line', version: 2, date: '2026-11-23', number: 'OTHER', note: '另一张发票', quantity: '1', amount: '700' } });
    expect(() => inventoryCommand(other.payload, 'admin', correction(first, { version: 3, number: 'OTHER' }))).toThrow();
    expect(() => inventoryCommand(other.payload, 'admin', correction(first, { version: 3, amount: '300.01' }))).toThrow('累计发票金额');
    expect(inventoryCommand(other.payload, 'admin', correction(first, { version: 3 })).result.amount).toBe(300);
  });
  it('与新分配发票共存时保留累计限额和唯一号码约束', () => {
    const first = fixture();
    const allocated = inventoryCommand(first.payload, 'admin', {
      type: 'invoice.allocate', operationId: crypto.randomUUID(), data: {
        registryVersion: inventoryView(first.payload, 'admin').invoiceRegistryVersion,
        direction: 'purchase', number: 'NATIVE', amountMinor: 70000,
        note: '分配登记', invoiceType: 'vat3Special', date: '2026-11-23',
        allocations: [{ sourceType: 'purchaseLine', sourceId: 'line', documentId: 'purchase', version: 2, amountMinor: 70000, quantityUnits: 7000, quantityPrecision: 3 }],
      },
    });
    const before = structuredClone(allocated.payload);
    for (const extra of [{ number: 'NATIVE' }, { amount: '300.01' }, { quantity: '4' }]) {
      expect(() => inventoryCommand(allocated.payload, 'admin', correction(first, extra))).toThrow();
      expect(allocated.payload).toEqual(before);
    }
    const saved = inventoryCommand(allocated.payload, 'admin', correction(first));
    const view = inventoryView(saved.payload, 'admin');
    expect(view.invoiceEntries).toHaveLength(2);
    expect(view.invoiceEntries.find(item => item.registryInvoiceId === allocated.result.invoice.id)?.amount).toBe(700);
    expect(view.invoiceEntries.find(item => item.id === first.result.id)?.amount).toBe(300);
  });
  it('更正权限与登记权限独立，撤销来源权限后不能重试或读取快照', () => {
    const first = fixture();
    const payload = { ...first.payload, users: [{ id: 'admin', role: '操作员', permissionGroupId: 'finance' }], permissionGroups: [{ id: 'finance', name: '财务', permissions: ['invoiceLedgerView', 'invoiceLedgerEdit', 'inventoryPurchaseView', 'inventoryCost'] }] };
    const input = correction(first);
    const saved = inventoryCommand(payload, 'admin', input);
    const view = inventoryView(saved.payload, 'admin');
    expect(view.invoiceHistory.at(-1)).toMatchObject({ reason: '登记错误', before: { invoice: { number: 'INV-1', amountMinor: 20000 } }, snapshot: { invoice: { number: 'INV-2', amountMinor: 30000 } } });
    expect(view.invoiceAudit).toBeUndefined();
    const restricted = structuredClone(saved.payload);
    restricted.permissionGroups[0].permissions = ['invoiceLedgerView', 'invoiceLedgerEdit'];
    expect(() => inventoryCommand(restricted, 'admin', input)).toThrow('FORBIDDEN');
    expect(inventoryView(restricted, 'admin').invoiceHistory).toEqual([]);
    restricted.permissionGroups[0].permissions = ['invoiceLedgerView', 'invoiceLedgerCreate'];
    expect(() => inventoryCommand(restricted, 'admin', input)).toThrow('FORBIDDEN');
  });
  it('来源缺失或存在歧义时不返回旧登记历史快照', () => {
    const first = fixture();
    const saved = inventoryCommand(first.payload, 'admin', correction(first));
    expect(inventoryView(saved.payload, 'admin').invoiceHistory).toHaveLength(2);
    for (const variant of ['missingDocument', 'duplicateDocument', 'missingLine', 'duplicateLine', 'duplicateEntry']) {
      const payload = structuredClone(saved.payload);
      const inventory = payload.inventory;
      if (variant === 'missingDocument') inventory.documents = [];
      if (variant === 'duplicateDocument') inventory.documents.push(structuredClone(inventory.documents[0]));
      if (variant === 'missingLine') inventory.documents[0].lines = [];
      if (variant === 'duplicateLine') inventory.documents[0].lines.push(structuredClone(inventory.documents[0].lines[0]));
      if (variant === 'duplicateEntry') inventory.invoiceEntries.push(structuredClone(inventory.invoiceEntries[0]));
      expect(inventoryView(payload, 'admin').invoiceHistory, variant).toEqual([]);
    }
  });
  it('独立发票更正可查看历史，作废后不得更正', () => {
    const first = fixture(true);
    const saved = inventoryCommand(first.payload, 'admin', correction(first));
    expect(inventoryView(saved.payload, 'admin').invoiceHistory.at(-1).before.invoice.amountMinor).toBe(20000);
    const voided = inventoryCommand(saved.payload, 'admin', { type: 'invoice.void', operationId: crypto.randomUUID(), data: { entryId: first.result.id, reason: '不再使用' } });
    expect(() => inventoryCommand(voided.payload, 'admin', correction(first, { entryVersion: 2 }))).toThrow('已作废');
  });
});
