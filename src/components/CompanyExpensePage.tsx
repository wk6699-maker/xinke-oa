/**
 * 公司费用统计页：按时间范围、费用类型和报销人筛选并汇总日常费用记录，支持排序和搜索；
 * 有工资权限时提供「工资记录」页签，按月区间与状态汇总工资费用与已发放工资。
 */
import { useState } from "react";
import { Banknote, ChevronDown, Search } from "lucide-react";
import { ToolbarClear } from "./ui";
import type { DailyExpense } from "../types/domain";
import { DashboardPagination } from "./Common";
import { ExpensesPage } from "./ModulePages";
import { CompanyPayrollSummary } from "./CompanyPayrollSummary";
import "./CompanyExpensePage.css";

type ExpenseTab = "daily" | "payroll";

export type CompanyExpenseFilterState = {
  startDate: string;
  endDate: string;
  expenseType: string;
  reimburser: string;
};

export default function CompanyExpensePage({
  collapsed,
  onToggleCollapse,
  search,
  onSearchChange,
  rows,
  filters,
  onFiltersChange,
  expenseTypes,
  reimbursers,
  total,
  dateDescending,
  onToggleDateSort,
  pageEntries,
  page,
  pageSize,
  pageCount,
  onPageChange,
  onPageSizeChange,
  formatMoney,
  canViewPayroll,
  apiFetch,
}: {
  collapsed: boolean;
  onToggleCollapse: () => void;
  search: string;
  onSearchChange: (value: string) => void;
  rows: DailyExpense[];
  filters: CompanyExpenseFilterState;
  onFiltersChange: (next: CompanyExpenseFilterState) => void;
  expenseTypes: string[];
  reimbursers: string[];
  total: number;
  dateDescending: boolean;
  onToggleDateSort: () => void;
  pageEntries: DailyExpense[];
  page: number;
  pageSize: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  formatMoney: (value: number) => string;
  canViewPayroll: boolean;
  apiFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}) {
  const [tab, setTab] = useState<ExpenseTab>("daily");
  return (
    <ExpensesPage>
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
              <h3>费用统计</h3>
              <span>
                {tab === "payroll"
                  ? "按月份与状态汇总工资费用 · 草稿以外计入，已发放按已核实明细"
                  : `按时间、费用类型和报销人汇总日常费用 · 共 ${rows.length} 条`}
              </span>
            </div>
            <ChevronDown size={17} />
          </button>
          {tab === "daily" && (
            <label className="daily-expense-search company-expense-search" aria-label="搜索费用统计">
              <Search size={15} />
              <input
                value={search}
                onChange={(event) => onSearchChange(event.target.value)}
                placeholder="搜索单据、类型、报销人"
              />
            </label>
          )}
          <Banknote size={18} aria-hidden="true" />
        </div>
        {canViewPayroll && (
          <div className="company-expense-tabs" role="tablist" aria-label="费用统计页签">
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
        <div className="profit-analysis-body company-expense-analysis-body">
          {tab === "payroll" ? (
            <CompanyPayrollSummary apiFetch={apiFetch} formatMoney={formatMoney} />
          ) : (
            <>
          <div
            className="profit-filter-bar company-expense-filter-bar"
            aria-label="费用统计筛选条件"
          >
            <label>
              开始时间
              <input
                type="date"
                value={filters.startDate}
                onChange={(event) =>
                  onFiltersChange({
                    ...filters,
                    startDate: event.target.value,
                  })
                }
              />
            </label>
            <label>
              结束时间
              <input
                type="date"
                min={filters.startDate || undefined}
                value={filters.endDate}
                onChange={(event) =>
                  onFiltersChange({
                    ...filters,
                    endDate: event.target.value,
                  })
                }
              />
            </label>
            <label>
              费用类型
              <select
                value={filters.expenseType}
                onChange={(event) =>
                  onFiltersChange({
                    ...filters,
                    expenseType: event.target.value,
                  })
                }
              >
                <option value="">全部费用类型</option>
                {expenseTypes.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </label>
            <label>
              报销人
              <select
                value={filters.reimburser}
                onChange={(event) =>
                  onFiltersChange({
                    ...filters,
                    reimburser: event.target.value,
                  })
                }
              >
                <option value="">全部报销人</option>
                {reimbursers.map((reimburser) => (
                  <option key={reimburser} value={reimburser}>
                    {reimburser}
                  </option>
                ))}
              </select>
            </label>
            <ToolbarClear
              filtered={!!Object.values(filters).some(Boolean)}
              onClear={() =>
                onFiltersChange({
                  startDate: "",
                  endDate: "",
                  expenseType: "",
                  reimburser: "",
                })
              }
            />
          </div>
          <div className="profit-summary-grid company-expense-summary-grid">
            <div>
              <span>统计费用</span>
              <strong className="red">{formatMoney(total)}</strong>
            </div>
            <div>
              <span>费用笔数</span>
              <strong>{rows.length}</strong>
            </div>
          </div>
          <div className="profit-analysis-table company-expense-analysis-table">
            <div className="profit-analysis-row profit-analysis-head">
              <button
                className="table-sort-button"
                type="button"
                onClick={onToggleDateSort}
                title={dateDescending ? "切换为正序" : "切换为倒序"}
              >
                时间 {dateDescending ? "↓" : "↑"}
              </button>
              <span>费用类型</span>
              <span>报销人</span>
              <span>费用单据</span>
              <span>成本费用</span>
              <span>备注</span>
            </div>
            {pageEntries.map((expense) => (
              <div
                className="profit-analysis-row company-expense-analysis-row"
                key={expense.id}
              >
                <span data-label="时间">{expense.recordDate}</span>
                <span data-label="费用类型">{expense.expenseType}</span>
                <span data-label="报销人">{expense.reimburser}</span>
                <strong data-label="费用单据">{expense.docId}</strong>
                <strong className="red" data-label="成本费用">
                  {formatMoney(expense.amount)}
                </strong>
                <span data-label="备注">{expense.note || "无备注"}</span>
              </div>
            ))}
            {!rows.length && (
              <div className="empty">暂无符合筛选条件的费用记录</div>
            )}
          </div>
          {rows.length > 0 && (
            <DashboardPagination
              total={rows.length}
              page={page}
              pageSize={pageSize}
              pageCount={pageCount}
              onPageChange={onPageChange}
              onPageSizeChange={onPageSizeChange}
            />
          )}
            </>
          )}
        </div>
      </section>
    </ExpensesPage>
  );
}
