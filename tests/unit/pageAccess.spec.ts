import { describe, expect, it } from "vitest";
import {
  canStayOnPage,
  companyExpensesLanding,
  companyExpensesParentToggle,
  resolveCompanyExpenseView,
  resolvePageFallback,
  type PageAccessContext,
  type PageFallback,
} from "../../src/services/pageAccess";

function context(overrides: Partial<PageAccessContext> = {}): PageAccessContext {
  return {
    canAccess: () => false,
    canViewDashboard: false,
    canViewClients: false,
    canViewInventory: false,
    canViewCompanyExpenses: false,
    canViewDailyExpenses: false,
    canViewCompanyInfo: false,
    canViewUsers: false,
    canViewClientProfitAnalysis: false,
    canViewCostPaymentStatistics: false,
    ...overrides,
  };
}

describe("canStayOnPage", () => {
  it("主页们按各自开关判定", () => {
    expect(canStayOnPage("dashboard", "funds", context({ canViewDashboard: true }))).toBe(true);
    expect(canStayOnPage("clients", "funds", context({ canViewClients: true }))).toBe(true);
    expect(canStayOnPage("inventory", "funds", context({ canViewInventory: true }))).toBe(true);
    expect(canStayOnPage("users", "funds", context({ canViewUsers: true }))).toBe(true);
    expect(canStayOnPage("users", "funds", context())).toBe(false);
  });

  it("财务页按具体视图的权限键判定", () => {
    const funds = context({ canAccess: (key) => key === "fundsHistoryView" });
    expect(canStayOnPage("financial", "funds", funds)).toBe(true);
    // 票 03：发票台账已移出台账组，财务组里不再有 invoices 分页；判定走容器子视图。
    const invoices = context({ canAccess: (key) => key === "invoiceLedgerView" });
    expect(canStayOnPage("companyExpenses", "funds", invoices, "invoices")).toBe(true);
    const supplier = context({
      canViewInventory: true,
      canAccess: (key) => key === "inventoryCost" || key === "supplierPurchaseView",
    });
    expect(canStayOnPage("financial", "supplierPurchases", supplier)).toBe(true);
    expect(canStayOnPage("financial", "suppliers", supplier)).toBe(false);
  });

  it("退款管理板块按客户退款与供应商退款两套权限的并集判权", () => {
    const customerOnly = context({ canAccess: (key) => key === "customerRefunds" });
    expect(canStayOnPage("financial", "peerRefunds", customerOnly)).toBe(true);
    const supplierOnly = context({
      canViewInventory: true,
      canAccess: (key) => key === "inventoryCost" || key === "supplierReturnView",
    });
    expect(canStayOnPage("financial", "peerRefunds", supplierOnly)).toBe(true);
    // 缺 inventoryCost 或 supplierReturnView 都不算供应商退款可见。
    expect(
      canStayOnPage(
        "financial",
        "peerRefunds",
        context({ canViewInventory: true, canAccess: (key) => key === "supplierReturnView" }),
      ),
    ).toBe(false);
    expect(canStayOnPage("financial", "peerRefunds", context())).toBe(false);
  });

  it("借款还款管理作为财务管理的二级视图按 borrowingView 判权", () => {
    const borrowing = context({ canAccess: (key) => key === "borrowingView" });
    expect(canStayOnPage("financial", "borrowing", borrowing)).toBe(true);
    expect(canStayOnPage("financial", "borrowing", context())).toBe(false);
  });

  it("客户回款沿用回款统计权限（现状语义）", () => {
    const allowed = context({ canViewCostPaymentStatistics: true });
    expect(canStayOnPage("financial", "customerPayments", allowed)).toBe(true);
    const moneyOnly = context({ canAccess: (key) => key === "customerPayments" });
    expect(canStayOnPage("financial", "customerPayments", moneyOnly)).toBe(false);
  });
});

describe("台账组容器 companyExpenses", () => {
  it("子视图白名单之外的值一律落到确定的默认子视图", () => {
    expect(resolveCompanyExpenseView("invoices")).toBe("invoices");
    expect(resolveCompanyExpenseView("companyExpensePayments")).toBe("companyExpensePayments");
    expect(resolveCompanyExpenseView("companyInfo")).toBe("companyInfo");
    expect(resolveCompanyExpenseView(undefined)).toBe("companyExpensePayments");
    expect(resolveCompanyExpenseView(null)).toBe("companyExpensePayments");
    expect(resolveCompanyExpenseView("dailyExpenses")).toBe("companyExpensePayments");
  });

  it("进台账组的落点固定在容器上，子视图沿用当前值或默认值", () => {
    expect(companyExpensesLanding()).toEqual({
      page: "companyExpenses",
      companyExpenseView: "companyExpensePayments",
    });
    expect(companyExpensesLanding("companyInfo")).toEqual({
      page: "companyExpenses",
      companyExpenseView: "companyInfo",
    });
  });

  it("一级按钮只切换展开态：收起时展开、页与子视图不动", () => {
    expect(companyExpensesParentToggle(false, "clients", "companyExpensePayments")).toEqual({
      expanded: true,
      page: "clients",
      companyExpenseView: "companyExpensePayments",
    });
  });

  it("一级按钮在展开态下点击只收起，仍不跳页", () => {
    expect(companyExpensesParentToggle(true, "companyExpenses", "companyInfo")).toEqual({
      expanded: false,
      page: "companyExpenses",
      companyExpenseView: "companyInfo",
    });
  });

  it("一级按钮不改变非容器页，子视图也原样保留", () => {
    expect(companyExpensesParentToggle(false, "funds", "companyExpensePayments")).toEqual({
      expanded: true,
      page: "funds",
      companyExpenseView: "companyExpensePayments",
    });
  });

  it("容器停留判定按子视图逐项判权限", () => {
    const companyInfoOnly = context({ canViewCompanyInfo: true });
    expect(canStayOnPage("companyExpenses", "funds", companyInfoOnly, "companyInfo")).toBe(true);
    expect(canStayOnPage("companyExpenses", "funds", companyInfoOnly, "invoices")).toBe(false);
    expect(canStayOnPage("companyExpenses", "funds", companyInfoOnly, "companyExpensePayments")).toBe(
      false,
    );
    const expenseOnly = context({ canViewCompanyExpenses: true });
    expect(canStayOnPage("companyExpenses", "funds", expenseOnly, "companyExpensePayments")).toBe(
      true,
    );
    expect(canStayOnPage("companyExpenses", "funds", expenseOnly)).toBe(true);
    const invoiceOnly = context({ canAccess: (key) => key === "invoiceLedgerView" });
    expect(canStayOnPage("companyExpenses", "funds", invoiceOnly, "invoices")).toBe(true);
  });

  it("公司信息作为独立 page 值时走容器分支判定", () => {
    expect(canStayOnPage("companyInfo", "funds", context({ canViewCompanyInfo: true }))).toBe(true);
    expect(canStayOnPage("companyInfo", "funds", context())).toBe(false);
  });
});

describe("resolvePageFallback", () => {
  it("可停留时返回 null", () => {
    expect(resolvePageFallback("clients", "funds", context({ canViewClients: true }))).toBeNull();
  });

  it("有资金视图权限时优先回到资金核实", () => {
    const ctx = context({ canAccess: (key) => key === "fundsView" });
    expect(resolvePageFallback("dashboard", "funds", ctx)).toEqual({
      page: "financial",
      financialView: "funds",
    } satisfies PageFallback);
  });

  it("仅有客户退款权限且看不到主页与客户时落到退款管理板块", () => {
    const ctx = context({ canAccess: (key) => key === "customerRefunds" });
    expect(resolvePageFallback("users", "funds", ctx)).toEqual({
      page: "financial",
      financialView: "peerRefunds",
    } satisfies PageFallback);
  });

  it("仅有供应商退款三键权限时落到同一个退款管理板块", () => {
    const ctx = context({
      canViewInventory: true,
      canAccess: (key) => key === "inventoryCost" || key === "supplierReturnView",
    });
    expect(resolvePageFallback("users", "funds", ctx)).toEqual({
      page: "financial",
      financialView: "peerRefunds",
    } satisfies PageFallback);
  });

  it("只有借款还款权限时落到财务管理的借款还款二级视图", () => {
    const ctx = context({ canAccess: (key) => key === "borrowingView" });
    expect(resolvePageFallback("dashboard", "funds", ctx)).toEqual({
      page: "financial",
      financialView: "borrowing",
    } satisfies PageFallback);
  });

  it("只有日常费用权限时落回台账容器（旧独立页已并入公司费用管理）", () => {
    const ctx = context({ canViewDailyExpenses: true });
    expect(resolvePageFallback("dashboard", "funds", ctx)).toEqual({
      page: "companyExpenses",
      financialView: "funds",
      companyExpenseView: "companyExpensePayments",
    } satisfies PageFallback);
  });

  it("只有「查看本人工资条」权限时也落回台账容器，不再落到旧工资管理页", () => {
    const ctx = context({ canAccess: (key) => key === "payrollOwn" });
    expect(resolvePageFallback("dashboard", "funds", ctx)).toEqual({
      page: "companyExpenses",
      financialView: "funds",
      companyExpenseView: "companyExpensePayments",
    } satisfies PageFallback);
  });

  it("只有员工工资权限时同样落回台账容器", () => {
    const ctx = context({ canAccess: (key) => key === "payroll" });
    expect(resolvePageFallback("dashboard", "funds", ctx)).toEqual({
      page: "companyExpenses",
      financialView: "funds",
      companyExpenseView: "companyExpensePayments",
    } satisfies PageFallback);
  });

  it("只有发票权限时落回台账容器的发票子视图", () => {
    const ctx = context({ canAccess: (key) => key === "invoiceLedgerView" });
    expect(resolvePageFallback("users", "funds", ctx)).toEqual({
      page: "companyExpenses",
      financialView: "funds",
      companyExpenseView: "invoices",
    } satisfies PageFallback);
  });

  it("只有台账权限时落回台账容器，不再改写成财务管理", () => {
    const ctx = context({ canViewCompanyExpenses: true });
    expect(resolvePageFallback("dashboard", "funds", ctx)).toEqual({
      page: "companyExpenses",
      financialView: "funds",
      companyExpenseView: "companyExpensePayments",
    } satisfies PageFallback);
  });

  it("容器里的当前子视图没有权限时回退结果指明可用的子视图", () => {
    const ctx = context({ canViewCompanyInfo: true });
    expect(resolvePageFallback("companyExpenses", "funds", ctx, "companyExpensePayments")).toEqual({
      page: "companyExpenses",
      financialView: "funds",
      companyExpenseView: "companyInfo",
    } satisfies PageFallback);
  });
});
