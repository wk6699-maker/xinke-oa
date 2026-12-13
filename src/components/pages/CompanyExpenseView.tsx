import { useState } from "react";
import type { PageAssemblyContext } from "./PageViewContext";
import CompanyExpensePage from "../CompanyExpensePage";
import { PayrollPaymentDialog } from "../PayrollPaymentDialog";
import { DailyExpensesPanel } from "./DailyExpensesView";
import type { PayrollRecord } from "../../types/payroll";

/**
 * 公司费用付款管理：日常费用页签复用日常费用列表本体（含付款三列与登记付款弹窗），
 * 工资记录页签复用工资汇总并提供登记工资付款。
 */
export function CompanyExpenseView({ ctx }: { ctx: PageAssemblyContext }) {
  const [paying, setPaying] = useState<PayrollRecord | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  if (!ctx.canViewCompanyExpenses) return null;
  const canPayPayroll = ctx.canAccess("payrollPay") && ctx.session?.role !== "查看者";
  return (
    <>
      <CompanyExpensePage
        collapsed={ctx.companyExpenseCollapsed}
        onToggleCollapse={() => ctx.setCompanyExpenseCollapsed((current: boolean) => !current)}
        formatMoney={ctx.money}
        canViewPayroll={ctx.canAccess("payroll") || ctx.canAccess("payrollOwn")}
        apiFetch={ctx.apiFetch}
        dailyContent={<DailyExpensesPanel ctx={ctx} heading="日常费用" />}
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
