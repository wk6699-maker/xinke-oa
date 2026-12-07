import { describe, expect, it } from "vitest";
import { filterAuditLogs } from "../../src/services/auditSearch";
import type { AuditLog } from "../../src/types/domain";

const base: AuditLog = {
  id: "audit-1",
  userId: "user-1",
  username: "admin",
  action: "create",
  entity: "",
  summary: "新增提醒规则",
  createdAt: "2026-12-06T08:00:00.000Z",
};

describe("filterAuditLogs", () => {
  it("空关键词原样返回全部日志", () => {
    expect(filterAuditLogs([base], "   ")).toEqual([base]);
  });

  it("按动作中文标签匹配", () => {
    expect(filterAuditLogs([base], "新增")).toEqual([base]);
    expect(filterAuditLogs([base], "删除")).toEqual([]);
  });

  it("按操作人匹配", () => {
    expect(filterAuditLogs([base], "ADMIN")).toEqual([base]);
  });

  it("字段缺失时不抛出异常", () => {
    const missing = { ...base, entity: undefined as unknown as string };
    expect(filterAuditLogs([missing], "新增")).toEqual([missing]);
  });

  it("无匹配返回空数组", () => {
    expect(filterAuditLogs([base], "不存在")).toEqual([]);
  });
});
