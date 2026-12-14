import React, { type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { AppSidebar } from '../../src/components/AppSidebar';

const noop = () => {};
const props: ComponentProps<typeof AppSidebar> = {
  active: 'financial', financialView: 'profit', session: { id: 'admin', name: '管理员', role: '管理员', status: '正常', username: 'admin', email: '', phone: '' },
  canViewDashboard: true, canViewClients: false, canViewInventory: true, canViewUsers: false,
  canViewCompanyExpenses: false, canViewDailyExpenses: false, canViewCompanyInfo: false, canViewPayroll: false,
  clientsExpanded: false, companyExpensesExpanded: false, clientGroups: [], hasFilteredClients: false,
  renderClientGroup: () => null, onDashboard: noop, onClients: noop, onCompanyExpenses: noop, onDailyExpenses: noop,
  onCompanyInfo: noop, onUsers: noop, onLogout: noop, onInventory: noop, onPayroll: noop, onFinancial: noop, onCompanyExpenseView: noop,
  canViewCustomerRefunds: false, canViewFinanceApprovals: false, canViewFinancial: true, canViewReminders: true,
  canViewCostPayments: false, canViewClientProfitAnalysis: true, canViewSupplierAccounting: true,
  inventoryView: 'stock', inventoryExpanded: false, onInventoryView: noop, canViewInventoryCost: true,
};

it('starts with overview and finance collapsed while highlighting overview only', () => {
  const html = renderToStaticMarkup(<AppSidebar {...props} />);
  for (const label of ['客户收款提醒', '客户利润分析', '供应商往来统计']) expect(html).not.toContain(label);
  expect(html).not.toContain('aria-expanded="true"');
  expect(html).toMatch(/class="nav-item active"[^>]*><svg[^]*?总览/);
  expect(html).toMatch(/class="nav-item"[^>]*><svg[^]*?财务管理/);
});

it('keeps overview reachable for existing child-only grants without dashboard permission', () => {
  const html = renderToStaticMarkup(<AppSidebar {...props} canViewDashboard={false} canViewFinancial={false} canViewReminders={false} canViewSupplierAccounting={false} />);
  expect(html).toContain('总览');
  expect(html).toContain('aria-expanded="false"');
  expect(html).not.toContain('财务管理');
  expect(html).not.toContain('客户收款提醒');
});

it('does not expose supplier statistics without inventory cost access', () => {
  const html = renderToStaticMarkup(<AppSidebar {...props} canViewInventoryCost={false} />);
  expect(html).not.toContain('供应商往来统计');
});
