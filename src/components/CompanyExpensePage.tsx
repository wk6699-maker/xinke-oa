/**
 * 公司费用管理页（票 06 起归进公司台账组容器）：三个页签分别是
 * 「日常费用」（日常费用列表的完整搬迁，付款三列、登记付款弹窗都在）、
 * 「工资管理」（独立工资管理页的完整能力，由外层注入懒加载的 PayrollPanel）、
 * 「工资记录」（按月区间与状态汇总工资费用与已发放工资，并可登记工资付款）。
 */
import { useState, type ReactNode } from "react";
import { Banknote, ChevronDown } from "lucide-react";
import type { PayrollRecord } from "../types/payroll";
import { ExpensesPage } from "./ModulePages";
import { CompanyPayrollSummary } from "./CompanyPayrollSummary";
import "./CompanyExpensePage.css";
// 页签行沿用资金账户管理的 .funds-page-tabs，不再自建一套尺寸与选中样式。
import "./FundsAccounts.css";

export type ExpenseTab = "daily" | "payroll" | "payrollRecords";

/**
 * 页签顺序固定：日常费用、工资管理、工资记录。
 * 票 05 起旧键 `payroll`（原指工资记录）改成 `payrollRecords`，`payroll` 只指工资管理。
 */
export const expenseTabs: ReadonlyArray<{ key: ExpenseTab; label: string }> = [
  { key: "daily", label: "日常费用" },
  { key: "payroll", label: "工资管理" },
  { key: "payrollRecords", label: "工资记录" },
];

export function isExpenseTab(value: unknown): value is ExpenseTab {
  return value === "daily" || value === "payroll" || value === "payrollRecords";
}

export default function CompanyExpensePage({
  collapsed,
  onToggleCollapse,
  formatMoney,
  canViewPayroll,
  canViewDaily = true,
  apiFetch,
  dailyContent,
  payrollManagementContent,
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
  /** 日常费用权限：没有它、但有工资权限时默认落到工资管理页签，不留空白日常费用页。 */
  canViewDaily?: boolean;
  apiFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  /** 日常费用页签的内容：由外层传入完整的日常费用列表（含付款三列与登记付款入口）。 */
  dailyContent?: ReactNode;
  /** 工资管理页签的内容：由外层传入懒加载的工资管理面板，与独立「工资管理」页同法装配。 */
  payrollManagementContent?: ReactNode;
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
  // 快照/来源给来的值不可信（旧键或已删除的键）时回到日常费用，避免渲染出空白页签。
  const requestedTab: ExpenseTab = isExpenseTab(tabProp) ? tabProp : ownTab;
  // 票 06 遗留①：没有工资权限时页签行整体不渲染，但受控值仍可能停在工资两页签
  // （旧快照或来源编号带来）。此时回落到日常费用页，不留一个空白内容区。
  const tab: ExpenseTab = !canViewPayroll
    ? "daily"
    : !canViewDaily && requestedTab === "daily"
      ? "payroll"
      : requestedTab;
  const setTab = (next: ExpenseTab) => {
    if (tabProp === undefined) setOwnTab(next);
    onTabChange?.(next);
  };
  return (
    <ExpensesPage>
      <section className="company-expense-payments-page">
        {canViewPayroll && (
          <div className="funds-page-tabs" role="tablist" aria-label="公司费用管理页签">
            {expenseTabs.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {tab === "daily" && dailyContent}
        {tab === "payroll" && payrollManagementContent}
        {tab === "payrollRecords" && (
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
        )}
      </section>
    </ExpensesPage>
  );
}
