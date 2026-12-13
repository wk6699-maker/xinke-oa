// 导航页面的停留判定与回退目标（纯函数，便于单测与复用）。

import type { PermissionKey } from "../types/domain";

export type AppPage =
  | "dashboard"
  | "clients"
  | "inventory"
  | "financial"
  | "companyExpenses"
  | "dailyExpenses"
  | "companyInfo"
  | "payroll"
  | "borrowing"
  | "users";

export type FinancialView =
  | "funds"
  | "invoices"
  | "approvals"
  | "profit"
  | "suppliers"
  | "supplierPurchases"
  | "supplierReturns"
  | "customerPayments"
  | "reminders"
  | "customerRefunds"
  | "companyExpensePayments";

export interface PageAccessContext {
  canAccess: (permission: PermissionKey) => boolean;
  canViewDashboard: boolean;
  canViewClients: boolean;
  canViewInventory: boolean;
  canViewCompanyExpenses: boolean;
  canViewDailyExpenses: boolean;
  canViewCompanyInfo: boolean;
  canViewUsers: boolean;
  canViewClientProfitAnalysis: boolean;
  canViewCostPaymentStatistics: boolean;
}

export interface PageFallback {
  page: AppPage;
  financialView: FinancialView;
}

/** 当前页面是否可停留（可看到该页面的内容）。 */
export function canStayOnPage(
  page: AppPage,
  financialView: FinancialView,
  context: PageAccessContext,
): boolean {
  if (page === "dashboard") return context.canViewDashboard;
  if (page === "inventory") return context.canViewInventory;
  if (page === "clients") return context.canViewClients;
  // 「费用统计」已并入财务管理的「公司费用付款管理」二级板块，companyExpenses 只剩
  // 旧持久值的兼容形态（readNavigationState 会把它改写成 financial），不再单独成页。
  if (page === "dailyExpenses") return context.canViewDailyExpenses;
  if (page === "companyInfo") return context.canViewCompanyInfo;
  if (page === "payroll") {
    return context.canAccess("payroll") || context.canAccess("payrollOwn");
  }
  if (page === "borrowing") return context.canAccess("borrowingView");
  if (page === "users") return context.canViewUsers;
  if (page === "financial") {
    return canStayOnFinancialView(financialView, context);
  }
  return false;
}

function canStayOnFinancialView(
  financialView: FinancialView,
  context: PageAccessContext,
): boolean {
  if (financialView === "funds") {
    return context.canAccess("fundsView") || context.canAccess("fundsHistoryView");
  }
  if (financialView === "invoices") return context.canAccess("invoiceLedgerView");
  if (financialView === "customerRefunds") return context.canAccess("customerRefunds");
  if (financialView === "reminders") return context.canAccess("financialCustomerReminders");
  if (financialView === "customerPayments") return context.canViewCostPaymentStatistics;
  // 公司费用付款管理并进财务管理分支，沿用公司台账权限键，不新开权限。
  if (financialView === "companyExpensePayments") return context.canViewCompanyExpenses;
  return (
    context.canViewInventory &&
    context.canAccess("inventoryCost") &&
    context.canAccess(
      financialView === "supplierPurchases"
        ? "supplierPurchaseView"
        : financialView === "supplierReturns"
          ? "supplierReturnView"
          : "financialSupplierAccounting",
    )
  );
}

/**
 * 当前页面不可停留时，应切换到的页面；可停留时返回 null。
 * 顺序与 App 既有行为一致：先到资金核实，再到客户回款，最后落到默认页。
 */
export function resolvePageFallback(
  page: AppPage,
  financialView: FinancialView,
  context: PageAccessContext,
): PageFallback | null {
  if (canStayOnPage(page, financialView, context)) return null;
  if (context.canAccess("fundsView") || context.canAccess("fundsHistoryView")) {
    return { page: "financial", financialView: "funds" };
  }
  if (
    context.canAccess("customerRefunds") &&
    !context.canViewDashboard &&
    !context.canViewClients
  ) {
    return { page: "financial", financialView: "customerRefunds" };
  }
  const preferred = preferredPage(context);
  // 公司台账权限的落位是「公司费用付款管理」，它现在挂在财务管理之下。
  if (preferred === "companyExpenses") {
    return { page: "financial", financialView: "companyExpensePayments" };
  }
  return { page: preferred, financialView };
}

function preferredPage(context: PageAccessContext): AppPage {
  if (context.canViewDashboard) return "dashboard";
  if (context.canViewClients) return "clients";
  if (context.canViewCompanyExpenses) return "companyExpenses";
  if (context.canViewDailyExpenses) return "dailyExpenses";
  if (context.canViewCompanyInfo) return "companyInfo";
  if (context.canAccess("payroll") || context.canAccess("payrollOwn")) return "payroll";
  return "users";
}
