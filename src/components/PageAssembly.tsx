import { type ReactNode } from "react";
import type { PageAssemblyContext } from "./pages/PageViewContext";
import { DashboardView } from "./pages/DashboardView";
import { BorrowingView } from "./pages/BorrowingView";
import { CompanyExpenseView } from "./pages/CompanyExpenseView";
import { PayrollView } from "./pages/PayrollView";
import { CompanyInfoView } from "./pages/CompanyInfoView";
import { DailyExpensesView } from "./pages/DailyExpensesView";
import { ProfitView } from "./pages/ProfitView";
import { ClientsView } from "./pages/ClientsView";
import { UsersView } from "./pages/UsersView";
import { RootModals } from "./modals/RootModals";

export type { PageAssemblyContext } from "./pages/PageViewContext";

/**
 * 页面装配：按当前激活的页面分发到独立视图模块，并统一渲染根级弹窗。
 * 每个页面视图只接收 ctx，内部自行判断各自的权限与空态。
 */
export function usePageAssembly(ctx: PageAssemblyContext): ReactNode {
  if (!ctx.session) return null;
  return (
    <>
      {ctx.active === "dashboard" && <DashboardView ctx={ctx} />}
      {ctx.active === "borrowing" && <BorrowingView ctx={ctx} />}
      {ctx.active === "payroll" && <PayrollView ctx={ctx} />}
      {ctx.active === "companyInfo" && <CompanyInfoView ctx={ctx} />}
      {ctx.active === "dailyExpenses" && <DailyExpensesView ctx={ctx} />}
      {ctx.active === "financial" && ctx.financialView === "profit" && <ProfitView ctx={ctx} />}
      {ctx.active === "financial" && ctx.financialView === "companyExpensePayments" && <CompanyExpenseView ctx={ctx} />}
      {ctx.active === "clients" && <ClientsView ctx={ctx} />}
      {ctx.active === "users" && <UsersView ctx={ctx} />}
      <RootModals ctx={ctx} />
    </>
  );
}
