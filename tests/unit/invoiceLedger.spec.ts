import { describe, expect, it } from 'vitest';
import { inventoryCommand, inventoryView, redactInventory } from '../../server/inventory.mjs';
import { invoiceStockTotals, invoiceProductTotals, invoiceTypes } from '../../shared/invoice-ledger.mjs';

function fixture() {
  return {
    users: [{ id: 'admin', role: '管理员' }, { id: 'finance', role: '操作员', permissionGroupId: 'finance' }],
    permissionGroups: [{ id: 'finance', name: '财务', permissions: ['invoiceLedgerView', 'invoiceLedgerCreate'] }],
    inventory: {
      products: [{ id: 'p', name: '摄像机', precision: 0 }], categories: [],
      documents: [
        { id: 'purchase', kind: 'purchase', status: 'confirmed', version: 1, lines: [{ productId: 'p', quantity: 10, amount: 100000, invoiceStatus: 'included' }] },
        { id: 'sale', kind: 'dispatch', mode: 'linked', clientId: 'c', feeDocId: 'fee', status: 'confirmed', version: 1, lines: [{ productId: 'p', quantity: 4, amount: 100000, invoiceStatus: 'required' }] },
      ], balances: [], devices: [], movements: [], refunds: [], operations: {},
    },
  };
}
const add = (id = 'purchase', quantity = '3', amount = '200.12', version = 1) => ({ type: 'invoice.add', operationId: crypto.randomUUID(), data: { documentId: id, productId: 'p', date: '2026-11-16', note: '发票信息', number: `INV-${crypto.randomUUID()}`, quantity, amount, version } });

describe('发票台账管理', () => {
  it('有效号码跨方向去重，作废后允许重新登记，重试不重复创建', () => {
    const input = add();
    const first = inventoryCommand(fixture(), 'admin', input);
    expect(inventoryCommand(first.payload, 'admin', input).replay).toBe(true);
    const duplicate = { ...add('sale'), data: { ...add('sale').data, number: ` ${input.data.number} ` } };
    expect(() => inventoryCommand(first.payload, 'admin', duplicate)).toThrow('该发票号码已登记');
    const voided = inventoryCommand(first.payload, 'admin', { type: 'invoice.void', operationId: crypto.randomUUID(), data: { entryId: first.result.id, version: 2, reason: '金额录错' } });
    expect(inventoryCommand(voided.payload, 'admin', duplicate).payload.inventory.invoiceEntries).toHaveLength(2);
  });
  it('累计金额不得超业务金额，缺少业务金额必须先核实', () => {
    const first = inventoryCommand(fixture(), 'admin', add('purchase', '1', '600'));
    expect(() => inventoryCommand(first.payload, 'admin', add('purchase', '1', '400.01', 2))).toThrow('累计发票金额');
    expect(inventoryCommand(first.payload, 'admin', add('purchase', '1', '400', 2)).result.amount).toBe(400);
    const missing = fixture();
    Reflect.deleteProperty(missing.inventory.documents[0].lines[0], 'amount');
    expect(() => inventoryCommand(missing, 'admin', add())).toThrow('请先核实');
  });
  it('独立登记与关联登记共用号码唯一规则，历史重复不自动改写', () => {
    const state = fixture();
    const input = add();
    const first = inventoryCommand(state, 'admin', input);
    const standalone = { type: 'invoice.add', operationId: crypto.randomUUID(), data: { standalone: true, kind: 'purchase', invoiceType: 'vat1General', partyName: '供应商', productName: '商品', date: '2026-11-17', note: '发票信息', number: input.data.number, quantity: '1', amount: '100' } };
    const snapshot = structuredClone(first.payload);
    expect(() => inventoryCommand(first.payload, 'admin', standalone)).toThrow('该发票号码已登记');
    expect(first.payload).toEqual(snapshot);
  });
  it('关联单据和独立登记均要求有效备注，不接受空白', () => {
    const linked = add();
    const standalone = { ...add(), data: { ...add().data, standalone: true, kind: 'purchase', invoiceType: 'vat1General', partyName: '供应商', productName: '商品' } };
    for (const input of [linked, standalone]) {
      for (const note of ['', '   ', '长'.repeat(501)]) {
        expect(() => inventoryCommand(fixture(), 'finance', { ...input, data: { ...input.data, note } })).toThrow('请输入发票信息或开具公司名称');
      }
      expect(inventoryCommand(fixture(), 'finance', { ...input, data: { ...input.data, note: ' 发票信息 ' } }).result.note).toBe('发票信息');
    }
  });
  it('库存发票按单位汇总，排除作废与独立登记并扣除待开票占用', () => {
    const state = fixture().inventory;
    const inventory = { ...state, products: [{ id: 'p', unit: '台' }, { id: 'other', unit: '米' }], invoiceEntries: [
      { productId: 'p', kind: 'purchase', quantity: 10 },
      { productId: 'p', kind: 'dispatch', documentId: 'sale', quantity: 1 },
      { productId: 'p', kind: 'purchase', quantity: 99, voidedAt: '2026-11-17' },
      { productId: '', kind: 'purchase', quantity: 100, standalone: true },
      { productId: 'other', kind: 'purchase', quantity: 0.3 },
    ] };
    expect(invoiceStockTotals(inventory)).toEqual([{ unit: '台', remaining: 9, available: 6 }, { unit: '米', remaining: 0.3, available: 0.3 }]);
    expect(invoiceStockTotals(inventory, [inventory.products[1]])).toEqual([{ unit: '米', remaining: 0.3, available: 0.3 }]);
    expect(invoiceStockTotals(inventory, [])).toEqual([]);
  });
  it('独立登记关联客户和供应商，名称以主数据为准', () => {
    const payload = { ...fixture(), clients: [{ id: 'client', company: '现有客户' }], supplierEntities: [{ id: 'supplier', name: '现有供应商' }] };
    const input = { type: 'invoice.add', operationId: crypto.randomUUID(), data: { standalone: true, kind: 'dispatch', clientId: 'client', partyName: '错误名称', invoiceType: 'vat1General', productName: '商品', date: '2026-11-17', note: '发票信息', number: 'LINK-1', quantity: '1', amount: '100' } };
    expect(inventoryCommand(payload, 'admin', input).result).toMatchObject({ clientId: 'client', partyName: '现有客户' });
    expect(inventoryCommand(payload, 'admin', { ...input, data: { ...input.data, kind: 'purchase', supplierId: 'supplier' } }).result).toMatchObject({ supplierId: 'supplier', partyName: '现有供应商' });
    expect(() => inventoryCommand(payload, 'admin', { ...input, data: { ...input.data, clientId: 'missing' } })).toThrow('客户或供应商不存在');
  });
  it('客户开票保存开票公司，兼容历史记录并校验长度', () => {
    const inputLinked = add('sale');
    const linked = { ...inputLinked, data: { ...inputLinked.data, issuingCompany: '  开票公司甲  ' } };
    const saved = inventoryCommand(fixture(), 'finance', linked);
    expect(saved.result.issuingCompany).toBe('开票公司甲');
    expect(inventoryView(saved.payload, 'finance').invoiceEntries[0].issuingCompany).toBe('开票公司甲');
    const input = { type: 'invoice.add', operationId: crypto.randomUUID(), data: { standalone: true, kind: 'dispatch', invoiceType: 'vat6Special', issuingCompany: '开票公司乙', partyName: '客户', productName: '商品', date: '2026-11-17', note: '发票信息', number: 'COMPANY-1', quantity: '1', amount: '100' } };
    expect(inventoryCommand(fixture(), 'finance', input).result.issuingCompany).toBe('开票公司乙');
    expect(() => inventoryCommand(fixture(), 'finance', { ...input, data: { ...input.data, issuingCompany: '长'.repeat(201) } })).toThrow('开票公司不能超过200字');
    expect(inventoryCommand(fixture(), 'finance', add('sale')).result.issuingCompany).toBe('');
    expect(inventoryCommand(fixture(), 'finance', { ...input, data: { ...input.data, kind: 'purchase' } }).result.issuingCompany).toBeUndefined();
  });
  it('票种名称不带含字，支持6%及9%专票独立登记', () => {
    expect(Object.values(invoiceTypes)).toEqual(['1%普票', '1%专票', '3%普票', '3%专票', '6%专票', '9%专票', '13%专票']);
    for (const invoiceType of ['vat6Special', 'vat9Special']) {
      const result = inventoryCommand(fixture(), 'finance', { type: 'invoice.add', operationId: crypto.randomUUID(), data: { standalone: true, kind: 'purchase', invoiceType, partyName: '供应商', productName: '商品', date: '2026-11-17', note: '发票信息', number: invoiceType, quantity: '1', amount: '100' } });
      expect(result.result.invoiceType).toBe(invoiceType);
    }
  });
  it('具体票种支持采购收票与客户开票，待开票数量沿用统一口径', () => {
    for (const invoiceStatus of Object.keys(invoiceTypes)) {
      for (const documentId of ['purchase', 'sale']) {
        const updated = inventoryCommand(fixture(), 'finance', { type: 'invoice.status', operationId: crypto.randomUUID(), data: { documentId, productId: 'p', version: 1, invoiceStatus } });
        const registered = inventoryCommand(updated.payload, 'finance', add(documentId, '2', '100', 2));
        expect(registered.result.invoiceType).toBe(invoiceStatus);
        if (documentId === 'sale') expect(invoiceProductTotals(registered.payload.inventory, 'p').pending).toBe(2);
      }
    }
  });
  it('独立登记无需入库、不改变库存或单据，作废保留审计', () => {
    const state = fixture();
    const input = { type: 'invoice.add', operationId: crypto.randomUUID(), data: { standalone: true, kind: 'dispatch', invoiceType: 'vat3Special', partyName: '独立客户', productName: '非库存商品', date: '2026-11-17', note: '发票信息', number: 'MANUAL-1', quantity: '1.125', amount: '130.50' } };
    const first = inventoryCommand(state, 'finance', input);
    expect(first.result).toMatchObject({ standalone: true, quantity: 1.125, amount: 130.5, createdBy: 'finance', invoiceType: 'vat3Special' });
    expect(first.payload.inventory.documents).toEqual(state.inventory.documents);
    expect(first.payload.inventory.balances).toEqual(state.inventory.balances);
    expect(invoiceProductTotals(first.payload.inventory, 'p')).toEqual(invoiceProductTotals(state.inventory, 'p'));
    expect(inventoryCommand(first.payload, 'finance', input).replay).toBe(true);
    const optional = inventoryCommand(state, 'finance', { ...input, operationId: crypto.randomUUID(), data: { ...input.data, productName: '', quantity: '' } });
    expect(optional.result).toMatchObject({ productName: '', quantity: null, amount: 130.5 });
    for (const override of [{ invoiceType: 'bad' }, { kind: 'bad' }, { partyName: '' }, { amount: '-1' }, { quantity: '0' }, { quantity: '-1' }, { date: 'bad' }]) {
      expect(() => inventoryCommand(state, 'finance', { ...input, operationId: crypto.randomUUID(), data: { ...input.data, ...override } })).toThrow();
    }
    const voidCommand = { type: 'invoice.void', operationId: crypto.randomUUID(), data: { entryId: first.result.id, reason: '重新登记' } };
    expect(() => inventoryCommand(first.payload, 'finance', voidCommand)).toThrow('FORBIDDEN');
    const voided = inventoryCommand(first.payload, 'admin', voidCommand);
    expect(voided.result).toMatchObject({ voidedBy: 'admin', voidReason: '重新登记' });
    expect(voided.payload.inventory.documents).toEqual(state.inventory.documents);
  });
  it('分次登记、版本校验、幂等重试、采购销售金额分开累计', () => {
    const input = add();
    const first = inventoryCommand(fixture(), 'finance', input);
    expect(first.result).toMatchObject({ quantity: 3, amount: 200.12, createdBy: 'finance' });
    expect(inventoryCommand(first.payload, 'finance', input).replay).toBe(true);
    expect(() => inventoryCommand(first.payload, 'finance', add())).toThrow('版本已变化');
    const second = inventoryCommand(first.payload, 'finance', add('purchase', '2', '100.10', 2));
    const third = inventoryCommand(second.payload, 'finance', add('sale', '2', '900'));
    expect(invoiceProductTotals(third.payload.inventory, 'p')).toEqual({ received: 5, issued: 2, pending: 2, remaining: 3, available: 1 });
    expect(third.payload.inventory.invoiceEntries.filter(e => e.kind === 'purchase').reduce((n, e) => n + Math.round(e.amount * 100), 0)).toBe(30022);
    expect(third.payload.inventory.invoiceEntries.filter(e => e.kind === 'dispatch')[0].amount).toBe(900);
    expect(() => inventoryCommand(third.payload, 'finance', add('sale', '3', '1', 2))).toThrow('累计发票数量');
    expect(fixture().inventory.documents[0].version).toBe(1);
  });
  it('历史未设置、不含票、草稿不能登记；校验日期、数量、金额、附件', () => {
    const state = fixture();
    delete state.inventory.documents[0].lines[0].invoiceStatus;
    expect(() => inventoryCommand(state, 'finance', add())).toThrow('先设置');
    const updated = inventoryCommand(state, 'finance', { type: 'invoice.status', operationId: 'status', data: { documentId: 'purchase', productId: 'p', version: 1, invoiceStatus: 'included' } });
    for (const overrides of [{ quantity: '0' }, { quantity: '-1' }, { quantity: '1.1' }, { amount: '0' }, { amount: '1.111' }, { date: '2026-02-30' }, { attachments: [{ id: 'bad', url: 'javascript:bad' }] }]) {
      const command = add('purchase', '1', '100', 2);
      expect(() => inventoryCommand(updated.payload, 'finance', { ...command, data: { ...command.data, ...overrides } })).toThrow();
    }
    state.inventory.documents[0].status = 'draft';
    expect(() => inventoryCommand(state, 'finance', add())).toThrow('已确认');
  });
  it('作废独立授权并保留审计，撤销单据前必须先作废登记', () => {
    const first = inventoryCommand(fixture(), 'finance', add());
    const command = { type: 'invoice.void', operationId: 'void', data: { entryId: first.result.id, version: 2, reason: '重开发票' } };
    expect(() => inventoryCommand(first.payload, 'finance', command)).toThrow('FORBIDDEN');
    expect(() => inventoryCommand(first.payload, 'admin', { type: 'document.reverse', operationId: 'reverse', data: { id: 'purchase', version: 2 } })).toThrow('先作废');
    const voided = inventoryCommand(first.payload, 'admin', command);
    expect(voided.result).toMatchObject({ voidedBy: 'admin', voidReason: '重开发票' });
    expect(invoiceProductTotals(voided.payload.inventory, 'p').received).toBe(0);
    expect(voided.payload.inventory.invoiceEntries).toHaveLength(1);
  });
  it('退货不自动恢复发票额度；关联费用单不重复计入已开数量', () => {
    const first = inventoryCommand(fixture(), 'finance', add('sale', '2', '100'));
    const before = invoiceProductTotals(first.payload.inventory, 'p');
    first.payload.inventory.documents.push({ id: 'return', kind: 'customerReturn', status: 'confirmed', sourceId: 'sale', lines: [{ productId: 'p', quantity: 2 }] });
    expect(invoiceProductTotals(first.payload.inventory, 'p')).toEqual(before);
    expect(before.issued).toBe(2);
  });
  it('权限独立，台账金额可读但非台账用户不泄露记录', () => {
    const first = inventoryCommand(fixture(), 'finance', add());
    expect(inventoryView(first.payload, 'finance').invoiceEntries[0].amount).toBe(200.12);
    const denied = structuredClone(first.payload);
    denied.permissionGroups[0].permissions = ['inventory'];
    expect(inventoryView(denied, 'finance').invoiceEntries).toBeUndefined();
    expect(redactInventory({ invoiceEntries: first.payload.inventory.invoiceEntries }, denied, 'finance')).toEqual({});
    expect(() => inventoryCommand(denied, 'finance', add('purchase', '1', '1', 2))).toThrow('FORBIDDEN');
    first.payload.users[1].role = '查看者';
    expect(() => inventoryCommand(first.payload, 'finance', add('purchase', '1', '1', 2))).toThrow('FORBIDDEN');
  });
});
