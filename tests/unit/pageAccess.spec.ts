import { describe, expect, it } from "vitest";
import {
  canStayOnPage,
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
    const invoices = context({ canAccess: (key) => key === "invoiceLedgerView" });
    expect(canStayOnPage("financial", "invoices", invoices)).toBe(true);
    const supplier = context({
      canViewInventory: true,
      canAccess: (key) => key === "inventoryCost" || key === "supplierPurchaseView",
    });
    expect(canStayOnPage("financial", "supplierPurchases", supplier)).toBe(true);
    expect(canStayOnPage("financial", "suppliers", supplier)).toBe(false);
  });

  it("客户回款沿用回款统计权限（现状语义）", () => {
    const allowed = context({ canViewCostPaymentStatistics: true });
    expect(canStayOnPage("financial", "customerPayments", allowed)).toBe(true);
    const moneyOnly = context({ canAccess: (key) => key === "customerPayments" });
    expect(canStayOnPage("financial", "customerPayments", moneyOnly)).toBe(false);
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

  it("仅有客户回款权限且看不到主页与客户时落到客户回款", () => {
    const ctx = context({ canAccess: (key) => key === "customerRefunds" });
    expect(resolvePageFallback("users", "funds", ctx)).toEqual({
      page: "financial",
      financialView: "customerRefunds",
    } satisfies PageFallback);
  });

  it("都没有时按默认页顺序落位", () => {
    const ctx = context({ canViewDailyExpenses: true });
    expect(resolvePageFallback("dashboard", "funds", ctx)).toEqual({
      page: "dailyExpenses",
      financialView: "funds",
    } satisfies PageFallback);
  });
});
