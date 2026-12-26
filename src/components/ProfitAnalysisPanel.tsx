/**
 * 客户利润分析：按费用单据汇总营收、已收款、欠款、成本与利润，支持条件筛选、明细查看与导出。
 */
import { Banknote, ChevronDown, ChevronRight, Search, TrendingUp } from "lucide-react";
import { ToolbarClear, ToolbarExport } from "./ui";
import { DashboardPagination } from "./Common";

import type { ProfitAnalysisRow, ProfitFilters } from "../services/profitAnalysis";
export type { ProfitAnalysisRow, ProfitFilters };

export function ProfitAnalysisPanel({
  collapsed, onToggleCollapsed, search, onSearchChange, arrearsOnly,
  onToggleArrearsOnly, zeroCostOnly, onToggleZeroCostOnly, filters, onFiltersChange, employees, clients: _clients,
  feeTypes, customerTypes, rows, totalRows, summary, page, pageSize,
  pageCount, onPageChange, onPageSizeChange, onReset, formatMoney,
  onOpenClient, exportRows,
}: {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  search: string;
  onSearchChange: (value: string) => void;
  arrearsOnly: boolean;
  onToggleArrearsOnly: () => void;
  zeroCostOnly: boolean;
  onToggleZeroCostOnly: () => void;
  filters: ProfitFilters;
  onFiltersChange: (update: (current: ProfitFilters) => ProfitFilters) => void;
  employees: string[];
  clients: Array<{ id: string; company: string; customerTypeId?: string; groupId?: string }>;
  customerTypes: Array<{ id: string; name: string }>;
  feeTypes: string[];
  rows: ProfitAnalysisRow[];
  exportRows: ProfitAnalysisRow[];
  totalRows: number;
  summary: { revenue: number; received: number; cost: number; profit: number; arrears: number };
  page: number;
  pageSize: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  onReset: () => void;
  formatMoney: (value: number) => string;
  onOpenClient: (clientId: string, docId: string) => void;
}) {
  const exportCsv = () => {
    const cells = [
      ["费用单据", "客户名称", "费用类型", "业务员", "开始时间", "结束时间", "营收", "已收", "欠款", "成本", "利润", "备注"],
      ...exportRows.map(row => [row.docId, row.client, row.feeType, row.employee, row.startDate, row.endDate || "待定", row.revenue, row.received, row.arrears, row.cost, row.profit, row.note]),
    ];
    const csv = cells.map(row => row.map(value => {
      const text = typeof value === "number" ? value.toFixed(2) : value.replace(/^(\s*[=+@-])/, "'$1");
      return `"${text.replaceAll('"', '""')}"`;
    }).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `客户利润分析-${new Date().toLocaleDateString("sv-SE")}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <section className={`panel dashboard-panel profit-analysis-panel ${collapsed ? "is-collapsed" : ""}`}>
      <div className="panel-head">
        <button className="panel-collapse-head" onClick={onToggleCollapsed} aria-expanded={!collapsed}>
          <div><h3>客户利润分析</h3><span>按费用单据汇总营收、已收款、欠款、成本与利润 · 共 {totalRows} 条</span></div>
          <ChevronDown size={17} />
        </button>
        <div className="profit-analysis-head-actions">
          <label className="profit-analysis-search"><Search size={14} aria-hidden="true" /><input type="search" value={search} onChange={(event) => onSearchChange(event.target.value)} placeholder="搜索单据、客户或业务员" aria-label="搜索利润分析" /></label>
          <button type="button" className={`profit-arrears-toggle ${arrearsOnly ? "is-active" : ""}`} onClick={onToggleArrearsOnly} aria-pressed={arrearsOnly}><Banknote size={14} aria-hidden="true" />只显示欠款</button>
          <button type="button" className={`profit-arrears-toggle ${zeroCostOnly ? "is-active" : ""}`} onClick={onToggleZeroCostOnly} aria-pressed={zeroCostOnly}><Banknote size={14} aria-hidden="true" />只显示成本为零</button>
          <ToolbarExport className="profit-arrears-toggle" label="导出 CSV" canExport={!!exportRows.length} onExport={exportCsv} />
        </div>
        <TrendingUp className="profit-analysis-head-icon" size={18} aria-hidden="true" />
      </div>
      <div className="profit-analysis-body">
        <div className="profit-filter-bar" aria-label="利润分析筛选条件">
          <label>开始日期<input type="date" value={filters.startDate} onChange={(event) => onFiltersChange((current) => ({ ...current, startDate: event.target.value }))} /></label>
          <label>结束日期<input type="date" min={filters.startDate || undefined} value={filters.endDate} onChange={(event) => onFiltersChange((current) => ({ ...current, endDate: event.target.value }))} /></label>
          <label>业务员<select value={filters.employee} onChange={(event) => onFiltersChange((current) => ({ ...current, employee: event.target.value }))}><option value="">全部业务员</option>{employees.map((employee) => <option key={employee} value={employee}>{employee}</option>)}</select></label>
          <label>客户类型<select value={filters.customerTypeId} onChange={(event) => onFiltersChange((current) => ({ ...current, customerTypeId: event.target.value }))}><option value="">全部客户类型</option>{customerTypes.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}</select></label>
          <label>费用类型<select value={filters.feeType} onChange={(event) => onFiltersChange((current) => ({ ...current, feeType: event.target.value }))}><option value="">全部费用类型</option>{feeTypes.map((type) => <option key={type} value={type}>{type}</option>)}</select></label>
          <ToolbarClear filtered={!!(Object.values(filters).some(Boolean) || search || arrearsOnly || zeroCostOnly)} onClear={onReset} />
        </div>
        <div className="profit-summary-grid">
          <div><span>营收</span><strong>{formatMoney(summary.revenue)}</strong></div>
          <div><span>已收款</span><strong className="green">{formatMoney(summary.received)}</strong></div>
          <div><span>欠款</span><strong className={summary.arrears ? "red" : "green"}>{formatMoney(summary.arrears)}</strong></div>
          <div><span>成本</span><strong className="red">{formatMoney(summary.cost)}</strong></div>
          <div><span>利润</span><strong className={summary.profit >= 0 ? "green" : "red"}>{formatMoney(summary.profit)}</strong></div>
        </div>
        <div className="profit-analysis-table">
          <div className="profit-analysis-row profit-analysis-head"><span>费用单据</span><span>客户名称</span><span>费用类型</span><span>业务员</span><span>开始时间</span><span>结束时间</span><span>营收</span><span>已收</span><span>欠款</span><span>成本</span><span>利润</span><span /></div>
          {rows.map((row) => <div className="profit-analysis-row" key={row.id}>
            <div className="profit-doc-cell" data-label="费用单据"><strong>{row.docId}</strong>{row.projectName && <small>{row.projectName}</small>}</div><span data-label="客户名称">{row.client}</span><span data-label="费用类型">{row.feeType}</span><span data-label="业务员">{row.employee}</span><span data-label="开始时间">{row.startDate}</span><span data-label="结束时间">{row.endDate || "待定"}</span>
            <strong data-label="营收">{formatMoney(row.revenue)}</strong><strong className="green" data-label="已收">{formatMoney(row.received)}</strong><strong className={row.arrears ? "red" : "green"} data-label="欠款">{formatMoney(row.arrears)}</strong><strong className="red" data-label="成本">{formatMoney(row.cost)}</strong><strong className={row.profit >= 0 ? "green" : "red"} data-label="利润">{formatMoney(row.profit)}</strong>
            <button type="button" className="icon-btn profit-client-link" onClick={() => onOpenClient(row.clientId, row.docId)} aria-label={`查看${row.client}单据${row.docId}详情`} title="查看当前费用单据"><ChevronRight size={15} /></button>
            <span className="profit-analysis-note" data-label="备注">{row.note || "无备注"}</span>
          </div>)}
          {!totalRows && <div className="empty">暂无符合筛选条件的费用单据</div>}
        </div>
        {totalRows > 0 && <DashboardPagination total={totalRows} page={page} pageSize={pageSize} pageCount={pageCount} onPageChange={onPageChange} onPageSizeChange={onPageSizeChange} />}
      </div>
    </section>
  );
}
