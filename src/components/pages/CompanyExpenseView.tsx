import { lazy, useState } from "react";
import type { PageAssemblyContext } from "./PageViewContext";
import CompanyExpensePage from "../CompanyExpensePage";
import { DeferredModule } from "../DeferredModule";
import { PayrollPaymentDialog } from "../PayrollPaymentDialog";
import { DailyExpensesPanel } from "./DailyExpensesView";
import type { PayrollRecord } from "../../types/payroll";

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
 * 公司费用管理：三个页签——日常费用复用日常费用列表本体（含付款三列与登记付款弹窗），
 * 工资管理复用独立工资管理页的完整面板（懒加载，装配口径与之相同），
 * 工资记录复用工资汇总并提供登记工资付款。
 */
export function CompanyExpenseView({ ctx }: { ctx: PageAssemblyContext }) {
  const [paying, setPaying] = useState<PayrollRecord | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  if (!ctx.canViewCompanyExpenses) return null;
  const canViewPayroll = ctx.canAccess("payroll") || ctx.canAccess("payrollOwn");
  const canPayPayroll = ctx.canAccess("payrollPay") && ctx.session?.role !== "查看者";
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
        collapsed={ctx.companyExpenseCollapsed}
        onToggleCollapse={() => ctx.setCompanyExpenseCollapsed((current: boolean) => !current)}
        formatMoney={ctx.money}
        canViewPayroll={canViewPayroll}
        canViewDaily={ctx.canAccess("dailyExpenses")}
        apiFetch={ctx.apiFetch}
        dailyContent={<DailyExpensesPanel ctx={ctx} heading="日常费用" />}
        payrollManagementContent={payrollManagementContent}
        canPayPayroll={canPayPayroll}
        onPayPayroll={setPaying}
        payrollReloadToken={reloadToken}
        payrollSourceId={
          ctx.fundsSourceFocus?.type === "payrollPayment"
            ? ctx.fundsSourceFocus.id
            : undefined
        }
        onClearPayrollSource={() => ctx.setFundsSourceFocus(null)}
        tab={ctx.companyExpenseTab}
        onTabChange={ctx.setCompanyExpenseTab}
      />
      {paying && (
        <PayrollPaymentDialog
          record={paying}
          apiFetch={ctx.apiFetch}
          onClose={() => setPaying(null)}
          onSaved={async () => {
            setReloadToken((current) => current + 1);
            await ctx.serverSync.pollNow();
          }}
        />
      )}
    </>
  );
}
