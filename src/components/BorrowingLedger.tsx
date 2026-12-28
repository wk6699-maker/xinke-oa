// 借款还款列表（纯展示）：顶行、页签行、记录表格与借还人面板插槽都由 props 驱动，便于静态渲染测试。
import { Edit3, Plus, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Borrower } from "../types/domain";
import type { BorrowingAccount, BorrowingRecord, BorrowingRecordStatus } from "../services/borrowingApi";
import {
  BORROWING_PAGE_SIZES,
  type BorrowingFilters,
  type BorrowingSortKey,
  type BorrowingSummary,
  type SortDirection,
} from "../services/borrowingQuery";
import { DataTable, EmptyState, PageSearch, PageToolbar, Pagination, ToolbarClear, ToolbarExport, ToolbarFilter } from "./ui";
import { borrowingRecordToEntity, fundEntityAmountLabel } from "../services/fundEntity";
import RecordFilter from "./RecordFilter";
import type { DataTableColumn } from "./ui";

export type BorrowingTab = "records" | "borrowers";

const COLUMNS: DataTableColumn[] = [
  { key: "recordNumber", label: "单据号", sortable: true },
  { key: "type", label: "类型", sortable: true },
  { key: "borrowerName", label: "借款人", sortable: true },
  { key: "amountMinor", label: "金额（元）", sortable: true },
  { key: "accountId", label: "资金账户" },
  { key: "occurredOn", label: "发生日期", sortable: true },
  { key: "status", label: "入账状态", sortable: true },
  { key: "note", label: "备注" },
  { key: "actions", label: "操作" },
];

const money = (minor: number) => (minor / 100).toFixed(2);

export default function BorrowingLedger({
  records,
  totalCount,
  page,
  pageCount,
  pageSize,
  borrowers,
  accounts,
  filters,
  sortKey,
  direction,
  summary,
  canEdit,
  canDelete,
  canExport,
  loading,
  tab,
  borrowersPanel,
  onTab,
  onAddBorrower,
  onFilters,
  onPageSize,
  onPage,
  onSort,
  onExport,
  onRegister,
  onEdit,
  onDelete,
}: {
  records: readonly BorrowingRecord[];
  totalCount: number;
  page: number;
  pageCount: number;
  pageSize: (typeof BORROWING_PAGE_SIZES)[number];
  borrowers: readonly Borrower[];
  accounts: readonly BorrowingAccount[];
  filters: BorrowingFilters;
  sortKey: BorrowingSortKey;
  direction: SortDirection;
  summary: BorrowingSummary;
  canEdit: boolean;
  canDelete: boolean;
  canExport: boolean;
  loading?: boolean;
  tab: BorrowingTab;
  borrowersPanel: ReactNode;
  onTab: (tab: BorrowingTab) => void;
  onAddBorrower: () => void;
  onFilters: (next: BorrowingFilters) => void;
  onPageSize: (size: (typeof BORROWING_PAGE_SIZES)[number]) => void;
  onPage: (page: number) => void;
  onSort: (key: BorrowingSortKey) => void;
  onExport: () => void;
  onRegister: () => void;
  onEdit: (record: BorrowingRecord) => void;
  onDelete: (record: BorrowingRecord) => void;
}) {
  const [filterOpen, setFilterOpen] = useState(false);
  const borrowerName = (id: string) => borrowers.find(item => item.id === id)?.name || "-";
  const accountName = (id: string) => accounts.find(item => item.id === id)?.name || "-";
  const resetFilters = () => onFilters({ start: "", end: "", status: "all", keyword: "" });
  const dateFiltered = Boolean(filters.start || filters.end);
  const filtered = Boolean(filters.start || filters.end || filters.keyword || filters.status !== "all");

  const renderCell = (record: BorrowingRecord, key: string): ReactNode => {
    const entity = borrowingRecordToEntity(record);
    switch (key) {
      case "recordNumber": return entity.number === "-" ? "待编号" : entity.number;
      case "type": return entity.sourceLabel;
      case "borrowerName": return entity.counterparty || borrowerName(record.borrowerId);
      case "amountMinor": return fundEntityAmountLabel(entity.amountMinor);
      case "accountId": return accountName(record.accountId);
      case "occurredOn": return entity.occurredOn;
      case "status": return entity.statusLabel;
      case "note": return record.note || "-";
      case "actions":
        // 票 07：已入账的借款记录也可修改与删除（作废原分录、改则按新值补记）。
        // 票 59：编辑与删除各自受 borrowingEdit / borrowingDelete 独立权限控制，操作列改用图标按钮。
        return canEdit || canDelete
          ? (
              <>
                {canEdit && (
                  <button type="button" className="icon-btn" title="编辑借款记录" aria-label={`编辑借款记录 ${record.recordNumber || record.id}`} onClick={() => onEdit(record)}>
                    <Edit3 size={15} />
                  </button>
                )}
                {canDelete && (
                  <button type="button" className="icon-btn danger" title="删除借款记录" aria-label={`删除借款记录 ${record.recordNumber || record.id}`} onClick={() => onDelete(record)}>
                    <Trash2 size={15} />
                  </button>
                )}
              </>
            )
          : "-";
      default: return null;
    }
  };

  const toolbar = (
      <PageToolbar>
        <RecordFilter
          centered
          title="筛选借款记录"
          open={filterOpen}
          active={dateFiltered}
          onOpenChange={setFilterOpen}
          onClear={() => { onFilters({ ...filters, start: "", end: "" }); setFilterOpen(false); }}
        >
          <label>
            开始日期
            <input type="date" value={filters.start} max={filters.end || undefined} aria-label="开始日期" onChange={event => onFilters({ ...filters, start: event.target.value })} />
          </label>
          <label>
            结束日期
            <input type="date" value={filters.end} min={filters.start || undefined} aria-label="结束日期" onChange={event => onFilters({ ...filters, end: event.target.value })} />
          </label>
        </RecordFilter>
        <PageSearch
          value={filters.keyword}
          ariaLabel="关键字"
          placeholder="单据号、借还人、账户、备注"
          onChange={keyword => onFilters({ ...filters, keyword })}
        />
        <ToolbarFilter>
          <select value={filters.status} aria-label="入账状态" onChange={event => onFilters({ ...filters, status: event.target.value as BorrowingRecordStatus | "all" })}>
            <option value="all">全部</option>
            <option value="pending">待补录</option>
            <option value="verified">已入账</option>
            <option value="rejected">已驳回</option>
          </select>
        </ToolbarFilter>
        <ToolbarClear filtered={filtered} onClear={resetFilters} />
        <ToolbarExport onExport={onExport} disabled={!totalCount} canExport={canExport} />
      </PageToolbar>
  );

  return (
    <>
      <div className="supplier-accounting-header borrowing-header">
        <h3>借款还款管理</h3>
        <div className="board-header-toolbar borrowing-toolbar">{toolbar}</div>
      </div>
      <div className="borrowing-tabs-row">
        <div className="borrowing-tabs" role="tablist" aria-label="借款还款管理页签">
          <button
            type="button"
            role="tab"
            className="borrowing-tab"
            id="borrowing-tab-records"
            aria-selected={tab === "records"}
            aria-controls="borrowing-panel-records"
            onClick={() => onTab("records")}
          >
            借款还款记录
          </button>
          <button
            type="button"
            role="tab"
            className="borrowing-tab"
            id="borrowing-tab-borrowers"
            aria-selected={tab === "borrowers"}
            aria-controls="borrowing-panel-borrowers"
            onClick={() => onTab("borrowers")}
          >
            借还人管理
          </button>
        </div>
        {canEdit && (
          <span className="borrowing-tab-actions">
            {tab === "records" ? (
              <button type="button" className="primary-btn small" onClick={onRegister}>
                <Plus size={14} /> 登记记录
              </button>
            ) : (
              <button type="button" className="primary-btn small" onClick={onAddBorrower}>
                <Plus size={14} /> 借还人
              </button>
            )}
          </span>
        )}
      </div>
      {tab === "borrowers" ? (
        <div className="borrowing-tab-panel" role="tabpanel" id="borrowing-panel-borrowers" aria-labelledby="borrowing-tab-borrowers">
          {borrowersPanel}
        </div>
      ) : (
        <div className="borrowing-tab-panel" role="tabpanel" id="borrowing-panel-records" aria-labelledby="borrowing-tab-records">
          <div className="record-summary borrowing-summary" role="group" aria-label="借款统计（仅计已入账）">
            <div>
              <span>借出未收回</span>
              <strong aria-label="借出未收回金额">{money(summary.lentOutstandingMinor)} 元</strong>
            </div>
            <div>
              <span>借入未归还</span>
              <strong aria-label="借入未归还金额">{money(summary.borrowedOutstandingMinor)} 元</strong>
            </div>
          </div>
          {summary.pendingCount > 0 && (
            <p className="borrowing-pending-note" role="status">有 {summary.pendingCount} 笔记录待补录，未计入统计。</p>
          )}
          {loading ? (
            <p role="status">正在加载借款记录…</p>
          ) : totalCount === 0 ? (
            <EmptyState
              title="暂无借款记录"
              ariaLabel="借款记录"
              description={canEdit ? "先在「借还人管理」里维护名册，随后可在这里登记借出与还款。" : "当前账号只有查看权限，不能登记借款记录。"}
            />
          ) : (
            <>
              <DataTable
                ariaLabel="借款记录列表"
                gridClassName="borrowing-records-table"
                columns={COLUMNS}
                rows={records}
                rowKey={record => record.id}
                renderCell={renderCell}
                sortKey={sortKey}
                direction={direction}
                onSort={key => onSort(key as BorrowingSortKey)}
              />
              <Pagination
                total={totalCount}
                page={page}
                pageSize={pageSize}
                pageCount={pageCount}
                pageSizes={BORROWING_PAGE_SIZES}
                onPageChange={onPage}
                onPageSizeChange={size => onPageSize(size as (typeof BORROWING_PAGE_SIZES)[number])}
              />
            </>
          )}
        </div>
      )}
    </>
  );
}
