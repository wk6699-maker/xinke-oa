// 导航页面的停留判定与回退目标（纯函数，便于单测与复用）。

import type { PermissionKey } from "../types/domain";

export type AppPage =
  | "dashboard"
  | "clients"
  | "inventory"
  | "financial"
  | "companyExpenses"
  | "companyInfo"
  | "users";

export type FinancialView =
  | "funds"
  | "approvals"
  | "profit"
  | "suppliers"
  | "supplierPurchases"
  | "customerPayments"
  | "reminders"
  | "peerRefunds"
  | "borrowing"
  | "expensePayments";

/** 公司费用付款管理（financial + expensePayments）的两个页签。 */
export type ExpensePaymentTab = "daily" | "payroll";

const expensePaymentTabs: readonly ExpensePaymentTab[] = ["daily", "payroll"];

export function isExpensePaymentTab(value: unknown): value is ExpensePaymentTab {
  return typeof value === "string" && (expensePaymentTabs as readonly string[]).includes(value);
}

/** 公司费用付款管理板块对外可见性：两个付款权限键的并集（不新增权限键）。 */
export function canViewExpensePayments(
  context: Pick<PageAccessContext, "canAccess">,
): boolean {
  return context.canAccess("dailyExpensePay") || context.canAccess("payrollPay");
}

/**
 * 新板块页签的落点：当前页签仍有权限就留在原地，否则停在有权限的第一个
 * （日常费用登记付款优先，其次工资登记付款）。
 */
export function resolveExpensePaymentTab(
  context: Pick<PageAccessContext, "canAccess">,
  current?: unknown,
): ExpensePaymentTab {
  const visible = (tab: ExpensePaymentTab) =>
    tab === "daily" ? context.canAccess("dailyExpensePay") : context.canAccess("payrollPay");
  if (isExpensePaymentTab(current) && visible(current)) return current;
  return context.canAccess("dailyExpensePay") ? "daily" : "payroll";
}

/**
 * 公司台账管理（`companyExpenses`）的二级子视图，与 `financialView` 同构。
 * 台账组是「一个一级页面 + 二级子视图」的容器，`active` 只表达容器，
 * 具体落在哪一页由这个值决定。
 */
export type CompanyExpenseView = "invoices" | "companyExpensePayments" | "companyInfo";

const companyExpenseViews: CompanyExpenseView[] = [
  "invoices",
  "companyExpensePayments",
  "companyInfo",
];

/** 容器分发不成立时的落点：任何非法值都收敛到这里，保证不留白屏。 */
export const defaultCompanyExpenseView: CompanyExpenseView = "companyExpensePayments";

export function isCompanyExpenseView(value: unknown): value is CompanyExpenseView {
  return companyExpenseViews.some((view) => view === value);
}

/** 把任意来源（localStorage、旧持久值）的二级视图值收敛到白名单内。 */
export function resolveCompanyExpenseView(value: unknown): CompanyExpenseView {
  return isCompanyExpenseView(value) ? value : defaultCompanyExpenseView;
}

/** 进入台账组容器的落点：一级值固定在容器上，二级值沿用给定值或默认值。 */
export function companyExpensesLanding(view?: unknown): {
  page: AppPage;
  companyExpenseView: CompanyExpenseView;
} {
  return { page: "companyExpenses", companyExpenseView: resolveCompanyExpenseView(view) };
}

/**
 * 台账组一级按钮的点击结果：票 04 起它只切换子菜单展开态，不替用户跳页——
 * 当前页与当前子视图原样保留（非法子视图也不在这一步收敛），收敛交给落点函数。
 */
export function companyExpensesParentToggle(
  expanded: boolean,
  active: AppPage,
  companyExpenseView: CompanyExpenseView,
): { expanded: boolean; page: AppPage; companyExpenseView: CompanyExpenseView } {
  return { expanded: !expanded, page: active, companyExpenseView };
}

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

/** 退款管理板块（客户退款 + 供应商退款两页签）对外可见性的并集。 */
export function canViewRefundManagement(
  context: Pick<PageAccessContext, "canAccess" | "canViewInventory">,
): boolean {
  return (
    context.canAccess("customerRefunds") ||
    (context.canViewInventory &&
      context.canAccess("inventoryCost") &&
      context.canAccess("supplierReturnView"))
  );
}

export interface PageFallback {
  page: AppPage;
  financialView: FinancialView;
  companyExpenseView?: CompanyExpenseView;
  /** 回退到公司费用付款管理时该落到的页签。 */
  expensePaymentTab?: ExpensePaymentTab;
}

/** 当前页面是否可停留（可看到该页面的内容）。 */
export function canStayOnPage(
  page: AppPage,
  financialView: FinancialView,
  context: PageAccessContext,
  companyExpenseView?: unknown,
): boolean {
  if (page === "dashboard") return context.canViewDashboard;
  if (page === "inventory") return context.canViewInventory;
  if (page === "clients") return context.canViewClients;
  // 台账组容器：一级值只表示「在台账组里」，能否停留按当前子视图逐项判。
  if (page === "companyExpenses") {
    return canStayOnCompanyExpenseView(resolveCompanyExpenseView(companyExpenseView), context);
  }
  // companyInfo 作为独立 page 值是旧持久值的兼容形态，判定并入容器的 companyInfo 子视图。
  if (page === "companyInfo") return canStayOnCompanyExpenseView("companyInfo", context);
  if (page === "users") return context.canViewUsers;
  if (page === "financial") {
    return canStayOnFinancialView(financialView, context);
  }
  return false;
}

function canStayOnCompanyExpenseView(
  view: CompanyExpenseView,
  context: PageAccessContext,
): boolean {
  if (view === "companyInfo") return context.canViewCompanyInfo;
  if (view === "invoices") return context.canAccess("invoiceLedgerView");
  // 票 06：公司费用管理把工资与日常费用两个旧入口收进来，准入取四键并集，
  // 否则只有「查看本人工资条」权限的账号停在容器里会被回退掉。
  return (
    context.canViewCompanyExpenses ||
    context.canAccess("payroll") ||
    context.canAccess("payrollOwn") ||
    context.canViewDailyExpenses
  );
}

function canStayOnFinancialView(
  financialView: FinancialView,
  context: PageAccessContext,
): boolean {
  if (financialView === "funds") {
    return context.canAccess("fundsView") || context.canAccess("fundsHistoryView");
  }
  if (financialView === "reminders") return context.canAccess("financialCustomerReminders");
  if (financialView === "customerPayments") return context.canViewCostPaymentStatistics;
  // 借款还款管理已从一级页面迁入财务管理组的二级视图。
  if (financialView === "borrowing") return context.canAccess("borrowingView");
  // 退款管理是客户退款与供应商退款合并后的板块：两个旧板块的可见性并集。
  if (financialView === "peerRefunds") return canViewRefundManagement(context);
  // 公司费用付款管理：两个付款权限键的并集，只看付款键。
  if (financialView === "expensePayments") return canViewExpensePayments(context);
  return (
    context.canViewInventory &&
    context.canAccess("inventoryCost") &&
    context.canAccess(
      financialView === "supplierPurchases" ? "supplierPurchaseView" : "financialSupplierAccounting",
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
  companyExpenseView?: unknown,
  expensePaymentTab?: unknown,
): PageFallback | null {
  if (canStayOnPage(page, financialView, context, companyExpenseView)) return null;
  if (context.canAccess("fundsView") || context.canAccess("fundsHistoryView")) {
    return { page: "financial", financialView: "funds" };
  }
  if (canViewRefundManagement(context) && !context.canViewDashboard && !context.canViewClients) {
    return { page: "financial", financialView: "peerRefunds" };
  }
  const preferred = preferredPage(context);
  // 台账组自己的容器，不再改写成财务管理的二级板块。
  if (preferred === "companyExpenses") {
    return {
      page: "companyExpenses",
      financialView,
      companyExpenseView: preferredCompanyExpenseView(context, companyExpenseView),
    };
  }
  // 只有退款管理权限时，落点是财务管理的退款管理板块；其次才是借款还款。
  if (preferred === "financial") {
    if (canViewRefundManagement(context)) {
      return { page: "financial", financialView: "peerRefunds" };
    }
    if (context.canAccess("borrowingView")) {
      return { page: "financial", financialView: "borrowing" };
    }
    if (canViewExpensePayments(context)) {
      return {
        page: "financial",
        financialView: "expensePayments",
        expensePaymentTab: resolveExpensePaymentTab(context, expensePaymentTab),
      };
    }
  }
  return { page: preferred, financialView };
}

function preferredPage(context: PageAccessContext): AppPage {
  if (context.canViewDashboard) return "dashboard";
  if (context.canViewClients) return "clients";
  // 台账组的五个旧落点（公司费用、日常费用、公司信息、发票台账、工资）票 06 起
  // 全部合并为同一个容器落点；进容器后落到哪个子视图由 companyExpenseView 区分。
  if (
    context.canViewCompanyExpenses ||
    context.canViewDailyExpenses ||
    context.canViewCompanyInfo ||
    context.canAccess("invoiceLedgerView") ||
    context.canAccess("payroll") ||
    context.canAccess("payrollOwn")
  ) {
    return "companyExpenses";
  }
  if (canViewRefundManagement(context)) return "financial";
  if (context.canAccess("borrowingView")) return "financial";
  if (canViewExpensePayments(context)) return "financial";
  return "users";
}

/** 容器回退时该落在哪个子视图：当前子视图仍可停留就留在原地，否则按权限挑一个。 */
function preferredCompanyExpenseView(
  context: PageAccessContext,
  current?: unknown,
): CompanyExpenseView {
  if (isCompanyExpenseView(current) && canStayOnCompanyExpenseView(current, context)) {
    return current;
  }
  if (context.canViewCompanyExpenses) return "companyExpensePayments";
  if (context.canViewCompanyInfo) return "companyInfo";
  if (context.canAccess("invoiceLedgerView")) return "invoices";
  return defaultCompanyExpenseView;
}
