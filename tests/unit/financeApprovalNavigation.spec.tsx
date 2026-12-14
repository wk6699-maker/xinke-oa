import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AppSidebar } from '../../src/components/AppSidebar';

function renderSidebar(overrides: Partial<ComponentProps<typeof AppSidebar>> = {}) {
  const noop = () => {};
  const props: ComponentProps<typeof AppSidebar> = {
    active: 'financial', session: { name: 'Tester', role: 'admin' } as ComponentProps<typeof AppSidebar>['session'],
    canViewDashboard: false, canViewClients: false, canViewInventory: false,
    canViewUsers: false, canViewCompanyExpenses: false, canViewDailyExpenses: false,
    canViewCompanyInfo: false, clientsExpanded: false, companyExpensesExpanded: false,
    clientGroups: [], hasFilteredClients: false, renderClientGroup: () => null,
    onDashboard: noop, onClients: noop, onCompanyExpenses: noop, onDailyExpenses: noop,
    onCompanyInfo: noop, onUsers: noop, onLogout: noop, onInventory: noop,
    onFinancial: noop, financialView: 'approvals', canViewFinancial: true,
    canViewReminders: true, canViewCostPayments: false, canViewClientProfitAnalysis: true,
    canViewCustomerRefunds: false, inventoryView: 'summary',
    inventoryExpanded: false, onInventoryView: noop, canViewInventoryCost: false,
    ...overrides,
  };
  return renderToStaticMarkup(createElement(AppSidebar, props));
}

describe('Finance approval navigation', () => {
  it('removes approvals even when the historical view permission is granted', () => {
    const html = renderSidebar();
    expect(html).toContain('财务管理');
    expect(html).not.toContain('付款审批');
  });

  it('hides approvals without view permission', () => {
    expect(renderSidebar()).not.toContain('付款审批');
  });

  it('places 借款还款管理 in the financial group between 客户退款管理 and 供应商采购结算', () => {
    const html = renderSidebar({
      canViewCustomerRefunds: true,
      canViewBorrowing: true,
      canViewInventory: true,
      canViewInventoryCost: true,
      canViewSupplierPurchases: true,
      canViewCompanyExpenses: true,
      initialFinancialExpanded: true,
    });
    const refunds = html.indexOf('客户退款管理');
    const borrowing = html.indexOf('借款还款管理');
    const supplierPurchases = html.indexOf('供应商采购结算');
    expect(refunds).toBeGreaterThan(-1);
    expect(borrowing).toBeGreaterThan(refunds);
    expect(supplierPurchases).toBeGreaterThan(borrowing);
    // 台账组里不再出现借款还款管理。
    expect(html.indexOf('公司台账管理')).toBeGreaterThan(supplierPurchases);
    expect(html.slice(html.indexOf('公司台账管理'))).not.toContain('借款还款管理');
  });

  it('hides 借款还款管理 without borrowingView permission', () => {
    const html = renderSidebar({ canViewBorrowing: false, initialFinancialExpanded: true });
    expect(html).not.toContain('借款还款管理');
  });
});
