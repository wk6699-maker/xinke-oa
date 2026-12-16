import { lazy } from "react";
import type { PageAssemblyContext } from "./PageViewContext";
import CompanyExpensePage from "../CompanyExpensePage";
import { DeferredModule } from "../DeferredModule";
import { DailyExpensesPanel } from "./DailyExpensesView";

const PayrollPanel = lazy(() => import("../PayrollPanel").then((module) => ({ default: module.PayrollPanel })));

/**
 * 工资管理页签的接入参数：与独立「工资管理」页（src/components/pages/PayrollView.tsx）完全一致，
 * 权限判断、当前用户、只读与改动通知都原样透传，板块内不另立一套口径。
 */
export function payrollManagementProps(ctx: PageAssemblyContext) {
  const session = ctx.session;
  return {
    apiFetch: ctx.apiFetch,
    canAccess: ctx.canAccess,
    userId: session.id,
    readOnly: session.role === "查看者",
    onChanged: () => {
      void ctx.serverSync.pollNow();
    },
  };
}

/**
 * 公司费用管理：两个页签——日常费用复用日常费用列表本体（录入与管理口径），
 * 工资管理复用独立工资管理页的完整面板（懒加载，装配口径与之相同）。
 * 票 03：原「工资记录」页签（工资付款登记）已迁到财务组「公司费用付款管理」板块。
 */
export function CompanyExpenseView({ ctx }: { ctx: PageAssemblyContext }) {
  if (!ctx.canViewCompanyExpenses) return null;
  const canViewPayroll = ctx.canAccess("payroll") || ctx.canAccess("payrollOwn");
  const session = ctx.session;
  // key 与独立工资管理页一致：切账号或权限面变化时重新拉数据，避免复用上一账号的工资条。
  const payrollManagementContent = canViewPayroll ? (
    <DeferredModule name="工资管理">
      <PayrollPanel
        key={`${session.id}:${ctx.payrollPermissions
          .map((permission: { key: string }) => (ctx.canAccess(permission.key as never) ? "1" : "0"))
          .join("")}`}
        {...payrollManagementProps(ctx)}
      />
    </DeferredModule>
  ) : undefined;
  return (
    <>
      <CompanyExpensePage
        canViewPayroll={canViewPayroll}
        canViewDaily={ctx.canAccess("dailyExpenses")}
        dailyContent={<DailyExpensesPanel ctx={ctx} heading="日常费用" />}
        payrollManagementContent={payrollManagementContent}
        tab={ctx.companyExpenseTab}
        onTabChange={ctx.setCompanyExpenseTab}
      />
    </>
  );
}
