import { useContext, useState } from "react";
import type { PageAssemblyContext } from "./PageViewContext";
import { CompanyPayrollSummary } from "../CompanyPayrollSummary";
import { PayrollPaymentDialog } from "../PayrollPaymentDialog";
import { expensePaymentToolbarContext } from "../expensePaymentToolbar";
import type { PayrollRecord } from "../../types/payroll";

/**
 * 公司费用付款管理「工资登记付款」页签（票 03）：原台账组「工资记录」页签整体搬迁，
 * 界面口径与「日常费用登记付款」统一 —— 不再套可折叠面板：筛选 / 搜索 / 全部状态 / 导出
 * 搬去板块标题行，下面直接是汇总卡与表格；登记工资付款弹窗与来源筛选沿用原口径。
 */
export function ExpensePaymentPayrollPanel({ ctx }: { ctx: PageAssemblyContext }) {
  const [paying, setPaying] = useState<PayrollRecord | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const toolbar = useContext(expensePaymentToolbarContext);
  const canPay = ctx.canAccess("payrollPay") && ctx.session?.role !== "查看者";
  const sourceId =
    ctx.fundsSourceFocus?.type === "payrollPayment" ? ctx.fundsSourceFocus.id : undefined;
  return (
    <>
      <section className="daily-expenses-page payroll-payment-page">
        <CompanyPayrollSummary
          apiFetch={ctx.apiFetch}
          formatMoney={ctx.money}
          canPay={canPay}
          onPay={setPaying}
          onView={setPaying}
          reloadToken={reloadToken}
          sourceId={sourceId}
          onClearSource={() => ctx.setFundsSourceFocus(null)}
          toolbarSlot={toolbar.slot}
          toolbarEmbedded={toolbar.embedded}
        />
      </section>
      {paying && (
        <PayrollPaymentDialog
          record={paying}
          apiFetch={ctx.apiFetch}
          canEditPayment={ctx.canAccess("payrollEdit") && ctx.session?.role !== "查看者"}
          canDeletePayment={ctx.canAccess("payrollDelete") && ctx.session?.role !== "查看者"}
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
