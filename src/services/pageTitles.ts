// 顶栏标题与眉标的纯映射（#19 批 6c）：从 App.tsx 内联三元链抽出，行为不变。

export type PageTitleContext = {
  selected: boolean;
  financialView: string;
  inventoryView: string;
  inventoryTabs: ReadonlyArray<readonly string[]>;
};

export function pageEyebrow(active: string): string {
  return active === "dashboard"
    ? "OVERVIEW"
    : active === "clients"
      ? "CLIENTS"
      : active === "financial"
        ? "FINANCE"
        : active === "inventory"
          ? "INVENTORY"
          : active === "companyExpenses"
            ? "COMPANY EXPENSES"
            : active === "dailyExpenses"
              ? "DAILY EXPENSES"
              : active === "companyInfo"
                ? "COMPANY INFORMATION"
                : active === "payroll"
                  ? "PAYROLL"
                  : active === "borrowing"
                    ? "BORROWING"
                    : "ACCESS CONTROL";
}

export function pageTitle(active: string, context: PageTitleContext): string {
  if (active === "dashboard") return "业务总览";
  if (active === "clients") return context.selected ? "客户详情" : "客户管理";
  if (active === "financial") {
    const financialView = context.financialView;
    return financialView === "funds"
      ? "资金账户管理"
      : financialView === "invoices"
        ? "发票台账管理"
        : financialView === "approvals"
          ? "付款审批"
          : financialView === "customerRefunds"
            ? "客户退款管理"
            : financialView === "reminders"
              ? "客户收款提醒"
              : financialView === "profit"
                ? "客户利润分析"
                : financialView === "customerPayments"
                  ? "客户零星付款管理"
                  : financialView === "companyExpensePayments"
                    ? "公司费用付款管理"
                    : financialView === "supplierPurchases"
                      ? "供应商采购结算"
                      : financialView === "supplierReturns"
                        ? "供应商退款管理"
                        : "供应商往来统计";
  }
  if (active === "inventory") {
    const inventoryView = context.inventoryView;
    if (
      inventoryView === "customerReturns" ||
      inventoryView === "supplierReturns" ||
      inventoryView === "returns"
    ) {
      return "退货管理";
    }
    if (["stock", "devices"].includes(inventoryView)) return "库存管理";
    if (inventoryView === "summary") return "统计概览";
    if (inventoryView === "drafts") return "待确认草稿";
    return (
      context.inventoryTabs.find(([key]) => key === inventoryView)?.[1] ??
      "进销存管理"
    );
  }
  if (active === "companyExpenses") return "公司台账管理";
  if (active === "dailyExpenses") return "日常费用管理";
  if (active === "companyInfo") return "公司信息管理";
  if (active === "payroll") return "工资管理";
  if (active === "borrowing") return "借款还款管理";
  return "权限管理";
}
