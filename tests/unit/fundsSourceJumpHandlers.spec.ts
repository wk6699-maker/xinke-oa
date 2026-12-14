/**
 * 票 06：资金核实页点来源编号后的落点。
 * 工资付款与日常费用付款两支都落到「公司费用付款管理」板块的对应页签，
 * 并把要定位的记录交给 fundsSourceFocus；其余来源类型的落点不在本票范围。
 */
import { expect, it, vi } from 'vitest';
import { createFundsHandlers } from '../../src/components/pages/pageHandlers';
import type { FundsSource } from '../../src/types/funds';

type Record_ = FundsSource['records'][number];

function makeDeps(overrides: Record<string, unknown> = {}) {
  const fn = () => vi.fn();
  return {
    canAccess: vi.fn(() => true),
    setCompanyExpensesExpanded: fn(),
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
    canViewCompanyExpenses: true,
    setFinancialView: fn(),
    setCompanyExpenseTab: fn(),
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

// 第 1 条：工资付款的来源编号落到公司费用付款管理的工资记录页签（票 05 起键是 payrollRecords，
// 不是新加的「工资管理」页签 payroll），定位到那一条记录。
it('opens the payroll tab of 公司费用付款管理 for a payroll payment source', () => {
  const deps = makeDeps();
  createFundsHandlers(deps as never).openSource(source('payrollPayment', [record('rec-1')]), record('rec-1'));
  expect(deps.setActive).toHaveBeenCalledWith('financial');
  expect(deps.setFinancialView).toHaveBeenCalledWith('companyExpensePayments');
  expect(deps.setCompanyExpenseTab).toHaveBeenCalledWith('payrollRecords');
  // 定位标识是业务记录 id（不是明细 id）：与 PayrollPanel 的 sourceId 口径一致。
  expect(deps.setFundsSourceFocus).toHaveBeenCalledWith({ type: 'payrollPayment', id: 'rec-1' });
});

// 第 2 条：日常费用付款的来源编号落到同一板块的日常费用页签，并清掉会挡住那一条的筛选。
it('opens the daily tab of 公司费用付款管理 for a daily expense payment source', () => {
  const deps = makeDeps({ dailyExpenses: [{ id: 'exp-1' }] });
  createFundsHandlers(deps as never).openSource(source('dailyExpensePayment', [record('exp-1')]), record('exp-1'));
  expect(deps.setActive).toHaveBeenCalledWith('financial');
  expect(deps.setFinancialView).toHaveBeenCalledWith('companyExpensePayments');
  expect(deps.setCompanyExpenseTab).toHaveBeenCalledWith('daily');
  expect(deps.setFundsSourceFocus).toHaveBeenCalledWith({ type: 'dailyExpensePayment', id: 'exp-1' });
  expect(deps.setDailyExpenseSearch).toHaveBeenCalledWith('');
  expect(deps.setDailyExpenseFilters).toHaveBeenCalledWith({ startDate: '', endDate: '', expenseType: '', reimburser: '' });
  expect(deps.setDailyExpensePage).toHaveBeenCalledWith(1);
});

// 第 3 条：落点是新板块，不能再把用户送回旧的独立页面。
it('never falls back to the retired standalone payroll or daily-expense pages', () => {
  const payroll = makeDeps();
  createFundsHandlers(payroll as never).openSource(source('payrollPayment', [record('rec-1')]), record('rec-1'));
  expect(payroll.setActive).not.toHaveBeenCalledWith('payroll');
  const daily = makeDeps({ dailyExpenses: [{ id: 'exp-1' }] });
  createFundsHandlers(daily as never).openSource(source('dailyExpensePayment', [record('exp-1')]), record('exp-1'));
  expect(daily.setActive).not.toHaveBeenCalledWith('dailyExpenses');
});

// 第 4 条：新板块的准入键是公司台账权限；没有它两支都拒绝，且不产生任何状态写入。
it('denies both sources without the company-ledger permission', () => {
  for (const [type, id] of [['payrollPayment', 'rec-1'], ['dailyExpensePayment', 'exp-1']] as const) {
    const deps = makeDeps({ canViewCompanyExpenses: false, dailyExpenses: [{ id: 'exp-1' }] });
    expect(() => createFundsHandlers(deps as never).openSource(source(type, [record(id)]), record(id)))
      .toThrow('来源记录不存在或无业务页面查看权限');
    expect(deps.setActive).not.toHaveBeenCalled();
    expect(deps.setFundsSourceFocus).not.toHaveBeenCalled();
  }
});

// 第 5 条：工资记录页签的可见权限是 payroll 或 payrollOwn，两者任一即可（落点仍是 payrollRecords）。
it('accepts either payroll or payrollOwn for the payroll tab', () => {
  const own = makeDeps({ canAccess: vi.fn((key: string) => key === 'payrollOwn') });
  createFundsHandlers(own as never).openSource(source('payrollPayment', [record('rec-1')]), record('rec-1'));
  expect(own.setCompanyExpenseTab).toHaveBeenCalledWith('payrollRecords');

  const none = makeDeps({ canAccess: vi.fn(() => false) });
  expect(() => createFundsHandlers(none as never).openSource(source('payrollPayment', [record('rec-1')]), record('rec-1')))
    .toThrow('来源记录不存在或无业务页面查看权限');
});

// 第 6 条：目标记录不在日常费用列表里（已被删或不属于本账号）时拒绝，不能落到一个空页签。
it('denies a daily expense source whose record is no longer in the list', () => {
  const deps = makeDeps({ dailyExpenses: [{ id: 'other' }] });
  expect(() => createFundsHandlers(deps as never).openSource(source('dailyExpensePayment', [record('exp-1')]), record('exp-1')))
    .toThrow('来源记录不存在或无业务页面查看权限');
  expect(deps.setActive).not.toHaveBeenCalled();
});

// 第 7 条：日常费用权限缺位同样拒绝（两个权限都要查）。
it('denies a daily expense source without the daily-expense permission', () => {
  const deps = makeDeps({ canViewDailyExpenses: false, dailyExpenses: [{ id: 'exp-1' }] });
  expect(() => createFundsHandlers(deps as never).openSource(source('dailyExpensePayment', [record('exp-1')]), record('exp-1')))
    .toThrow('来源记录不存在或无业务页面查看权限');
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
