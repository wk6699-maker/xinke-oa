// 借款还款列表（纯展示）：工具栏、统计条、表头、分页都由 props 驱动，便于静态渲染测试。
import { Download, Plus, Users } from "lucide-react";
import type { ReactNode } from "react";
import type { Borrower } from "../types/domain";
import type { BorrowingAccount, BorrowingRecord, BorrowingRecordStatus } from "../services/borrowingApi";
import {
  BORROWING_PAGE_SIZES,
  BORROWING_STATUS_LABELS,
  type BorrowingFilters,
  type BorrowingSortKey,
  type BorrowingSummary,
  type SortDirection,
} from "../services/borrowingQuery";
import { DataTable, EmptyState, PageSearch, PageToolbar, Pagination, ToolbarFilter } from "./ui";
import type { DataTableColumn } from "./ui";

const COLUMNS: DataTableColumn[] = [
  { key: "recordNumber", label: "单据号", sortable: true },
  { key: "type", label: "类型", sortable: true },
  { key: "borrowerName", label: "借款人", sortable: true },
  { key: "amountMinor", label: "金额（元）", sortable: true },
  { key: "accountId", label: "资金账户" },
  { key: "occurredOn", label: "发生日期", sortable: true },
  { key: "status", label: "核实状态", sortable: true },
  { key: "externalDocNumber", label: "外部单据号" },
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
  canExport,
  loading,
  onFilters,
  onPageSize,
  onPage,
  onSort,
  onExport,
  onRegister,
  onOpenRoster,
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
  canExport: boolean;
  loading?: boolean;
  onFilters: (next: BorrowingFilters) => void;
  onPageSize: (size: (typeof BORROWING_PAGE_SIZES)[number]) => void;
  onPage: (page: number) => void;
  onSort: (key: BorrowingSortKey) => void;
  onExport: () => void;
  onRegister: () => void;
  onOpenRoster: () => void;
  onDelete: (record: BorrowingRecord) => void;
}) {
  const borrowerName = (id: string) => borrowers.find(item => item.id === id)?.name || "-";
  const accountName = (id: string) => accounts.find(item => item.id === id)?.name || "-";
  const resetFilters = () => onFilters({ start: "", end: "", status: "all", keyword: "" });

  const renderCell = (record: BorrowingRecord, key: string): ReactNode => {
    switch (key) {
      case "recordNumber": return record.recordNumber || "待编号";
      case "type": return record.type;
      case "borrowerName": return record.borrowerName || borrowerName(record.borrowerId);
      case "amountMinor": return money(record.amountMinor);
      case "accountId": return accountName(record.accountId);
      case "occurredOn": return record.occurredOn;
      case "status": return BORROWING_STATUS_LABELS[record.status] || record.status;
      case "externalDocNumber": return record.externalDocNumber || "-";
      case "note": return record.note || "-";
      case "actions":
        return canEdit && record.status === "rejected"
          ? (
              <button type="button" className="text-btn danger" aria-label={`删除借款记录 ${record.recordNumber || record.id}`} onClick={() => onDelete(record)}>
                删除
              </button>
            )
          : "-";
      default: return null;
    }
  };

  return (
    <>
      <PageToolbar
        actions={(
          <>
            <button type="button" className="secondary-btn" onClick={resetFilters}>重置</button>
            <button type="button" className="secondary-btn" onClick={onExport} disabled={!totalCount || !canExport}>
              <Download size={14} /> 导出
            </button>
            {canEdit && (
              <button type="button" className="secondary-btn" onClick={onOpenRoster}>
                <Users size={14} /> 借款人员
              </button>
            )}
            {canEdit && (
              <button type="button" className="primary-btn" onClick={onRegister}>
                <Plus size={14} /> 登记借款
              </button>
            )}
          </>
        )}
      >
        <ToolbarFilter label="起">
          <input type="date" value={filters.start} aria-label="开始日期" onChange={event => onFilters({ ...filters, start: event.target.value })} />
        </ToolbarFilter>
        <ToolbarFilter label="止">
          <input type="date" value={filters.end} aria-label="结束日期" onChange={event => onFilters({ ...filters, end: event.target.value })} />
        </ToolbarFilter>
        <ToolbarFilter label="状态">
          <select value={filters.status} aria-label="核实状态" onChange={event => onFilters({ ...filters, status: event.target.value as BorrowingRecordStatus | "all" })}>
            <option value="all">全部</option>
            <option value="pending">待核实</option>
            <option value="verified">已核实</option>
            <option value="rejected">已驳回</option>
          </select>
        </ToolbarFilter>
        <PageSearch
          value={filters.keyword}
          ariaLabel="关键字"
          placeholder="单据号、借款人、账户、备注"
          onChange={keyword => onFilters({ ...filters, keyword })}
        />
      </PageToolbar>
      <div className="record-summary borrowing-summary" role="group" aria-label="借款统计（仅计已核实）">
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
        <p className="borrowing-pending-note" role="status">有 {summary.pendingCount} 笔记录待核实，未计入统计。</p>
      )}
      {loading ? (
        <p role="status">正在加载借款记录…</p>
      ) : totalCount === 0 ? (
        <EmptyState
          title="暂无借款记录"
          ariaLabel="借款记录"
          description={canEdit ? "先在「借款人员」里维护名册，随后可在这里登记借出与还款。" : "当前账号只有查看权限，不能登记借款记录。"}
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
    </>
  );
}
