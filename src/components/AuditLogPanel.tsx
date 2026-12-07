/**
 * 系统操作日志面板：展示用户新增、修改、删除与安全操作记录，可按时间、操作人、动作和类型搜索并分页。
 */
import type { ReactNode } from "react";
import { ChevronDown, Search, ShieldCheck } from "lucide-react";
import { ScrollableRecords } from "./Common";
import type { AuditAction, AuditLog } from "../types/domain";

export default function AuditLogPanel({
  collapsed,
  onToggle,
  search,
  setSearch,
  setPage,
  entries,
  hasEntries,
  pagination,
}: {
  collapsed: boolean;
  onToggle: () => void;
  search: string;
  setSearch: (value: string) => void;
  setPage: (page: number) => void;
  entries: AuditLog[];
  hasEntries: number;
  pagination: ReactNode;
}) {
  return (
    <section
      className={
        "audit-log panel " + (collapsed ? "is-collapsed" : "")
      }
    >
      <div className="panel-head">
        <button
          className="panel-collapse-head"
          onClick={onToggle}
          aria-expanded={!collapsed}
        >
          <div>
            <h3>系统操作日志</h3>
            <span>记录用户新增、修改、删除及安全操作</span>
          </div>
          <ChevronDown size={17} />
        </button>
        <div className="toolbar-actions">
          <div className="audit-search-field">
            <Search size={18} />
            <input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              placeholder="输入时间、操作人、动作或类型关键字"
              aria-label="搜索系统操作日志"
            />
            {search && (
              <button
                type="button"
                className="audit-search-clear"
                onClick={() => {
                  setSearch("");
                  setPage(1);
                }}
                aria-label="清除日志搜索"
                title="清除日志搜索"
              >
                ×
              </button>
            )}
          </div>
          <ShieldCheck size={18} />
        </div>
      </div>
      <ScrollableRecords className="audit-table">
        <div className="audit-grid audit-head">
          <span>时间</span>
          <span>操作人</span>
          <span>动作</span>
          <span>数据类型</span>
          <span>详细说明</span>
        </div>
        {entries.map((log) => (
          <div className="audit-grid" key={log.id}>
            <time dateTime={log.createdAt}>
              {new Date(log.createdAt).toLocaleString("zh-CN", {
                hour12: false,
              })}
            </time>
            <span>{log.username}</span>
            <span className={`audit-action audit-${log.action}`}>
              {
                (
                  {
                    create: "新增",
                    update: "修改",
                    delete: "删除",
                    security: "安全操作",
                    send: "发送",
                  } as Record<AuditAction, string>
                )[log.action]
              }
            </span>
            <span>{log.entity}</span>
            <span className="audit-summary">{log.summary}</span>
          </div>
        ))}
        {!hasEntries && (
          <div className="empty">
            {search.trim() ? "未找到匹配的系统操作日志" : "暂无系统操作日志"}
          </div>
        )}
      </ScrollableRecords>
      {hasEntries > 0 && pagination}
    </section>
  );
}
