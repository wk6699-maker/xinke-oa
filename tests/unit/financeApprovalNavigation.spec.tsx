import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AppSidebar } from '../../src/components/AppSidebar';

function renderSidebar(overrides: Partial<ComponentProps<typeof AppSidebar>> = {}) {
  const noop = () => {};
  const props: ComponentProps<typeof AppSidebar> = {
    active: 'financial', session: { name: 'Tester', role: 'admin' } as ComponentProps<typeof AppSidebar>['session'],
    canViewDashboard: false, canViewClients: false, canViewInventory: false,
    canViewUsers: false, canViewCompanyExpenses: false,
    canViewCompanyInfo: false, clientsExpanded: false, companyExpensesExpanded: false,
    clientGroups: [], hasFilteredClients: false, renderClientGroup: () => null,
    onDashboard: noop, onClients: noop, onCompanyExpenses: noop,
    onCompanyInfo: noop, onUsers: noop, onLogout: noop, onInventory: noop,
    onCompanyExpenseView: noop,
    onFinancial: noop, financialView: 'approvals', canViewFinancial: true,
    canViewReminders: true, canViewCostPayments: false, canViewClientProfitAnalysis: true,
    canViewRefundManagement: false, inventoryView: 'summary',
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

  // 票 04：客户退款管理与供应商退款管理合并成财务组一项「退款管理」，排在资金账户管理之后。
  it('keeps a single 退款管理 entry in the financial group before 资金账户管理 and 供应商采购结算', () => {
    const html = renderSidebar({
      canViewRefundManagement: true,
      canViewFunds: true,
      canViewBorrowing: true,
      canViewInventory: true,
      canViewInventoryCost: true,
      canViewSupplierPurchases: true,
      canViewCompanyExpenses: true,
      initialFinancialExpanded: true,
    });
    const financial = html.indexOf('财务管理');
    const ledger = html.indexOf('公司台账管理');
    const financialHtml = html.slice(financial, ledger);
    expect(financial).toBeGreaterThan(-1);
    expect(financialHtml).toContain('退款管理');
    // 两个旧入口消失。
    expect(financialHtml).not.toContain('客户退款管理');
    expect(financialHtml).not.toContain('供应商退款管理');
    const funds = financialHtml.indexOf('资金账户管理');
    const refunds = financialHtml.indexOf('退款管理');
    const supplierPurchases = html.indexOf('供应商采购结算');
    expect(funds).toBeGreaterThan(-1);
    // 导航重排后 退款管理 排在 资金账户管理 之前。
    expect(refunds).toBeGreaterThan(-1);
    expect(funds).toBeGreaterThan(refunds);
    expect(supplierPurchases).toBeGreaterThan(funds);
  });

  // 票 04：退款管理板块会计二级项在板块内高亮。
  it('highlights 退款管理 only while the financial group shows the peerRefunds board', () => {
    const active = renderSidebar({ canViewRefundManagement: true, financialView: 'peerRefunds', initialFinancialExpanded: true });
    expect(active).toMatch(/class="sub-nav-item active"[^>]*>退款管理</);
    const inactive = renderSidebar({ canViewRefundManagement: true, financialView: 'suppliers', initialFinancialExpanded: true });
    expect(inactive).toMatch(/class="sub-nav-item "[^>]*>退款管理</);
  });

  it('places 借款还款管理 in the financial group between 退款管理 and 供应商采购结算', () => {
    const html = renderSidebar({
      canViewRefundManagement: true,
      canViewBorrowing: true,
      canViewInventory: true,
      canViewInventoryCost: true,
      canViewSupplierPurchases: true,
      canViewCompanyExpenses: true,
      initialFinancialExpanded: true,
    });
    const refunds = html.indexOf('退款管理');
    const borrowing = html.indexOf('借款还款管理');
    const supplierPurchases = html.indexOf('供应商采购结算');
    expect(refunds).toBeGreaterThan(-1);
    expect(borrowing).toBeGreaterThan(refunds);
    expect(supplierPurchases).toBeGreaterThan(borrowing);
    // 台账组里不再出现借款还款管理。
    expect(html.indexOf('公司台账管理')).toBeGreaterThan(supplierPurchases);
    expect(html.slice(html.indexOf('公司台账管理'))).not.toContain('借款还款管理');
  });

  // 票 03 / 06：发票台账管理从财务组迁到台账组，是台账组的第一项；
  // 公司费用管理排在发票之后、公司信息管理之前，两个旧入口（工资管理/日常费用管理）已删。
  it('places 发票台账管理 first in the ledger group and out of the financial group', () => {
    const html = renderSidebar({
      canViewCompanyExpenses: true,
      canViewInvoices: true,
      canViewCompanyInfo: true,
      initialFinancialExpanded: true,
      companyExpensesExpanded: true,
    });
    const financial = html.indexOf('财务管理');
    const ledger = html.indexOf('公司台账管理');
    expect(financial).toBeGreaterThan(-1);
    expect(ledger).toBeGreaterThan(financial);
    // 财务组（财务管理 → 公司台账管理之间）不再有发票入口。
    expect(html.slice(financial, ledger)).not.toContain('发票台账管理');
    // 台账组三项的固定顺序：发票台账管理 → 公司费用管理 → 公司信息管理。
    const ledgerHtml = html.slice(ledger);
    const invoice = ledgerHtml.indexOf('发票台账管理');
    const companyExpenses = ledgerHtml.indexOf('公司费用管理');
    const companyInfo = ledgerHtml.indexOf('公司信息管理');
    expect(invoice).toBeGreaterThan(-1);
    expect(companyExpenses).toBeGreaterThan(invoice);
    expect(companyInfo).toBeGreaterThan(companyExpenses);
    // 旧的两个一级入口不再出现，财务组也不再出现公司费用付款管理。
    expect(ledgerHtml).not.toContain('工资管理');
    expect(ledgerHtml).not.toContain('日常费用管理');
    expect(html.slice(financial, ledger)).not.toContain('公司费用付款管理');
  });

  it('hides 借款还款管理 without borrowingView permission', () => {
    const html = renderSidebar({ canViewBorrowing: false, initialFinancialExpanded: true });
    expect(html).not.toContain('借款还款管理');
  });
});
