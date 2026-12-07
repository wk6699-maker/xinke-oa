/**
 * 审计日志搜索的纯计算：空关键词原样返回，否则按时间、操作人、操作标签、
 * 实体与摘要做不区分大小写的包含匹配。
 */
import type { AuditAction, AuditLog } from "../types/domain";

const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  create: "新增",
  update: "修改",
  delete: "删除",
  security: "安全操作",
  send: "发送",
};

export function filterAuditLogs(logs: AuditLog[], search: string): AuditLog[] {
  const query = search.trim().toLocaleLowerCase();
  if (!query) return logs;
  return logs.filter((log) =>
    [
      log.createdAt,
      new Date(log.createdAt).toLocaleString("zh-CN", { hour12: false }),
      log.username,
      AUDIT_ACTION_LABELS[log.action],
      log.entity,
      log.summary,
    ].some((value) => String(value ?? "").toLocaleLowerCase().includes(query)),
  );
}
