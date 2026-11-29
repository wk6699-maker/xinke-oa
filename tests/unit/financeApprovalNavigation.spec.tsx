import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AppSidebar } from '../../src/components/AppSidebar';

function renderSidebar() {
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
});
