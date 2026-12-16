/**
 * 资金核实页点来源编号后的落点。
 * 票 03：工资付款与日常费用付款两支都落到财务组「公司费用付款管理」（financial + expensePayments）
 * 的对应页签，并把要定位的记录交给 fundsSourceFocus；不再落回台账组「公司费用管理」。
 */
import { expect, it, vi } from 'vitest';
import { createFundsHandlers } from '../../src/components/pages/pageHandlers';
import type { FundsSource } from '../../src/types/funds';

type Record_ = FundsSource['records'][number];

function makeDeps(overrides: Record<string, unknown> = {}) {
  const fn = () => vi.fn();
  return {
    canAccess: vi.fn(() => true),
    setFundsSourceFocus: fn(),
    setActive: fn(),
    canViewDailyExpenses: true,
    dailyExpenses: [] as Array<{ id: string }>,
    setDailyExpenseSearch: fn(),
    setDailyExpenseFilters: fn(),
    setDailyExpensePage: fn(),
    canViewInventory: true,
    setInventoryView: fn(),
    setInventorySourceId: fn(),
    setInventorySourceAsList: fn(),
    canViewClients: true,
    canViewCost: true,
    canViewFee: true,
    canViewPayment: true,
    clients: [] as Array<{ id: string }>,
    costs: [] as Array<{ id: string; clientId?: string; docId?: string }>,
    records: [] as Array<{ id: string; clientId?: string }>,
    payments: [] as Array<{ id: string; clientId?: string; docId?: string }>,
    setSelectedId: fn(),
    setProfitDetailScope: fn(),
    setFeeRecordSearch: fn(),
    setDetailFeePage: fn(),
    setDetailPaymentPage: fn(),
    setDetailCostPage: fn(),
    setPendingCostRecordSelection: fn(),
    setPendingCostId: fn(),
    setCostRecordSelection: fn(),
    setRecordTab: fn(),
    setFinancialView: fn(),
    setExpensePaymentTab: fn(),
    setRefundTab: fn(),
    ...overrides,
  };
}

const record = (id: string): Record_ => ({
  id,
  documentId: `doc-${id}`,
  paymentId: `pay-${id}`,
  clientId: null,
  date: '2026-11-20',
});

const source = (type: string, records: Record_[]): FundsSource => ({
  type,
  id: `${type}:${records[0]?.id ?? 'none'}`,
  label: type,
  records,
});

// 第 1 条（票 03）：工资付款的来源编号落到财务组「公司费用付款管理」的工资登记付款页签，
// 定位到那一条工资记录（业务记录 id，与 PayrollPanel 的 sourceId 口径一致）。
it('opens the payroll tab of 公司费用付款管理 for a payroll payment source', () => {
  const deps = makeDeps();
  createFundsHandlers(deps as never).openSource(source('payrollPayment', [record('rec-1')]), record('rec-1'));
  expect(deps.setActive).toHaveBeenCalledWith('financial');
  expect(deps.setFinancialView).toHaveBeenCalledWith('expensePayments');
  expect(deps.setExpensePaymentTab).toHaveBeenCalledWith('payroll');
  expect(deps.setFundsSourceFocus).toHaveBeenCalledWith({ type: 'payrollPayment', id: 'rec-1' });
  // 不能再把用户送回台账组公司费用管理或旧的独立工资页。
  expect(deps.setActive).not.toHaveBeenCalledWith('companyExpenses');
  expect(deps.setActive).not.toHaveBeenCalledWith('payroll');
  expect(deps.setActive).not.toHaveBeenCalledWith('dailyExpenses');
});

// 第 2 条：日常费用付款的来源编号落到同一板块的日常费用登记付款页签，并清掉会挡住那一条的筛选。
it('opens the daily tab of 公司费用付款管理 for a daily expense payment source', () => {
  const deps = makeDeps({ dailyExpenses: [{ id: 'exp-1' }] });
  createFundsHandlers(deps as never).openSource(source('dailyExpensePayment', [record('exp-1')]), record('exp-1'));
  expect(deps.setActive).toHaveBeenCalledWith('financial');
  expect(deps.setFinancialView).toHaveBeenCalledWith('expensePayments');
  expect(deps.setExpensePaymentTab).toHaveBeenCalledWith('daily');
  expect(deps.setFundsSourceFocus).toHaveBeenCalledWith({ type: 'dailyExpensePayment', id: 'exp-1' });
  expect(deps.setDailyExpenseSearch).toHaveBeenCalledWith('');
  expect(deps.setDailyExpenseFilters).toHaveBeenCalledWith({ startDate: '', endDate: '', expenseType: '', reimburser: '' });
  expect(deps.setDailyExpensePage).toHaveBeenCalledWith(1);
  expect(deps.setActive).not.toHaveBeenCalledWith('companyExpenses');
});

// 第 3 条：任何权限都不够时两支都拒绝，且不产生任何状态写入。
it('denies both sources when the account has no permission at all', () => {
  for (const [type, id] of [['payrollPayment', 'rec-1'], ['dailyExpensePayment', 'exp-1']] as const) {
    const deps = makeDeps({ canViewDailyExpenses: false, canAccess: vi.fn(() => false), dailyExpenses: [{ id: 'exp-1' }] });
    expect(() => createFundsHandlers(deps as never).openSource(source(type, [record(id)]), record(id)))
      .toThrow('来源记录不存在或无业务页面查看权限');
    expect(deps.setActive).not.toHaveBeenCalled();
    expect(deps.setFinancialView).not.toHaveBeenCalled();
    expect(deps.setExpensePaymentTab).not.toHaveBeenCalled();
    expect(deps.setFundsSourceFocus).not.toHaveBeenCalled();
  }
});

// 第 4 条（票 03）：工资付款落点要工资查看权限（payroll 或 payrollOwn）与登记工资发放权限 payrollPay，缺一不可。
it('requires payrollPay plus either payroll or payrollOwn for a payroll payment source', () => {
  const ok = (keys: string[]) => makeDeps({ canAccess: vi.fn((key: string) => keys.includes(key)) });
  for (const keys of [['payroll', 'payrollPay'], ['payrollOwn', 'payrollPay']]) {
    const deps = ok(keys);
    createFundsHandlers(deps as never).openSource(source('payrollPayment', [record('rec-1')]), record('rec-1'));
    expect(deps.setActive).toHaveBeenCalledWith('financial');
    expect(deps.setFinancialView).toHaveBeenCalledWith('expensePayments');
    expect(deps.setExpensePaymentTab).toHaveBeenCalledWith('payroll');
  }
  for (const keys of [['payroll'], ['payrollOwn'], ['payrollPay'], ['payroll', 'payrollOwn']]) {
    const deps = ok(keys);
    expect(() => createFundsHandlers(deps as never).openSource(source('payrollPayment', [record('rec-1')]), record('rec-1')))
      .toThrow('来源记录不存在或无业务页面查看权限');
    expect(deps.setActive).not.toHaveBeenCalled();
    expect(deps.setFinancialView).not.toHaveBeenCalled();
    expect(deps.setExpensePaymentTab).not.toHaveBeenCalled();
  }
});

// 第 5 条（票 03）：日常费用付款落点要日常费用查看权限、日常费用付款权限 dailyExpensePay，且目标记录仍在列表里。
it('requires dailyExpenses view, dailyExpensePay and an existing record for a daily expense payment source', () => {
  const ok = makeDeps({ canAccess: vi.fn((key: string) => key === 'dailyExpensePay'), dailyExpenses: [{ id: 'exp-1' }] });
  createFundsHandlers(ok as never).openSource(source('dailyExpensePayment', [record('exp-1')]), record('exp-1'));
  expect(ok.setActive).toHaveBeenCalledWith('financial');
  expect(ok.setExpensePaymentTab).toHaveBeenCalledWith('daily');

  // 缺日常费用查看权限。
  const noView = makeDeps({ canViewDailyExpenses: false, canAccess: vi.fn((key: string) => key === 'dailyExpensePay'), dailyExpenses: [{ id: 'exp-1' }] });
  // 缺 dailyExpensePay。
  const noPay = makeDeps({ canAccess: vi.fn(() => false), dailyExpenses: [{ id: 'exp-1' }] });
  // 目标记录不在列表里（已被删或不属于本账号）。
  const gone = makeDeps({ canAccess: vi.fn((key: string) => key === 'dailyExpensePay'), dailyExpenses: [{ id: 'other' }] });
  for (const deps of [noView, noPay, gone]) {
    expect(() => createFundsHandlers(deps as never).openSource(source('dailyExpensePayment', [record('exp-1')]), record('exp-1')))
      .toThrow('来源记录不存在或无业务页面查看权限');
    expect(deps.setActive).not.toHaveBeenCalled();
    expect(deps.setFinancialView).not.toHaveBeenCalled();
    expect(deps.setExpensePaymentTab).not.toHaveBeenCalled();
  }
});

// 票 04：退款来源统一落到「退款管理」板块的对应页签，不再切到进销存视图。
const refundRecord = (id: string): Record_ => {
  const base = record(id);
  return { ...base, inventoryDocumentId: `inv-${id}`, sourceNumber: `TJ-${id}` } as Record_;
};

it('opens the supplier tab of 退款管理 for a supplier refund source', () => {
  const deps = makeDeps();
  createFundsHandlers(deps as never).openSource(source('supplierRefund', [refundRecord('s-1')]), refundRecord('s-1'));
  expect(deps.setActive).toHaveBeenCalledWith('financial');
  expect(deps.setFinancialView).toHaveBeenCalledWith('peerRefunds');
  expect(deps.setRefundTab).toHaveBeenCalledWith('supplier');
  // 定位标识取来源单据编号，便于退回的那张单在板块里被展开。
  expect(deps.setFundsSourceFocus).toHaveBeenCalledWith({ type: 'supplierRefund', id: 's-1', keyword: 'TJ-s-1' });
  expect(deps.setInventoryView).not.toHaveBeenCalled();
});

it('opens the customer tab of 退款管理 for a customer refund source', () => {
  const deps = makeDeps();
  createFundsHandlers(deps as never).openSource(source('customerRefund', [refundRecord('c-1')]), refundRecord('c-1'));
  expect(deps.setActive).toHaveBeenCalledWith('financial');
  expect(deps.setFinancialView).toHaveBeenCalledWith('peerRefunds');
  expect(deps.setRefundTab).toHaveBeenCalledWith('customer');
  expect(deps.setFundsSourceFocus).toHaveBeenCalledWith({ type: 'customerRefund', id: 'c-1', keyword: 'TJ-c-1' });
  expect(deps.setInventoryView).not.toHaveBeenCalled();
});

// 票 04：供应商退款来源要三键齐备才允许落点，缺一个都不写状态。
it('denies a supplier refund source without the three supplier-refund keys', () => {
  const deps = makeDeps({ canAccess: vi.fn((key: string) => key !== 'inventoryCost') });
  expect(() => createFundsHandlers(deps as never).openSource(source('supplierRefund', [refundRecord('s-1')]), refundRecord('s-1')))
    .toThrow('来源记录不存在或无业务页面查看权限');
  expect(deps.setFinancialView).not.toHaveBeenCalled();
});
