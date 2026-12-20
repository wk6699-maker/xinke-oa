/**
 * 公司费用管理页（票 06 起归进公司台账组容器）：两个页签分别是
 * 「日常费用」（录入与管理口径的日常费用列表）、
 * 「工资管理」（独立工资管理页的完整能力，由外层注入懒加载的 PayrollPanel）。
 * 票 03：原「工资记录」页签（工资付款登记）已迁到财务组「公司费用付款管理」板块。
 */
import { useMemo, useState, type ReactNode } from "react";
import { ExpensesPage } from "./ModulePages";
import { boardHeaderToolbarContext, boardTabActionsContext } from "./boardHeaderToolbar";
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
  /** 当前页签；不传则组件自管（默认日常费用）。受控形态让账户流水页的来源编号能指定落在哪个页签。 */
  tab?: ExpenseTab;
  onTabChange?: (next: ExpenseTab) => void;
}) {
  const [ownTab, setOwnTab] = useState<ExpenseTab>("daily");
  const [toolbarSlot, setToolbarSlot] = useState<HTMLDivElement | null>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLDivElement | null>(null);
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
  // 头签行只有一个槽位，活跃页签的控件投进来；非活跃页签拿到空槽位，不在隐藏面板里再排一份。
  const dailyToolbar = useMemo(
    () => ({ slot: tab === "daily" ? toolbarSlot : null, embedded: true }),
    [tab, toolbarSlot],
  );
  const payrollToolbar = useMemo(
    () => ({ slot: tab === "payroll" ? toolbarSlot : null, embedded: true }),
    [tab, toolbarSlot],
  );
  // 页签行的操作槽位只属于当前页签；没有页签行（无工资权限）时不给槽位，
  // 内容组件把操作按钮并回工具条，保持原来的一行布局。
  const dailyActions = useMemo(
    () => ({ slot: canViewPayroll && tab === "daily" ? actionsSlot : null }),
    [canViewPayroll, tab, actionsSlot],
  );
  const payrollActions = useMemo(
    () => ({ slot: canViewPayroll && tab === "payroll" ? actionsSlot : null }),
    [canViewPayroll, tab, actionsSlot],
  );
  return (
    <ExpensesPage>
      <section className="financial-record-panel company-expense-payments-page">
        <div className="supplier-accounting-header">
          <h3>公司费用管理</h3>
          <div
            className={
              tab === "daily"
                ? "board-header-toolbar inventory-toolbar funds-page-toolbar daily-expenses-toolbar company-expense-management-toolbar"
                : "board-header-toolbar payroll-toolbar"
            }
            ref={setToolbarSlot}
            aria-label="公司费用管理工具栏"
          />
        </div>
        {canViewPayroll && (
          <div className="funds-tabs-row">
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
            <div className="board-tab-actions" ref={setActionsSlot} aria-label="公司费用管理操作" />
          </div>
        )}
        {tab === "daily" && (
          <boardHeaderToolbarContext.Provider value={dailyToolbar}>
            <boardTabActionsContext.Provider value={dailyActions}>{dailyContent}</boardTabActionsContext.Provider>
          </boardHeaderToolbarContext.Provider>
        )}
        {tab === "payroll" && (
          <boardHeaderToolbarContext.Provider value={payrollToolbar}>
            <boardTabActionsContext.Provider value={payrollActions}>{payrollManagementContent}</boardTabActionsContext.Provider>
          </boardHeaderToolbarContext.Provider>
        )}
      </section>
    </ExpensesPage>
  );
}
