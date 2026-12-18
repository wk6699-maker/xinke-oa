import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

// 存量手工成本：没有 recordNumber（编号机制上线前的形状），supplier 是手填文本。
const legacyExpense = {
  id: 'legacy-expense', docId: 'cost-legacy', clientId: 'client', supplier: '旧供应商', costType: '硬件成本',
  amount: 88, paymentStatus: 'unpaid', note: '存量手工成本', createdAt: '2026-09-24T02:00:00.000Z',
};
// 进销存自动生成的成本：有 sourceId，保持原样，不进供应商采购结算。
const autoExpense = {
  id: 'auto-expense', docId: 'cost-auto', clientId: 'client', sourceId: 'doc-auto', costType: '商品出库',
  amount: 5, note: '自动成本', createdAt: '2026-09-25T02:00:00.000Z',
};

describe('供应商费用单据：编号补发与结算 DTO 的读写闭合', () => {
  let api: Awaited<ReturnType<typeof inventoryFixture>>;
  beforeAll(async () => { api = await inventoryFixture(19877); }, 20000);
  afterAll(async () => { await api?.close(); });

  it('读路径为存量手工成本补发编号，只返回手工成本作为 supplierExpenses', async () => {
    // 绕过 API 直接写库，模拟编号机制上线前就存在的存量成本（没有任何编号、没有登记记录）
    await api.updatePersistedPayload(payload => {
      payload.costs = [structuredClone(legacyExpense), structuredClone(autoExpense)];
    });
    const view = await api.request('/api/inventory');
    expect(view.status).toBe(200);
    const expenses = view.body.supplierExpenses;
    expect(expenses.map((item: { id: string }) => item.id)).toEqual(['legacy-expense']);
    expect(expenses[0]).toMatchObject({ kind: 'supplierExpense', supplier: '旧供应商', costType: '硬件成本', amount: 88 });
    expect(expenses[0].recordNumber).toMatch(/^[A-Z]{2}-20260924-\d{5}$/);

    const state = await api.request('/api/state');
    expect(state.status).toBe(200);
    expect(state.body.payload.recordNumbering).toBeUndefined();
    const cost = state.body.payload.costs.find((item: { id: string }) => item.id === 'legacy-expense');
    expect(cost.recordNumber).toBe(expenses[0].recordNumber);
    // 补发只发生在服务端返回的副本里，不靠前端拼，也不在读取时单独落库
    const persisted = await api.readPersistedPayload();
    expect(persisted.costs.find((item: { id: string }) => item.id === 'legacy-expense').recordNumber).toBeUndefined();
    expect(persisted.recordNumbering?.assigned?.['["supplierExpense","legacy-expense"]']).toBeUndefined();
  });

  it('下一次版本校验通过的写入把补发的编号落库，同一次新加的手工成本拿到序号 2', async () => {
    const state = await api.request('/api/state');
    const newExpense = { ...structuredClone(legacyExpense), id: 'new-expense', docId: 'cost-new', amount: 12, createdAt: '2026-09-26T02:00:00.000Z' };
    const items = [...state.body.payload.costs, newExpense];
    const put = await api.request('/api/state/costs', { items }, 'PUT', { 'if-match': String(state.body.version) });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    const savedLegacy = put.body.items.find((item: { id: string }) => item.id === 'legacy-expense');
    const savedNew = put.body.items.find((item: { id: string }) => item.id === 'new-expense');
    expect(savedLegacy.recordNumber).toMatch(/^[A-Z]{2}-20260924-00001$/);
    expect(savedNew.recordNumber).toMatch(/^[A-Z]{2}-20260926-00001$/);
    expect(savedNew.recordNumber).not.toBe(savedLegacy.recordNumber);

    const persisted = await api.readPersistedPayload();
    expect(persisted.costs.find((item: { id: string }) => item.id === 'legacy-expense').recordNumber).toBe(savedLegacy.recordNumber);
    expect(persisted.costs.find((item: { id: string }) => item.id === 'new-expense').recordNumber).toBe(savedNew.recordNumber);
    expect(persisted.costs.find((item: { id: string }) => item.id === 'auto-expense').recordNumber).toBeUndefined();
    expect(persisted.recordNumbering.assigned['["supplierExpense","legacy-expense"]']).toBe(savedLegacy.recordNumber);

    const view = await api.request('/api/inventory');
    expect(view.body.supplierExpenses.map((item: { id: string }) => item.id)).toEqual(['legacy-expense', 'new-expense']);
    expect(view.body.supplierExpenses.every((item: { recordNumber?: string }) => /^[A-Z]{2}-\d{8}-\d{5}$/.test(item.recordNumber || ''))).toBe(true);
  });

  it('修改手工成本不改号，删除后也不复用已发出的编号', async () => {
    const view = await api.request('/api/inventory');
    const before = view.body.supplierExpenses.find((item: { id: string }) => item.id === 'legacy-expense').recordNumber;
    const state = await api.request('/api/state');
    const editItems = state.body.payload.costs.map((item: { id: string }) => item.id === 'legacy-expense' ? { ...item, note: '改备注' } : item);
    const edit = await api.request('/api/state/costs', { items: editItems }, 'PUT', { 'if-match': String(state.body.version) });
    expect(edit.status, JSON.stringify(edit.body)).toBe(200);
    expect(edit.body.items.find((item: { id: string }) => item.id === 'legacy-expense').recordNumber).toBe(before);

    const nextState = await api.request('/api/state');
    const removed = nextState.body.payload.costs.filter((item: { id: string }) => item.id !== 'legacy-expense');
    const del = await api.request('/api/state/costs', { items: removed }, 'PUT', { 'if-match': String(nextState.body.version) });
    expect(del.status, JSON.stringify(del.body)).toBe(200);

    const afterState = await api.request('/api/state');
    const added = { ...structuredClone(legacyExpense), id: 'another-expense', docId: 'cost-another', createdAt: '2026-09-24T02:00:00.000Z' };
    const add = await api.request('/api/state/costs', { items: [...afterState.body.payload.costs, added] }, 'PUT', { 'if-match': String(afterState.body.version) });
    expect(add.status, JSON.stringify(add.body)).toBe(200);
    expect(add.body.items.find((item: { id: string }) => item.id === 'another-expense').recordNumber).not.toBe(before);
    expect(add.body.items.find((item: { id: string }) => item.id === 'another-expense').recordNumber).toMatch(/^[A-Z]{2}-20260924-00002$/);
  });
});
