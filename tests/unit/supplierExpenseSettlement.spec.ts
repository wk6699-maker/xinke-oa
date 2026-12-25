import { describe, expect, it } from 'vitest';
import { canRegisterSupplierExpensePayment, canViewSupplierExpensePaymentRecords, matchSupplierExpense, purchaseSettlementCells, supplierExpenseAmounts, supplierExpenseSettlementCells, unmatchedSupplierLabel } from '../../src/services/supplierExpenseSettlement';
import { settlementColumns } from '../../src/components/SupplierSettlementDetails';
import { inventoryView } from '../../server/inventory.mjs';

const suppliers = [{ id: 's1', name: '华东供应商', contact: '', phone: '' }, { id: 's2', name: '旧供应商', contact: '', phone: '' }];

describe('手工成本并入上下游付款管理', () => {
  it('按供应商文本精确匹配同名档案，匹配不上不自动新建档案', () => {
    expect(matchSupplierExpense({ supplier: '华东供应商' }, suppliers)).toEqual({ supplierId: 's1', label: '华东供应商' });
    expect(matchSupplierExpense({ supplier: ' 华东供应商 ' }, suppliers)).toEqual({ supplierId: 's1', label: '华东供应商' });
    const unmatched = matchSupplierExpense({ supplier: '散装施工队' }, suppliers);
    expect(unmatched).toEqual({ supplierId: '', label: '散装施工队（未匹配供应商）' });
    expect(matchSupplierExpense({ supplier: '' }, suppliers)).toEqual({ supplierId: '', label: '未匹配供应商' });
    expect(matchSupplierExpense({ supplier: '  ' }, suppliers)).toEqual({ supplierId: '', label: '未匹配供应商' });
    // 只读匹配，不往档案数组里塞新档案
    expect(suppliers).toHaveLength(2);
  });

  it('已付款、未付款沿用成本付款口径，退货冲抵恒为 0', () => {
    expect(supplierExpenseAmounts({ amount: 100, paymentStatus: 'unpaid' })).toEqual({ total: 100, paid: 0, offset: 0, remaining: 100 });
    expect(supplierExpenseAmounts({ amount: 100, paymentStatus: 'paid' })).toEqual({ total: 100, paid: 100, offset: 0, remaining: 0 });
    expect(supplierExpenseAmounts({ amount: 100, paymentStatus: 'unpaid', paymentRecords: [{ amount: 30 }] })).toEqual({ total: 100, paid: 30, offset: 0, remaining: 70 });
    expect(supplierExpenseAmounts({ amount: 100, paymentStatus: 'unpaid', paymentRecords: [{ amount: 30 }, { amount: 70 }] })).toEqual({ total: 100, paid: 100, offset: 0, remaining: 0 });
  });

  it('只有未付清、还有未付款金额且有供应商的手工成本才显示「登记成本付款」', () => {
    expect(canRegisterSupplierExpensePayment({ amount: 100, paymentStatus: 'unpaid', supplier: '华东供应商' }, true)).toBe(true);
    expect(canRegisterSupplierExpensePayment({ amount: 100, paymentStatus: 'unpaid', supplier: '华东供应商' }, false)).toBe(false);
    expect(canRegisterSupplierExpensePayment({ amount: 100, paymentStatus: 'paid', supplier: '华东供应商' }, true)).toBe(false);
    expect(canRegisterSupplierExpensePayment({ amount: 100, paymentStatus: 'unpaid', supplier: '  ' }, true)).toBe(false);
    expect(canRegisterSupplierExpensePayment({ amount: 100, paymentStatus: 'unpaid', supplier: '华东供应商', paymentRecords: [{ amount: 100 }] }, true)).toBe(false);
    expect(canRegisterSupplierExpensePayment({ amount: 100, paymentStatus: 'unpaid', supplier: '华东供应商', paymentRecords: [{ amount: 30 }] }, true)).toBe(true);
  });

  it('已付清且有已付款金额的手工成本显示「查看记录」，未付清的不显示', () => {
    expect(canViewSupplierExpensePaymentRecords({ amount: 200, paymentStatus: 'paid', supplier: '暗器' }, true)).toBe(true);
    expect(canViewSupplierExpensePaymentRecords({ amount: 200, paymentStatus: 'paid', supplier: '暗器' }, false)).toBe(true);
    expect(canViewSupplierExpensePaymentRecords({ amount: 200, paymentStatus: 'paid', paymentRecords: [{ amount: 200 }] }, false)).toBe(true);
    expect(canViewSupplierExpensePaymentRecords({ amount: 100, paymentStatus: 'unpaid', supplier: '华东供应商' }, true)).toBe(false);
    expect(canViewSupplierExpensePaymentRecords({ amount: 100, paymentStatus: 'unpaid', supplier: '华东供应商', paymentRecords: [{ amount: 30 }] }, true)).toBe(false);
    expect(canViewSupplierExpensePaymentRecords({ amount: 100, paymentStatus: 'unpaid', supplier: '华东供应商', paymentRecords: [{ amount: 30 }] }, false)).toBe(false);
    expect(canViewSupplierExpensePaymentRecords({ amount: 0, paymentStatus: 'paid' }, true)).toBe(false);
  });

  it('采购单与手工成本两类行都按同一套 7 列布局：费用类型、费用单据各就各位', () => {
    const columns = settlementColumns('purchase');
    expect(columns).toEqual(['上下游', '费用类型', '费用单据', '应付', '已付款', '退货冲抵', '未付款']);

    const purchaseCells = purchaseSettlementCells('华东供应商', 'CG-20261020-00001', { total: 500, paid: 100, offset: 50, remaining: 350 });
    expect(purchaseCells).toEqual(['华东供应商', '—', 'CG-20261020-00001', '500.00', '100.00', '50.00', '350.00']);
    expect(purchaseCells).toHaveLength(columns.length);

    const expense = { supplier: '华东供应商', costType: '硬件成本', amount: 88, paymentStatus: 'unpaid' as const, paymentRecords: [] };
    const supplier = matchSupplierExpense(expense, suppliers);
    const expenseCells = supplierExpenseSettlementCells(supplier.label, expense.costType, 'SF-20261020-00001', supplierExpenseAmounts(expense));
    expect(expenseCells).toEqual(['华东供应商', '硬件成本', 'SF-20261020-00001', '88.00', '0.00', '0.00', '88.00']);
    expect(expenseCells).toHaveLength(columns.length);

    const unmatched = matchSupplierExpense({ supplier: '散装施工队' }, suppliers);
    const unmatchedCells = supplierExpenseSettlementCells(unmatched.label, undefined, 'SF-20261020-00002', supplierExpenseAmounts(expense));
    expect(unmatchedCells[0]).toBe(`散装施工队（${unmatchedSupplierLabel}）`);
    expect(unmatchedCells[1]).toBe('—');
  });
});

describe('上下游付款管理 DTO', () => {
  const payload = (costs: unknown[], permissions = ['inventory', 'inventoryCost', 'supplierPurchaseView']) => ({
    users: [{ id: 'u', role: '操作员', permissionGroupId: 'g' }],
    permissionGroups: [{ id: 'g', permissions }],
    costs,
  });

  it('只把没有来源单据的手工成本放进 supplierExpenses，自动生成的成本行不进', () => {
    const view = inventoryView(payload([
      { id: 'manual', docId: 'cost-1', clientId: 'c1', supplier: '华东供应商', costType: '硬件成本', amount: 100, paymentStatus: 'unpaid', note: '', createdAt: '2026-10-01', recordNumber: 'SF-20261001-00001' },
      { id: 'auto', docId: 'cost-2', clientId: 'c1', sourceId: 'doc-1', costType: '商品出库', amount: 20, note: '', createdAt: '2026-10-02' },
    ]), 'u');
    expect(view.supplierExpenses.map((item: { id: string }) => item.id)).toEqual(['manual']);
    expect(view.supplierExpenses[0]).toMatchObject({ kind: 'supplierExpense', id: 'manual', docId: 'cost-1', supplier: '华东供应商', costType: '硬件成本', amount: 100, recordNumber: 'SF-20261001-00001' });
  });

  it('没有供应商结算权限时不返回 supplierExpenses', () => {
    const view = inventoryView(payload([
      { id: 'manual', docId: 'cost-1', clientId: 'c1', amount: 100, note: '', createdAt: '2026-10-01' },
    ], ['inventory']), 'u');
    expect(view.supplierExpenses ?? []).toEqual([]);
  });

  it('没有成本权限时脱敏金额与付款记录', () => {
    const view = inventoryView(payload([
      { id: 'manual', docId: 'cost-1', clientId: 'c1', amount: 100, paymentRecords: [{ id: 'p1', amount: 100, costIds: ['manual'] }], note: '', createdAt: '2026-10-01' },
    ], ['inventory', 'supplierPurchaseView']), 'u');
    expect(view.supplierExpenses[0].id).toBe('manual');
    expect(view.supplierExpenses[0].paymentRecords).toBeUndefined();
    expect(view.supplierExpenses[0].amount).toBeUndefined();
  });
});
