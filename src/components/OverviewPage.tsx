/**
 * 总览页：按统计时间展示经营收支、回款率与客户服务周期概况，并提供筛选与跳转入口。
 */
import { Filter } from "lucide-react";
import { ToolbarClear } from "./ui";
import type { Client, CostItem, DailyExpense } from "../types/domain";
import { DashboardFinanceSummary } from "./DashboardFinanceSummary";
import { DashboardOperatingSummary } from "./DashboardOperatingSummary";
import { RecentClientsPanel } from "./ModulePages";

export type OverviewFinanceActions = {
  onSupplierAmount?: (metric: "total" | "paid" | "unpaid") => void;
  onCostAmount?: (metric: "total" | "paid" | "unpaid") => void;
  onStockValue?: () => void;
  onSupplierOffsets?: () => void;
  onUnknownCostPayments?: () => void;
  onUnknownPayments?: () => void;
};

export default function OverviewPage({
  sessionName,
  totals,
  filterOpen,
  dateRange,
  onFilterOpenChange,
  onStartChange,
  onEndChange,
  onClearFilter,
  dailyExpenses,
  costs,
  canViewCosts,
  canViewPayroll,
  canViewDailyExpenses,
  userId,
  canViewSupplier,
  canViewStock,
  canViewPayments,
  financeActions,
  recentClients,
  formatMoney,
}: {
  sessionName: string;
  totals: { total: number; paid: number };
  filterOpen: boolean;
  dateRange: { start: string; end: string };
  onFilterOpenChange: (open: boolean) => void;
  onStartChange: (value: string) => void;
  onEndChange: (value: string) => void;
  onClearFilter: () => void;
  dailyExpenses: DailyExpense[];
  costs: CostItem[];
  canViewCosts: boolean;
  canViewPayroll: boolean;
  canViewDailyExpenses: boolean;
  userId: string;
  canViewSupplier: boolean;
  canViewStock: boolean;
  canViewPayments: boolean;
  financeActions: OverviewFinanceActions;
  recentClients: {
    entries: Client[];
    totalClients: number;
    collapsed: boolean;
    page: number;
    pageSize: number;
    pageCount: number;
    onToggle: () => void;
    onSelect: (id: string) => void;
    onViewAll: () => void;
    onPageChange: (page: number) => void;
    onPageSizeChange: (size: number) => void;
    formatCreatedAt: (value: string) => string;
  };
  formatMoney: (value: number) => string;
}) {
  return (
    <>
      <section className="welcome">
        <div>
          <p className="eyebrow">
            GOOD MORNING, {sessionName.toUpperCase()}
          </p>
          <div className="dashboard-title-row"><h1>今天也把账目理清楚。</h1>
            <div className="dashboard-filter-actions">
              <div className="dashboard-filter-wrap" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) onFilterOpenChange(false); }}><button type="button" className="secondary-btn small dashboard-filter-btn" aria-expanded={filterOpen} onClick={() => onFilterOpenChange(!filterOpen)}><Filter size={14} />筛选</button>{filterOpen && <div className="dashboard-filter-dropdown"><strong>筛选统计时间</strong><div className="form-grid"><label>开始时间<input type="date" value={dateRange.start} onChange={(event) => onStartChange(event.target.value)} /></label><label>结束时间<input type="date" min={dateRange.start || undefined} value={dateRange.end} onChange={(event) => onEndChange(event.target.value)} /></label></div><div className="modal-actions"><button type="button" className="primary-btn" onClick={() => onFilterOpenChange(false)}>确定</button></div></div>}</div>
              <ToolbarClear filtered={!!(dateRange.start || dateRange.end)} onClear={onClearFilter} />
            </div>
          </div>
          <p>客户服务周期和回款状态都在这里。</p>
        </div>
        <div className="welcome-rate">
          <div className="welcome-rate-summary"><span>回款率</span><strong>
            {totals.total
              ? Math.round((totals.paid / totals.total) * 100)
              : 0}
            %
          </strong></div>
          <div className="welcome-rate-bar">
            <span
              style={{
                width: `${totals.total ? (totals.paid / totals.total) * 100 : 0}%`,
              }}
            />
          </div>
        </div>
      </section>
      <h3 className="dashboard-income-heading">经营收支统计</h3>
      <DashboardOperatingSummary revenue={totals.total} received={totals.paid}
        dailyExpenses={dailyExpenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0)}
        costs={costs.reduce((sum, cost) => sum + Number(cost.amount || 0), 0)}
        canViewCosts={canViewCosts} canViewPayroll={canViewPayroll} canViewDailyExpenses={canViewDailyExpenses} userId={userId}
        start={dateRange.start} end={dateRange.end} formatMoney={formatMoney} />
      <DashboardFinanceSummary costs={costs} start={dateRange.start} end={dateRange.end}
        onSupplierAmount={financeActions.onSupplierAmount}
        onCostAmount={financeActions.onCostAmount}
        onStockValue={financeActions.onStockValue}
        onSupplierOffsets={financeActions.onSupplierOffsets}
        onUnknownCostPayments={financeActions.onUnknownCostPayments}
        onUnknownPayments={financeActions.onUnknownPayments}
        canViewSupplier={canViewSupplier}
        canViewStock={canViewStock}
        canViewPayments={canViewPayments} formatMoney={formatMoney} />
      <section className="dashboard-grid">
        <RecentClientsPanel
          entries={recentClients.entries}
          totalClients={recentClients.totalClients}
          collapsed={recentClients.collapsed}
          page={recentClients.page}
          pageSize={recentClients.pageSize}
          pageCount={recentClients.pageCount}
          onToggle={recentClients.onToggle}
          onSelect={recentClients.onSelect}
          onViewAll={recentClients.onViewAll}
          onPageChange={recentClients.onPageChange}
          onPageSizeChange={recentClients.onPageSizeChange}
          formatCreatedAt={recentClients.formatCreatedAt}
        />
      </section>
    </>
  );
}
