/**
 * 操作员回溯：优先取记录上的操作员，其次按操作员 id 或最新创建/更新审计日志回查姓名。
 */
import type { AuditLog, CustomerInfo, RecordItem, User } from '../types/domain';

export function customerInfoOperator(info: CustomerInfo, logs: AuditLog[], users: User[]) {
  return recordOperator(info, '运维资料', logs, users);
}

export function feeRecordOperator(record: Pick<RecordItem, 'id' | 'operatorName' | 'operatorId'>, logs: AuditLog[], users: User[]) {
  return recordOperator(record, '费用明细', logs, users);
}

function recordOperator(info: { id: string; operatorName?: string; operatorId?: string }, entity: string, logs: AuditLog[], users: User[]) {
  if (info.operatorName) return info.operatorName;
  if (info.operatorId) return users.find(user => user.id === info.operatorId)?.name || info.operatorId;
  const log = logs.filter(item => item.entity === entity && item.entityId === info.id && (item.action === 'create' || item.action === 'update'))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return log ? users.find(user => user.id === log.userId)?.name || log.username || log.userId : undefined;
}
