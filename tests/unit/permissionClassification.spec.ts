import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PermissionTree } from '../../src/components/PermissionTree';
import { PermissionGroupModal, buildPermissionHierarchy } from '../../src/components/PermissionGroupModal';
import { AppSidebar } from '../../src/components/AppSidebar';
import { allPermissions, companyExpensePermissions, dailyExpenseSubPermissions, feeSubPermissions, infoSubPermissions, costSubPermissions, paymentSubPermissions, companyInfoSubPermissions } from '../../src/services/appBootstrap';
import { updatePermissionSelection, type PermissionHierarchy } from '../../src/services/permissions';

const hierarchyArgs = {
  feeSubPermissions, paymentSubPermissions, costSubPermissions, infoSubPermissions,
  companyExpenseSubPermissions: ['dailyExpenses', 'companyInfo'] as const,
  companyInfoSubPermissions, dailyExpenseSubPermissions,
};
const tree = buildPermissionHierarchy(hierarchyArgs as unknown as Parameters<typeof buildPermissionHierarchy>[0]);
const childrenOf = (parent: string) => tree.find(entry => entry.parent === parent)?.children ?? [];
const labelOf = (key: string) => allPermissions.find(item => item.key === key)?.label ?? key;

const selectionHierarchy: PermissionHierarchy = {
  clientSubPermissions: ['clientGroups', 'recentClients', 'clientProvince', 'clientCity', 'clientDistrict', 'clientCreate', 'clientEdit', 'clientDelete'],
  feeSubPermissions, paymentSubPermissions, costSubPermissions, infoSubPermissions,
  companyExpensePermissions: companyExpensePermissions, dailyExpenseSubPermissions, companyInfoSubPermissions,
};

describe('票 61 权限分类对齐侧栏', () => {
  it('财务管理在树里仍是五个子板块，与侧栏五项一一对应且顺序一致', () => {
    expect(childrenOf('financial')).toHaveLength(5);
    // 侧栏顺序：退款管理 / 资金账户管理 / 借款还款管理 / 上下游付款管理 / 公司费用付款管理
    expect(childrenOf('financial')).toEqual(['refundManagement', 'fundsView', 'borrowingView', 'supplierPurchaseView', 'expensePaymentTab']);
    expect(childrenOf('refundManagement')).toEqual(['customerRefunds', 'supplierReturnView']);
    expect(childrenOf('expensePaymentTab')).toEqual(['dailyExpensePay', 'payrollPay']);
    expect(childrenOf('supplierPurchaseView')).toEqual(['supplierPaymentCreate', 'supplierPaymentDelete']);
    expect(childrenOf('supplierReturnView')).toEqual(['supplierRefundCreate', 'supplierRefundDelete']);
    // 成本付款统计（已下线的客户零星付款管理）与往来统计不再列在财务管理下。
    expect(childrenOf('financial')).not.toContain('costPaymentStatistics');
    expect(childrenOf('dashboard')).toEqual(expect.arrayContaining(['financialSupplierAccounting', 'costPaymentStatistics']));
  });

  it('勾财务父项带出五组下的全部权限，取消后全部收回', () => {
    const selected = updatePermissionSelection([], 'financial', true, selectionHierarchy);
    for (const item of ['customerRefunds', 'customerRefundCreate', 'supplierReturnView', 'supplierRefundCreate', 'fundsView', 'borrowingView', 'supplierPurchaseView', 'supplierPaymentCreate', 'dailyExpensePay', 'payrollPay']) {
      expect(selected).toContain(item);
    }
    expect(selected).not.toContain('costPaymentStatistics');
    const cleared = updatePermissionSelection(selected, 'financial', false, selectionHierarchy);
    for (const item of ['customerRefunds', 'supplierReturnView', 'supplierPurchaseView', 'borrowingView', 'fundsView', 'dailyExpensePay', 'payrollPay']) {
      expect(cleared).not.toContain(item);
    }
  });

  it('勾上下游退款只带财务父项，不带客户退款；勾客户退款只带三个客户操作', () => {
    const supplier = updatePermissionSelection([], 'supplierReturnView', true, selectionHierarchy);
    expect(supplier).toEqual(expect.arrayContaining(['financial', 'supplierReturnView', 'supplierRefundCreate', 'supplierRefundDelete']));
    expect(supplier).not.toContain('customerRefunds');
    const customer = updatePermissionSelection([], 'customerRefunds', true, selectionHierarchy);
    expect(customer).toEqual(expect.arrayContaining(['financial', 'customerRefunds', 'customerRefundCreate', 'customerRefundEdit', 'customerRefundDelete']));
    expect(customer).not.toContain('supplierReturnView');
  });

  it('公司费用付款的工资页签（payrollPay）挂在财务下，且与工资管理互通', () => {
    const onlyPay = updatePermissionSelection([], 'payrollPay', true, selectionHierarchy);
    expect(onlyPay).toEqual(expect.arrayContaining(['financial', 'companyExpenses', 'payrollAccess', 'payrollPay']));
    const fullPayroll = updatePermissionSelection([], 'payrollAccess', true, selectionHierarchy);
    expect(fullPayroll).toEqual(expect.arrayContaining(['companyExpenses', 'payrollPay']));
    const noPayroll = updatePermissionSelection(fullPayroll, 'payrollAccess', false, selectionHierarchy);
    // 取消工资管理只清台账侧，财务侧的登记工资发放保留。
    expect(noPayroll).toContain('payrollPay');
    expect(noPayroll).not.toContain('payrollAccess');
  });

  it('公司台账管理仍是台账组，控制五类页面', () => {
    const html = renderToStaticMarkup(createElement(AppSidebar, {
      active: 'companyExpenses', session: { name: 'Tester', role: 'admin' } as never,
      canViewDashboard: false, canViewClients: false, canViewInventory: false, canViewUsers: false,
      canViewCompanyExpenses: true, canViewCompanyInfo: true, canViewInvoices: true,
      clientsExpanded: false, companyExpensesExpanded: true, clientGroups: [], hasFilteredClients: false,
      renderClientGroup: () => null, onDashboard: () => {}, onClients: () => {}, onCompanyExpenses: () => {},
      onCompanyInfo: () => {}, onUsers: () => {}, onLogout: () => {}, onInventory: () => {},
      onCompanyExpenseView: () => {}, onFinancial: () => {}, financialView: 'funds', canViewFinancial: true,
      canViewReminders: false, canViewClientProfitAnalysis: false, canViewRefundManagement: false,
      inventoryView: 'summary', inventoryExpanded: false, onInventoryView: () => {}, canViewInventoryCost: false,
    }));
    expect(html).toMatch(/>公司台账管理</);
    expect(html).toMatch(/>公司费用管理</);
    expect(html).not.toMatch(/>公司费用付款管理</);
  });

  it('label 显示名与侧栏一致：客户退款管理 / 上下游退款管理 / 公司台账管理', () => {
    expect(labelOf('customerRefunds')).toBe('客户退款管理');
    expect(labelOf('supplierReturnView')).toBe('上下游退款管理');
    expect(labelOf('companyExpenses')).toBe('公司台账管理');
  });

  it('公司台账管理在权限树里同样是侧栏的三个二级分类：发票台账管理 / 公司费用管理 / 公司信息管理', () => {
    // 侧栏台账组三项，顺序一致：发票台账管理、公司费用管理、公司信息管理。
    expect(childrenOf('companyExpenses')).toEqual(['invoiceLedgerView', 'companyExpenseSubgroups', 'companyInfo']);
    expect(labelOf('invoiceLedgerView')).toBe('发票台账管理');
    expect(labelOf('companyInfo')).toBe('公司信息管理');
    // 公司费用管理是只做分组的容器（不落权限集合），承接侧栏 公司费用管理 页的两个页签：
    // 日常费用管理、工资管理；这两组不再直接挂在台账管理下。
    expect(labelOf('companyExpenseSubgroups')).toBe('companyExpenseSubgroups');
    expect(childrenOf('companyExpenseSubgroups')).toEqual(['dailyExpenses', 'payrollAccess']);
    expect(childrenOf('dailyExpenses')).toEqual(dailyExpenseSubPermissions);
    expect(labelOf('dailyExpenses')).toBe('日常费用管理');
    expect(labelOf('payrollAccess')).toBe('工资管理');
    // payrollPay（登记工资发放）只归财务管理的公司费用付款管理页签，不在台账侧重复出现。
    expect(childrenOf('payrollAccess')).not.toContain('payrollPay');
    // 权限树里不再出现侧栏没有的「公司信息记录」叫法。
    const labels = new Set(allPermissions.map(item => item.label));
    expect(labels.has('公司信息记录')).toBe(false);
  });

  it('公司费用管理容器只在树里分组，不进入权限目录与勾选集合', () => {
    expect(allPermissions.some(item => item.key === 'companyExpenseSubgroups')).toBe(false);
    const selected = updatePermissionSelection([], 'companyExpenses', true, selectionHierarchy);
    expect(selected).not.toContain('companyExpenseSubgroups');
    expect(selected).toEqual(expect.arrayContaining(['dailyExpenses', 'payrollAccess', 'companyInfo', 'invoiceLedgerView', 'payrollPay']));
  });

  it('公司费用管理容器在树里渲染为无复选框的分组标题，下挂日常费用管理与工资管理', () => {
    // 容器键不在权限目录里，不是权限项；树里只做分组，不参与全选与半选。
    expect(allPermissions.some(item => item.key === 'companyExpenseSubgroups')).toBe(false);
    // 容器下挂的两个分组就是侧栏 公司费用管理 的两个页签组。
    expect(childrenOf('companyExpenseSubgroups')).toEqual(['dailyExpenses', 'payrollAccess']);
    expect(childrenOf('dailyExpenses')).toEqual(dailyExpenseSubPermissions);
    // 用真实渲染确认容器能被子项找到（容器 key 由 label 表兜底成显示名）。
    const rendered = renderToStaticMarkup(createElement(PermissionTree, {
      options: allPermissions,
      hierarchy: tree,
      selected: [],
      onChange: () => {},
    }));
    expect(rendered).not.toContain('permission-group-undefined');
  });
});
