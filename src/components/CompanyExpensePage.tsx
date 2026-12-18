/**
 * 公司费用管理页（票 06 起归进公司台账组容器）：两个页签分别是
 * 「日常费用」（录入与管理口径的日常费用列表）、
 * 「工资管理」（独立工资管理页的完整能力，由外层注入懒加载的 PayrollPanel）。
 * 票 03：原「工资记录」页签（工资付款登记）已迁到财务组「公司费用付款管理」板块。
 */
import { useMemo, useState, type ReactNode } from "react";
import { ExpensesPage } from "./ModulePages";
import { tabRowToolbarContext } from "./tabRowToolbar";
import "./CompanyExpensePage.css";
// 页签行沿用资金账户管理的 .funds-page-tabs，不再自建一套尺寸与选中样式。
import "./FundsAccounts.css";

export type ExpenseTab = "daily" | "payroll";

/** 页签顺序固定：日常费用、工资管理。 */
export const expenseTabs: ReadonlyArray<{ key: ExpenseTab; label: string }> = [
  { key: "daily", label: "日常费用" },
  { key: "payroll", label: "工资管理" },
];

export function isExpenseTab(value: unknown): value is ExpenseTab {
  return value === "daily" || value === "payroll";
}

export default function CompanyExpensePage({
  canViewPayroll,
  canViewDaily = true,
  dailyContent,
  payrollManagementContent,
  tab: tabProp,
  onTabChange,
}: {
  canViewPayroll: boolean;
  /** 日常费用权限：没有它、但有工资权限时默认落到工资管理页签，不留空白日常费用页。 */
  canViewDaily?: boolean;
  /** 日常费用页签的内容：由外层传入完整的日常费用列表（含付款三列与登记付款入口）。 */
  dailyContent?: ReactNode;
  /** 工资管理页签的内容：由外层传入懒加载的工资管理面板，与独立「工资管理」页同法装配。 */
  payrollManagementContent?: ReactNode;
  /** 当前页签；不传则组件自管（默认日常费用）。受控形态让资金核实的来源编号能指定落在哪个页签。 */
  tab?: ExpenseTab;
  onTabChange?: (next: ExpenseTab) => void;
}) {
  const [ownTab, setOwnTab] = useState<ExpenseTab>("daily");
  const [dailySlot, setDailySlot] = useState<HTMLDivElement | null>(null);
  const [payrollSlot, setPayrollSlot] = useState<HTMLDivElement | null>(null);
  // 快照/来源给来的值不可信（旧键或已删除的键）时回到日常费用，避免渲染出空白页签。
  const requestedTab: ExpenseTab = isExpenseTab(tabProp) ? tabProp : ownTab;
  // 票 06 遗留①：没有工资权限时页签行整体不渲染，但受控值仍可能停在工资页签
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
  // 只有活跃页签拿得到槽位；隐藏的页签维持空槽位（工具条不渲染在板块外，也不在隐藏面板里重复一份）。
  const dailyToolbar = useMemo(
    () => ({ slot: tab === "daily" ? dailySlot : null, embedded: true }),
    [tab, dailySlot],
  );
  const payrollToolbar = useMemo(
    () => ({ slot: tab === "payroll" ? payrollSlot : null, embedded: true }),
    [tab, payrollSlot],
  );
  return (
    <ExpensesPage>
      <section className="company-expense-payments-page">
        {canViewPayroll && (
          <div className="funds-tabs-row tab-row-with-toolbar">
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
            {tab === "daily" && (
              <div
                className="inventory-toolbar funds-page-toolbar daily-expenses-toolbar tab-row-toolbar"
                ref={setDailySlot}
                aria-label="公司费用管理工具栏"
              />
            )}
            {tab === "payroll" && (
              <div className="panel-head payroll-toolbar tab-row-toolbar" ref={setPayrollSlot} aria-label="公司费用管理工资工具栏" />
            )}
          </div>
        )}
        {tab === "daily" && (
          <tabRowToolbarContext.Provider value={canViewPayroll ? dailyToolbar : { slot: null, embedded: false }}>
            {dailyContent}
          </tabRowToolbarContext.Provider>
        )}
        {tab === "payroll" && (
          <tabRowToolbarContext.Provider value={canViewPayroll ? payrollToolbar : { slot: null, embedded: false }}>
            {payrollManagementContent}
          </tabRowToolbarContext.Provider>
        )}
      </section>
    </ExpensesPage>
  );
}
