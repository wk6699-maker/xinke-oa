import { useState } from "react";
import { Banknote, ChevronDown } from "lucide-react";
import type { PageAssemblyContext } from "./PageViewContext";
import { CompanyPayrollSummary } from "../CompanyPayrollSummary";
import { PayrollPaymentDialog } from "../PayrollPaymentDialog";
import type { PayrollRecord } from "../../types/payroll";

/**
 * 公司费用付款管理「工资登记付款」页签（票 03）：原台账组「工资记录」页签整体搬迁，
 * 组件口径不变 —— 折叠面板 + 工资记录汇总（两张卡、六列表格、月份区间与状态筛选）+
 * 登记工资付款弹窗。来源筛选与清除沿用资金核实带来的 `fundsSourceFocus`。
 */
export function ExpensePaymentPayrollPanel({ ctx }: { ctx: PageAssemblyContext }) {
  const [collapsed, setCollapsed] = useState(true);
  const [paying, setPaying] = useState<PayrollRecord | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const canPay = ctx.canAccess("payrollPay") && ctx.session?.role !== "查看者";
  const sourceId =
    ctx.fundsSourceFocus?.type === "payrollPayment" ? ctx.fundsSourceFocus.id : undefined;
  return (
    <>
      <section
        className={
          "panel dashboard-panel company-expense-analysis-panel " +
          (collapsed ? "is-collapsed" : "")
        }
      >
        <div className="panel-head company-expense-analysis-head">
          <button
            className="panel-collapse-head"
            onClick={() => setCollapsed((current) => !current)}
            aria-expanded={!collapsed}
          >
            <div>
              <h3>工资记录</h3>
              <span>按月份与状态汇总工资费用 · 草稿以外计入，已发放按已核实明细</span>
            </div>
            <ChevronDown size={17} />
          </button>
          <Banknote size={18} aria-hidden="true" />
        </div>
        <div className="profit-analysis-body company-expense-analysis-body">
          <CompanyPayrollSummary
            apiFetch={ctx.apiFetch}
            formatMoney={ctx.money}
            canPay={canPay}
            onPay={setPaying}
            reloadToken={reloadToken}
            sourceId={sourceId}
            onClearSource={() => ctx.setFundsSourceFocus(null)}
          />
        </div>
      </section>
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
