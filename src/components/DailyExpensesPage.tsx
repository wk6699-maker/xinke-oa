/**
 * 日常费用管理页：按日期范围、费用类型和报销人筛选并搜索日常费用记录，支持导出与新增费用。
 * `paymentOnly` 变体给公司费用付款管理用：只有登记付款，没有录入与管理入口。
 */
import { useContext } from "react";
import { Plus, Search, Settings } from "lucide-react";
import { createPortal } from "react-dom";
import { ToolbarClear, ToolbarExport } from "./ui";
import RecordFilter from "./RecordFilter";
import { DailyExpenseTable } from "./DailyExpenseTable";
import { DashboardPagination } from "./Common";
import { boardTabActionsContext } from "./boardHeaderToolbar";
import { sortTextValues } from "../services/formatters";
import type { DailyExpense } from "../types/domain";

export type DailyExpenseFilterState = {
  startDate: string;
  endDate: string;
  expenseType: string;
  reimburser: string;
};

export default function DailyExpensesPage({
  filterOpen,
  onFilterOpenChange,
  filters,
  onFiltersChange,
  search,
  onSearchChange,
  expenseTypes,
  allExpenses,
  reimbursers,
  exportEnabled,
  onExport,
  fundsSourceFiltered,
  onClearFundsSource,
  canManageExpenseTypes,
  onOpenExpenseTypeManager,
  canManageReimbursers,
  onOpenReimburserManager,
  canCreate,
  onCreate,
  pageEntries,
  canPay,
  canEdit,
  canDelete,
  dateDescending,
  onToggleDateSort,
  onPay,
  onEdit,
  onDelete,
  onView,
  totalRows,
  page,
  pageSize,
  pageCount,
  onPageChange,
  onPageSizeChange,
  paymentOnly = false,
  heading = "日常费用管理",
  toolbarSlot = null,
  toolbarEmbedded = false,
}: {
  filterOpen: boolean;
  onFilterOpenChange: (open: boolean) => void;
  filters: DailyExpenseFilterState;
  onFiltersChange: (next: DailyExpenseFilterState) => void;
  search: string;
  onSearchChange: (value: string) => void;
  expenseTypes: string[];
  allExpenses: DailyExpense[];
  reimbursers: string[];
  exportEnabled: boolean;
  onExport: () => void;
  fundsSourceFiltered: boolean;
  onClearFundsSource: () => void;
  canManageExpenseTypes: boolean;
  onOpenExpenseTypeManager: () => void;
  canManageReimbursers: boolean;
  onOpenReimburserManager: () => void;
  canCreate: boolean;
  onCreate: () => void;
  pageEntries: DailyExpense[];
  canPay: boolean;
  canEdit: boolean;
  canDelete: boolean;
  dateDescending: boolean;
  onToggleDateSort: () => void;
  onPay: (expense: DailyExpense) => void;
  onEdit: (expense: DailyExpense) => void;
  onDelete: (id: string) => void;
  /** 票 24：日常费用登记付款页签给「查看」入口（已付清的行打开只读付款记录弹窗）。 */
  onView?: (expense: DailyExpense) => void;
  totalRows: number;
  page: number;
  pageSize: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  /** 页面标题。嵌在公司费用管理的页签里时由外层给一个不重复的叫法。 */
  heading?: string;
  /** 公司费用付款管理（财务组）的日常费用登记付款页签：只有「登记付款」，不给录入与管理入口。 */
  paymentOnly?: boolean;
  /** 页签行里紧挨页签的工具条槽位：给了就把筛选 / 搜索 / 全部类型 / 导出（以及管理入口三按钮）搬上去，面板里不再重复小标题。 */
  toolbarSlot?: HTMLDivElement | null;
  /** 内容渲染在板块外壳内（工具条只走槽位；槽位还没挂载时先不渲染，避免隐藏面板里多出一份按钮）。 */
  toolbarEmbedded?: boolean;
}) {
  const controls = (
    <>
      <RecordFilter title="日常费用筛选" open={filterOpen} centered active={Boolean(filters.startDate || filters.endDate)} onOpenChange={onFilterOpenChange}>
        <label>开始日期<input type="date" value={filters.startDate} max={filters.endDate || undefined} onChange={event => onFiltersChange({ ...filters, startDate: event.target.value })} /></label>
        <label>结束日期<input type="date" value={filters.endDate} min={filters.startDate || undefined} onChange={event => onFiltersChange({ ...filters, endDate: event.target.value })} /></label>
      </RecordFilter>
      <div className="daily-expenses-search-group">
        <label className="daily-expense-search" aria-label="搜索日常费用">
          <Search size={15} />
          <input
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="搜索单据、类型、报销人"
          />
        </label>
      </div>
      <select className="daily-expense-filter-select" aria-label="筛选费用类型" value={filters.expenseType} onChange={event => onFiltersChange({ ...filters, expenseType: event.target.value })}><option value="">全部费用类型</option>{sortTextValues([...new Set([...expenseTypes, ...allExpenses.map(item => item.expenseType)].filter(Boolean))]).map(value => <option key={value} value={value}>{value}</option>)}</select>
      <select className="daily-expense-filter-select" aria-label="筛选报销人" value={filters.reimburser} onChange={event => onFiltersChange({ ...filters, reimburser: event.target.value })}><option value="">全部报销人</option>{sortTextValues([...new Set([...reimbursers, ...allExpenses.map(item => item.reimburser)].filter(Boolean))]).map(value => <option key={value} value={value}>{value}</option>)}</select>
      <ToolbarClear filtered={!!(search || Object.values(filters).some(Boolean))} onClear={() => { onSearchChange(''); onFiltersChange({ startDate: '', endDate: '', expenseType: '', reimburser: '' }); }} />
      <ToolbarExport onExport={onExport} disabled={!exportEnabled} />
      {fundsSourceFiltered && <button type="button" className="text-btn" onClick={onClearFundsSource}>清除来源筛选</button>}
    </>
  );
  // 页签行的操作槽位：公司费用管理的「日常费用」页签把三个管理入口投到页签行右侧，
  // 与页签同排；没有页签行或独立页面时并回工具条。
  const tabActions = useContext(boardTabActionsContext);
  const tabActionsSlot = toolbarEmbedded ? tabActions.slot : null;
  // 管理入口三按钮：台账组（公司费用管理页签）给「费用类型 / 报销人 / 添加日常费用」，
  // 财务组付款页签（paymentOnly）没有它们。三按钮与登记/添加类操作统一为同一套主按钮样式。
  const managementButtons = !paymentOnly ? (
    <>
      <button
        className="primary-btn small"
        onClick={onOpenExpenseTypeManager}
        disabled={!canManageExpenseTypes}
      >
        <Settings size={15} />
        费用类型
      </button>
      <button
        className="primary-btn small"
        onClick={onOpenReimburserManager}
        disabled={!canManageReimbursers}
      >
        <Settings size={15} />
        报销人
      </button>
      <button
        className="primary-btn small"
        onClick={onCreate}
        disabled={!canCreate}
      >
        <Plus size={16} />
        添加日常费用
      </button>
    </>
  ) : null;
  const managementActions = managementButtons && !tabActionsSlot ? <div className="toolbar-actions">{managementButtons}</div> : null;
  // 槽位里塞控件本身：外壳的 .daily-expenses-toolbar 负责排布；台账组的管理入口三按钮也一起投到页签行。
  const toolbarControls = (
    <>
      {controls}
      {managementActions}
    </>
  );
  return (
    <section className="daily-expenses-page">
      {tabActionsSlot && managementButtons ? createPortal(managementButtons, tabActionsSlot) : null}
      {toolbarEmbedded ? (
        toolbarSlot ? createPortal(toolbarControls, toolbarSlot) : null
      ) : (
        <div className="panel-head daily-expenses-head">
          <div className="daily-expenses-title">
            <h3>{heading}</h3>
            {controls}
          </div>
          {managementActions}
        </div>
      )}
      <DailyExpenseTable
        expenses={pageEntries}
        permissions={{ pay: canPay, edit: canEdit, delete: canDelete }}
        dateDescending={dateDescending}
        onToggleDateSort={onToggleDateSort}
        onPay={onPay}
        onEdit={onEdit}
        onDelete={onDelete}
        onView={onView}
      />
      {totalRows > 0 && (
        <div className="daily-expense-pagination">
          <DashboardPagination
            total={totalRows}
            page={page}
            pageSize={pageSize}
            pageCount={pageCount}
            onPageChange={onPageChange}
            onPageSizeChange={onPageSizeChange}
          />
        </div>
      )}
    </section>
  );
}
