/**
 * 客户运维资料页签：列出该客户的名称、备注、附件等运维记录，支持新增、编辑与删除。
 */
import { Plus } from "lucide-react";
import { DashboardPagination, ScrollableRecords } from "./Common";
import { CustomerInfoRow, RecordPanel } from "./ModulePages";
import type { RecordTab } from "./ModulePages";
import { customerInfoOperator } from "../services/customerInfoOperator";
import type { AuditLog, CustomerInfo, User } from "../types/domain";

export default function CustomerInfoTab({
  canViewCost,
  canViewInfo,
  onTabChange,
  canCreateInfo,
  onCreate,
  entries,
  total,
  canEditInfo,
  canDeleteInfo,
  onEdit,
  onDelete,
  auditLogs,
  users,
  page,
  pageSize,
  pageCount,
  onPageChange,
  onPageSizeChange,
}: {
  canViewCost: boolean;
  canViewInfo: boolean;
  onTabChange: (tab: RecordTab) => void;
  canCreateInfo: boolean;
  onCreate: () => void;
  entries: CustomerInfo[];
  total: number;
  canEditInfo: boolean;
  canDeleteInfo: boolean;
  onEdit: (info: CustomerInfo) => void;
  onDelete: (id: string) => void;
  auditLogs: AuditLog[];
  users: User[];
  page: number;
  pageSize: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
}) {
  return (
    <RecordPanel
      className="customer-info-page"
      active="info"
      canViewCost={canViewCost}
      canViewInfo={canViewInfo}
      onTabChange={onTabChange}
      description="记录当前客户的运维资料"
      actions={(
        <>
          <button
            className="primary-btn small"
            onClick={onCreate}
            disabled={!canCreateInfo}
          >
            <Plus size={16} />
            添加运维资料
          </button>
        </>
      )}
    >
      <ScrollableRecords className="customer-info-list">
        <div className="customer-info-row customer-info-head">
          <span>名称</span>
          <span>备注</span>
          <span>附件</span>
          <span>操作员</span>
          <span>操作</span>
        </div>
        {entries.map((info) => (
          <CustomerInfoRow key={info.id} id={info.id} name={info.name} note={info.note} attachments={info.attachments} operatorId={info.operatorId} operatorName={customerInfoOperator(info, auditLogs, users)} canEdit={canEditInfo} canDelete={canDeleteInfo} onEdit={() => onEdit(info)} onDelete={() => onDelete(info.id)} />
        ))}
        {!total && (
          <div className="empty">暂无运维资料</div>
        )}
      </ScrollableRecords>
      {total > 0 &&
        <DashboardPagination
          total={total}
          page={page}
          pageSize={pageSize}
          pageCount={pageCount}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
        />}
    </RecordPanel>
  );
}
