import { describe, expect, it } from 'vitest';
import { inventoryCommand, inventoryView, redactInventory } from '../../server/inventory.mjs';

function fixture() {
  return {
    users: [{ id: 'admin', role: '管理员' }, { id: 'reader', role: '操作员', permissionGroupId: 'reader' }],
    permissionGroups: [{ id: 'reader', permissions: ['inventory', 'inventoryOverview'] }],
    inventory: {
      products: [{ id: 'p', precision: 0 }], categories: [],
      documents: [{ id: 'doc', kind: 'purchase', status: 'confirmed', version: 1, lines: [{ id: 'line', productId: 'p', quantity: 10, amount: 100000, invoiceStatus: 'included' }] }],
      balances: [], devices: [], movements: [], refunds: [], operations: {},
    },
  };
}

const add = () => ({ type: 'invoice.add', operationId: crypto.randomUUID(), data: { documentId: 'doc', productId: 'p', version: 1, quantity: '1', amount: '100', number: 'INV-1', note: '发票信息', date: '2026-11-20' } });

describe('发票兼容模型持久化与审计', () => {
  it('主票和来源分配与旧记录同次保存，序列化后保留，重试不重复审计', () => {
    const command = add();
    const original = fixture();
    const result = inventoryCommand(original, 'admin', command);
    const stored = JSON.parse(JSON.stringify(result.payload));
    expect(original.inventory).not.toHaveProperty('invoiceModel');
    expect(result.result.lineId).toBe('line');
    expect(stored.inventory.invoiceModel.invoices[0]).toMatchObject({ id: result.result.id, amountMinor: 10000, status: 'active' });
    expect(stored.inventory.invoiceModel.allocations[0]).toMatchObject({ invoiceId: result.result.id, sourceId: 'line', documentId: 'doc', amountMinor: 10000 });
    expect(stored.inventory.invoiceAudit).toHaveLength(1);
    expect(stored.inventory.invoiceAudit[0]).toMatchObject({ operationId: command.operationId, type: 'invoice.add', actorId: 'admin', snapshot: { number: 'INV-1' } });
    const replay = inventoryCommand(stored, 'admin', command);
    expect(replay.replay).toBe(true);
    expect(replay.payload.inventory.invoiceAudit).toHaveLength(1);
  });

  it('作废保留主票、分配和原登记快照，并保存原因及实际操作员', () => {
    const saved = inventoryCommand(fixture(), 'admin', add());
    const voided = inventoryCommand(saved.payload, 'admin', { type: 'invoice.void', operationId: crypto.randomUUID(), data: { entryId: saved.result.id, version: 2, reason: '登记金额有误' } });
    expect(voided.payload.inventory.invoiceModel.invoices[0].status).toBe('voided');
    expect(voided.payload.inventory.invoiceModel.allocations).toHaveLength(1);
    const events = voided.payload.inventory.invoiceAudit;
    expect(events).toHaveLength(2);
    expect(events[0].snapshot.voidedAt).toBeUndefined();
    expect(events[1].snapshot).toMatchObject({ voidedBy: 'admin', voidReason: '登记金额有误' });
  });

  it('失败不改变模型、旧记录和审计，历史重号及缺号保留并列出', () => {
    const first = inventoryCommand(fixture(), 'admin', add());
    const state = first.payload;
    state.inventory.invoiceEntries.push({ ...state.inventory.invoiceEntries[0], id: 'duplicate' });
    state.inventory.invoiceEntries.push({ ...state.inventory.invoiceEntries[0], id: 'missing', number: '' });
    const snapshot = structuredClone(state);
    expect(() => inventoryCommand(state, 'admin', { ...add(), data: { ...add().data, version: 2 } })).toThrow('该发票号码已登记');
    expect(state).toEqual(snapshot);
    const updated = inventoryCommand(state, 'admin', { ...add(), data: { ...add().data, version: 2, number: 'INV-2' } });
    expect(updated.payload.inventory.invoiceEntries).toHaveLength(4);
    expect(updated.payload.inventory.invoiceModel.issues).toEqual(expect.arrayContaining([
      { entryId: first.result.id, code: 'duplicateNumber' },
      { entryId: 'duplicate', code: 'duplicateNumber' },
      { entryId: 'missing', code: 'missingNumber' },
    ]));
  });

  it('不猜补旧行身份，不允许歧义商品行直接登记', () => {
    const state = fixture();
    Reflect.deleteProperty(state.inventory.documents[0].lines[0], 'id');
    const saved = inventoryCommand(state, 'admin', add());
    expect(saved.payload.inventory.invoiceModel.allocations).toEqual([]);
    expect(saved.payload.inventory.invoiceModel.issues).toContainEqual({ entryId: saved.result.id, code: 'missingLineIdentity' });
    const ambiguous = fixture();
    ambiguous.inventory.documents[0].lines.push({ ...ambiguous.inventory.documents[0].lines[0], id: 'second' });
    expect(() => inventoryCommand(ambiguous, 'admin', add())).toThrow('商品行不唯一');
  });

  it('没有发票查看权限不能读取新模型或审计快照', () => {
    const saved = inventoryCommand(fixture(), 'admin', add());
    const view = inventoryView(saved.payload, 'reader');
    for (const key of ['invoiceEntries', 'invoiceModel', 'invoiceAudit']) expect(view).not.toHaveProperty(key);
    expect(redactInventory({ invoiceModel: saved.payload.inventory.invoiceModel, invoiceAudit: saved.payload.inventory.invoiceAudit }, saved.payload, 'reader')).toEqual({});
  });

  it('相同商品的不同行独立限制数量和金额，状态修改不受其他行登记影响', () => {
    const state = fixture();
    state.inventory.documents[0].lines[0].quantity = 1;
    state.inventory.documents[0].lines[0].amount = 10000;
    state.inventory.documents[0].lines.push({ ...state.inventory.documents[0].lines[0], id: 'second' });
    const first = inventoryCommand(state, 'admin', { ...add(), data: { ...add().data, lineId: 'line' } });
    const changed = inventoryCommand(first.payload, 'admin', { type: 'invoice.status', operationId: crypto.randomUUID(), data: { documentId: 'doc', productId: 'p', lineId: 'second', version: 2, invoiceStatus: 'included' } });
    const second = inventoryCommand(changed.payload, 'admin', { ...add(), data: { ...add().data, lineId: 'second', version: 3, number: 'INV-2' } });
    expect(second.payload.inventory.invoiceModel.allocations.map(item => item.sourceId)).toEqual(['line', 'second']);
    expect(() => inventoryCommand(second.payload, 'admin', { ...add(), data: { ...add().data, lineId: 'second', version: 4, number: 'INV-3' } })).toThrow('累计发票数量');
  });

  it('历史同商品多行缺少登记行ID时拒绝推断归属，并保持原数据', () => {
    const first = inventoryCommand(fixture(), 'admin', add());
    Reflect.deleteProperty(first.payload.inventory.invoiceEntries[0], 'lineId');
    first.payload.inventory.documents[0].lines.push({ ...first.payload.inventory.documents[0].lines[0], id: 'second' });
    const before = structuredClone(first.payload);
    expect(() => inventoryCommand(first.payload, 'admin', { ...add(), data: { ...add().data, lineId: 'second', version: 2, number: 'INV-2' } })).toThrow('历史发票来源行不明确');
    expect(first.payload).toEqual(before);
  });

  it('相同商品另一行登记不挤占当前行金额，但当前行累计超额仍禁止', () => {
    const state = fixture();
    state.inventory.documents[0].lines[0].amount = 10000;
    state.inventory.documents[0].lines.push({ ...state.inventory.documents[0].lines[0], id: 'second' });
    const first = inventoryCommand(state, 'admin', { ...add(), data: { ...add().data, lineId: 'line' } });
    const second = inventoryCommand(first.payload, 'admin', { ...add(), data: { ...add().data, lineId: 'second', version: 2, number: 'INV-2', amount: '90' } });
    expect(() => inventoryCommand(second.payload, 'admin', { ...add(), data: { ...add().data, lineId: 'second', version: 3, number: 'INV-3', amount: '11' } })).toThrow('累计发票金额');
  });
});
