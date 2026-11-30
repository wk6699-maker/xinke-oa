// 借款还款列表（纯展示）：工具栏、统计条、表头、分页都由 props 驱动，便于静态渲染测试。
import { ArrowDown, ArrowUp, Download, Plus, Search, Users } from "lucide-react";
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

const COLUMNS: { key: BorrowingSortKey | null; label: string }[] = [
  { key: "recordNumber", label: "单据号" },
  { key: null, label: "类型" },
  { key: null, label: "借款人" },
  { key: "amountMinor", label: "金额（元）" },
  { key: null, label: "资金账户" },
  { key: "occurredOn", label: "发生日期" },
  { key: null, label: "核实状态" },
  { key: null, label: "外部单据号" },
  { key: null, label: "备注" },
  { key: null, label: "操作" },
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
  const SortIcon = ({ column }: { column: BorrowingSortKey }) => column === sortKey
    ? (direction === "desc" ? <ArrowDown size={12} /> : <ArrowUp size={12} />)
    : null;

  return (
    <>
      <div className="ledger-toolbar" role="search" aria-label="借款记录筛选">
        <label>
          起
          <input type="date" value={filters.start} aria-label="开始日期" onChange={event => onFilters({ ...filters, start: event.target.value })} />
        </label>
        <label>
          止
          <input type="date" value={filters.end} aria-label="结束日期" onChange={event => onFilters({ ...filters, end: event.target.value })} />
        </label>
        <label>
          状态
          <select value={filters.status} aria-label="核实状态" onChange={event => onFilters({ ...filters, status: event.target.value as BorrowingRecordStatus | "all" })}>
            <option value="all">全部</option>
            <option value="pending">待核实</option>
            <option value="verified">已核实</option>
            <option value="rejected">已驳回</option>
          </select>
        </label>
        <label className="ledger-keyword">
          <Search size={14} />
          <input
            value={filters.keyword}
            aria-label="关键字"
            placeholder="单据号、借款人、账户、备注"
            onChange={event => onFilters({ ...filters, keyword: event.target.value })}
          />
        </label>
        <button type="button" className="btn btn-ghost" onClick={() => onFilters({ start: "", end: "", status: "all", keyword: "" })}>重置</button>
        <button type="button" className="btn btn-ghost" onClick={onExport} disabled={!totalCount || !canExport}>
          <Download size={14} /> 导出
        </button>
        <span className="ledger-spacer" />
        <button type="button" className="btn btn-ghost" onClick={onOpenRoster}>
          <Users size={14} /> 借款人员
        </button>
        {canEdit && (
          <button type="button" className="btn btn-primary" onClick={onRegister}>
            <Plus size={14} /> 登记借款
          </button>
        )}
      </div>
      <div className="ledger-summary" role="group" aria-label="借款统计（仅计已核实）">
        <div className="ledger-stat">
          <span>借出未收回</span>
          <strong aria-label="借出未收回金额">{money(summary.lentOutstandingMinor)} 元</strong>
        </div>
        <div className="ledger-stat">
          <span>借入未归还</span>
          <strong aria-label="借入未归还金额">{money(summary.borrowedOutstandingMinor)} 元</strong>
        </div>
        {summary.pendingCount > 0 && (
          <p className="ledger-note" role="status">有 {summary.pendingCount} 笔记录待核实，未计入统计。</p>
        )}
      </div>
      {loading ? (
        <p role="status">正在加载借款记录…</p>
      ) : totalCount === 0 ? (
        <div className="ledger-empty" role="region" aria-label="借款记录">
          <h2>暂无借款记录</h2>
          <p>{canEdit ? "先在「借款人员」里维护名册，随后可在这里登记借出与还款。" : "当前账号只有查看权限，不能登记借款记录。"}</p>
        </div>
      ) : (
        <>
          <div className="ledger-table-wrap">
            <table className="data-table" aria-label="借款记录列表">
              <thead>
                <tr>
                  {COLUMNS.map(column => (
                    <th key={column.label} aria-sort={column.key === sortKey ? (direction === "asc" ? "ascending" : "descending") : "none"}>
                      {column.key ? (
                        <button type="button" className="th-sort" onClick={() => onSort(column.key as BorrowingSortKey)}>
                          {column.label}<SortIcon column={column.key} />
                        </button>
                      ) : column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {records.map(record => (
                  <tr key={record.id}>
                    <td>{record.recordNumber || "待编号"}</td>
                    <td>{record.type}</td>
                    <td>{borrowerName(record.borrowerId)}</td>
                    <td>{money(record.amountMinor)}</td>
                    <td>{accountName(record.accountId)}</td>
                    <td>{record.occurredOn}</td>
                    <td>{BORROWING_STATUS_LABELS[record.status] || record.status}</td>
                    <td>{record.externalDocNumber || "-"}</td>
                    <td>{record.note || "-"}</td>
                    <td>
                      {canEdit && record.status === "rejected" ? (
                        <button type="button" className="text-btn danger" aria-label={`删除借款记录 ${record.recordNumber || record.id}`} onClick={() => onDelete(record)}>
                          删除
                        </button>
                      ) : "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="ledger-pagination" role="group" aria-label="分页">
            <label>
              每页
              <select value={pageSize} aria-label="每页条数" onChange={event => onPageSize(Number(event.target.value) as (typeof BORROWING_PAGE_SIZES)[number])}>
                {BORROWING_PAGE_SIZES.map(size => <option key={size} value={size}>{size}</option>)}
              </select>
            </label>
            <span>共 {totalCount} 条，第 {page} / {pageCount} 页</span>
            <button type="button" className="btn btn-ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>上一页</button>
            <button type="button" className="btn btn-ghost" disabled={page >= pageCount} onClick={() => onPage(page + 1)}>下一页</button>
          </div>
        </>
      )}
    </>
  );
}
