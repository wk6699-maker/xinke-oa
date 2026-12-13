/**
 * 公司费用付款管理页：「日常费用」页签是日常费用列表的完整搬迁（付款三列、登记付款弹窗都在），
 * 「工资记录」页签按月区间与状态汇总工资费用与已发放工资，并可登记工资付款。
 */
import { useState, type ReactNode } from "react";
import { Banknote, ChevronDown } from "lucide-react";
import type { PayrollRecord } from "../types/payroll";
import { ExpensesPage } from "./ModulePages";
import { CompanyPayrollSummary } from "./CompanyPayrollSummary";
import "./CompanyExpensePage.css";

type ExpenseTab = "daily" | "payroll";

export default function CompanyExpensePage({
  collapsed,
  onToggleCollapse,
  formatMoney,
  canViewPayroll,
  apiFetch,
  dailyContent,
  canPayPayroll,
  onPayPayroll,
  payrollReloadToken,
  payrollSourceId,
  onClearPayrollSource,
  tab: tabProp,
  onTabChange,
}: {
  collapsed: boolean;
  onToggleCollapse: () => void;
  formatMoney: (value: number) => string;
  canViewPayroll: boolean;
  apiFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  /** 日常费用页签的内容：由外层传入完整的日常费用列表（含付款三列与登记付款入口）。 */
  dailyContent?: ReactNode;
  /** 工资记录页签能否登记付款。 */
  canPayPayroll?: boolean;
  onPayPayroll?: (record: PayrollRecord) => void;
  /** 工资记录重新拉取的信号：登记完一笔付款后由外层递增。 */
  payrollReloadToken?: number;
  /** 从资金核实页带来的工资记录 id：工资记录页签只显示这一条。 */
  payrollSourceId?: string;
  onClearPayrollSource?: () => void;
  /** 当前页签；不传则组件自管（默认日常费用）。受控形态让资金核实的来源编号能指定落在哪个页签。 */
  tab?: ExpenseTab;
  onTabChange?: (next: ExpenseTab) => void;
}) {
  const [ownTab, setOwnTab] = useState<ExpenseTab>("daily");
  const tab = tabProp ?? ownTab;
  const setTab = (next: ExpenseTab) => {
    if (tabProp === undefined) setOwnTab(next);
    onTabChange?.(next);
  };
  return (
    <ExpensesPage>
      <section className="company-expense-payments-page">
        {canViewPayroll && (
          <div className="company-expense-tabs" role="tablist" aria-label="公司费用付款管理页签">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "daily"}
              onClick={() => setTab("daily")}
            >
              日常费用
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "payroll"}
              onClick={() => setTab("payroll")}
            >
              工资记录
            </button>
          </div>
        )}
        {tab === "payroll" ? (
          <section
            className={
              "panel dashboard-panel company-expense-analysis-panel " +
              (collapsed ? "is-collapsed" : "")
            }
          >
            <div className="panel-head company-expense-analysis-head">
              <button
                className="panel-collapse-head"
                onClick={onToggleCollapse}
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
                apiFetch={apiFetch}
                formatMoney={formatMoney}
                canPay={canPayPayroll}
                onPay={onPayPayroll}
                reloadToken={payrollReloadToken}
                sourceId={payrollSourceId}
                onClearSource={onClearPayrollSource}
              />
            </div>
          </section>
        ) : (
          dailyContent
        )}
      </section>
    </ExpensesPage>
  );
}
