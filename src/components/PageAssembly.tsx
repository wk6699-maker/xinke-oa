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
import { InvoiceLedgerView } from "./pages/InvoiceLedgerView";
import { RootModals } from "./modals/RootModals";
import { resolveCompanyExpenseView } from "../services/pageAccess";

export type { PageAssemblyContext } from "./pages/PageViewContext";

/**
 * 页面装配：按当前激活的页面分发到独立视图模块，并统一渲染根级弹窗。
 * 每个页面视图只接收 ctx，内部自行判断各自的权限与空态。
 */
export function usePageAssembly(ctx: PageAssemblyContext): ReactNode {
  if (!ctx.session) return null;
  const companyExpenseView = resolveCompanyExpenseView(ctx.companyExpenseView);
  return (
    <>
      {ctx.active === "dashboard" && <DashboardView ctx={ctx} />}
      {ctx.active === "financial" && ctx.financialView === "borrowing" && <BorrowingView ctx={ctx} />}
      {ctx.active === "payroll" && <PayrollView ctx={ctx} />}
      {ctx.active === "companyInfo" && <CompanyInfoView ctx={ctx} />}
      {ctx.active === "dailyExpenses" && <DailyExpensesView ctx={ctx} />}
      {ctx.active === "financial" && ctx.financialView === "profit" && <ProfitView ctx={ctx} />}
      {ctx.active === "financial" && ctx.financialView === "companyExpensePayments" && <CompanyExpenseView ctx={ctx} />}
      {/* 台账组是容器：一级值只表示「在台账组里」，落在哪一页由二级值决定。
          非法/缺失的二级值由 resolveCompanyExpenseView 收敛到默认子视图，不留白屏。 */}
      {ctx.active === "companyExpenses" && companyExpenseView === "companyInfo" && <CompanyInfoView ctx={ctx} />}
      {ctx.active === "companyExpenses" && companyExpenseView === "invoices" && (
        <InvoiceLedgerView onOpenClient={ctx.invoiceHandlers?.onOpenClient} onOpenSource={ctx.invoiceHandlers?.onOpenSource} onAddClient={ctx.invoiceHandlers?.onAddClient} />
      )}
      {ctx.active === "companyExpenses" && companyExpenseView !== "companyInfo" && companyExpenseView !== "invoices" && <CompanyExpenseView ctx={ctx} />}
      {ctx.active === "clients" && <ClientsView ctx={ctx} />}
      {ctx.active === "users" && <UsersView ctx={ctx} />}
      <RootModals ctx={ctx} />
    </>
  );
}
