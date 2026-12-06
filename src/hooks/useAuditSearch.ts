/**
 * 审计日志搜索的编排 hook：访问日志列表与搜索词的缓存层。
 */
import { useMemo } from "react";
import type { AuditLog } from "../types/domain";
import { filterAuditLogs } from "../services/auditSearch";

export function useAuditSearch({ logs, search }: { logs: AuditLog[]; search: string }): AuditLog[] {
  return useMemo(() => filterAuditLogs(logs, search), [logs, search]);
}
