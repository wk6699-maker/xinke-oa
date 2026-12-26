/**
 * 客户费用页签：列出该客户的费用明细，支持按业务经理和费用类型搜索及增加费用，并进入相关管理弹窗。
 */
import { Plus, Search, Settings } from "lucide-react";
import { DashboardPagination, ScrollableRecords } from "./Common";
import { FeeRecordRow, FeeRecordTableHeader, RecordPanelHeader, RecordSummary } from "./ModulePages";
import type { RecordTab } from "./ModulePages";
import { feeRecordOperator } from "../services/customerInfoOperator";
import { money } from "../services/formatters";
import type { AuditLog, RecordItem, User } from "../types/domain";

export default function CustomerFeeTab({
  canViewCost,
  canViewInfo,
  onTabChange,
  search,
  onSearchChange,
  canManageEmployees,
  onOpenEmployeeManager,
  canManageFeeTypes,
  onOpenFeeTypeManager,
  canCreateFee,
  onOpenRecord,
  rows,
  pageEntries,
  paidFor,
  refundedFor,
  canViewInvoiceLedger,
  onViewInvoices,
  canViewInventory,
  onViewSource,
  onViewReturn,
  canEditFee,
  canAddPayment,
  canDeleteFee,
  onEditRecord,
  onAddPayment,
  onDeleteRecord,
  onNotify,
  auditLogs,
  users,
  page,
  pageSize,
  pageCount,
  onPageChange,
  onPageSizeChange,
  startDescending = true,
  onToggleStartSort,
}: {
  canViewCost: boolean;
  canViewInfo: boolean;
  onTabChange: (tab: RecordTab) => void;
  search: string;
  onSearchChange: (value: string) => void;
  canManageEmployees: boolean;
  onOpenEmployeeManager: () => void;
  canManageFeeTypes: boolean;
  onOpenFeeTypeManager: () => void;
  canCreateFee: boolean;
  onOpenRecord: () => void;
  rows: RecordItem[];
  pageEntries: RecordItem[];
  paidFor: (record: RecordItem) => number;
  refundedFor: (record: RecordItem) => number;
  canViewInvoiceLedger: boolean;
  onViewInvoices: (record: RecordItem) => void;
  canViewInventory: boolean;
  onViewSource: (record: RecordItem) => void;
  onViewReturn: (id: string) => void;
  canEditFee: boolean;
  canAddPayment: boolean;
  canDeleteFee: boolean;
  onEditRecord: (record: RecordItem) => void;
  onAddPayment: (record: RecordItem) => void;
  onDeleteRecord: (record: RecordItem) => void;
  onNotify: (message: string) => void;
  auditLogs: AuditLog[];
  users: User[];
  page: number;
  pageSize: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  startDescending?: boolean;
  onToggleStartSort?: () => void;
}) {
  return (
    <>
      <RecordPanelHeader
        active="fee"
        canViewCost={canViewCost}
        canViewInfo={canViewInfo}
        onTabChange={onTabChange}
        description="可多次添加，按开始时间管理"
        actions={(
          <>
          <label className="search-wrap fee-record-search">
            <Search size={15} aria-hidden="true" />
            <input
              value={search}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder="搜索业务经理或费用类型"
              aria-label="搜索业务经理或费用类型"
            />
          </label>
          <button
            className="secondary-btn small"
            onClick={onOpenEmployeeManager}
            disabled={!canManageEmployees}
          >
            <Settings size={15} />
            业务经理管理
          </button>
          <button
            className="secondary-btn small"
            onClick={onOpenFeeTypeManager}
            disabled={!canManageFeeTypes}
          >
            <Settings size={15} />
            费用类型
          </button>
          <button
            className="primary-btn small"
            onClick={onOpenRecord}
            disabled={!canCreateFee}
          >
            <Plus size={16} />
            增加费用
          </button>
          </>
        )}
      />
      <RecordSummary
        total={money(rows.reduce((sum, row) => sum + row.fee, 0))}
        paid={money(rows.reduce((sum, row) => sum + paidFor(row) + refundedFor(row), 0))}
        refunded={money(rows.reduce((sum, row) => sum + refundedFor(row), 0))}
        unpaid={money(rows.reduce((sum, row) => sum + Math.max(0, row.fee - paidFor(row)), 0))}
        refundable={money(rows.reduce((sum, row) => sum + Math.max(0, paidFor(row) - row.fee), 0))}
      />
      <ScrollableRecords>
        <FeeRecordTableHeader startDescending={startDescending} onToggleStartSort={onToggleStartSort} />
        {pageEntries.map((r) => (
            <div key={r.id}>
          <FeeRecordRow
            key={r.id}
            onViewInvoices={canViewInvoiceLedger ? () => onViewInvoices(r) : undefined}
            record={{ ...r, operatorName: feeRecordOperator(r, auditLogs, users) }}
            onViewSource={r.sourceId && canViewInventory ? () => onViewSource(r) : undefined}
            paid={paidFor(r)}
            refunded={refundedFor(r)}
            onViewReturn={canViewInventory ? onViewReturn : undefined}
            formatMoney={money}
            canEdit={canEditFee && !r.sourceId}
            canAddPayment={canAddPayment}
            canDelete={canDeleteFee && !r.sourceId}
            onEdit={(record) => onEditRecord(record as RecordItem)}
            onAddPayment={(record) => onAddPayment(record as RecordItem)}
            onDelete={(record) => onDeleteRecord(record as RecordItem)}
            onNotify={onNotify}
          />
          </div>
        ))}
         {!rows.length && (
           <div className="empty">
             {search.trim()
               ? "没有匹配的费用明细"
               : "暂无费用明细"}
           </div>
         )}
      </ScrollableRecords>
      {rows.length > 0 &&
        <DashboardPagination
          total={rows.length}
          page={page}
          pageSize={pageSize}
          pageCount={pageCount}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
        />}
    </>
  );
}
