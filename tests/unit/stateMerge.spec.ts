import { describe, expect, it } from "vitest";
import {
  deepEqual,
  mergeStoredData,
  projectServerShape,
  storedDataEqual,
  storedDataMatchesBaseline,
} from "../../src/services/stateMerge";
import type { StoredData } from "../../src/types/domain";

function state(overrides: Partial<StoredData> = {}): StoredData {
  return {
    clients: [], clientGroups: [], clientSubgroups: [], records: [], payments: [], costs: [],
    dailyExpenses: [], companyInfoEntries: [], customerInfos: [], permissionGroups: [],
    feeTypes: [], employees: [], costTypes: [], dailyExpenseTypes: [], reimbursers: [],
    suppliers: [], supplierDetails: {}, emailSchedule: { enabled: false, frequency: "daily", sendTime: "09:00", recipients: [] },
    auditLogs: [], users: [], regionCatalog: {}, ...overrides,
  };
}

describe("mergeStoredData", () => {
  it("preserves confirmed cost payments while merging a concurrent note edit", () => {
    const base = state({ costs: [{ id: "cost", clientId: "client", docId: "fee", amount: 20, supplier: "供应商", paymentStatus: "unpaid", note: "原备注", createdAt: "2026-10-24" }] });
    const local = state({ costs: [{ ...base.costs[0], amount: 40, supplier: "其他供应商", note: "本地备注" }] });
    const remote = state({ costs: [{ ...base.costs[0], paymentStatus: "paid", paymentRecords: [{ id: "payment", costIds: ["cost"], amount: 20, totalAmount: 20, supplier: "供应商", paymentDate: "2026-10-24", createdAt: "2026-10-24", operatorId: "admin", operatorName: "管理员", attachments: [] }] }] });
    expect(mergeStoredData(base, local, remote).costs).toEqual([{ ...remote.costs[0], note: "本地备注" }]);
  });
  it("combines independent edits to the same record and preserves remote additions", () => {
    const base = state({ clients: [{ id: "c1", name: "Old", phone: "100", company: "A", email: "", startDate: "", endDate: "", createdAt: "", groupId: "g" }] });
    const local = state({ clients: [{ ...base.clients[0], phone: "200" }] });
    const remote = state({ clients: [{ ...base.clients[0], company: "B" }, { id: "c2", name: "Remote", phone: "", company: "", email: "", startDate: "", endDate: "", createdAt: "", groupId: "g" }] });

    expect(mergeStoredData(base, local, remote).clients).toEqual([
      { ...base.clients[0], phone: "200", company: "B" }, remote.clients[1],
    ]);
  });

  it("does not replace locally changed permissions with a remote snapshot", () => {
    const base = state({ permissionGroups: [{ id: "role", name: "Finance", permissions: ["dashboard"] }] });
    const local = state({ permissionGroups: [{ id: "role", name: "Finance", permissions: ["dashboard", "payment"] }] });
    const remote = state({ permissionGroups: [{ id: "role", name: "Finance team", permissions: ["dashboard", "clients"] }] });

    expect(mergeStoredData(base, local, remote).permissionGroups).toEqual([
      { id: "role", name: "Finance team", permissions: ["dashboard", "payment", "clients"] },
    ]);
  });

  it("keeps local updates and deletions while accepting unrelated remote changes", () => {
    const base = state({ payments: [{ id: "p1", note: "old", amount: 10, docId: "", clientId: "", paymentDate: "", method: "" }, { id: "p2", note: "remove", amount: 5, docId: "", clientId: "", paymentDate: "", method: "" }] });
    const local = state({ payments: [{ ...base.payments[0], note: "local" }] });
    const remote = state({ payments: [{ ...base.payments[0], note: "old", amount: 15 }, base.payments[1], { ...base.payments[0], id: "p3", note: "remote" }] });

    expect(mergeStoredData(base, local, remote).payments).toEqual([
      { ...base.payments[0], note: "local", amount: 15 }, { ...base.payments[0], id: "p3", note: "remote" },
    ]);
  });
});

describe("storedDataEqual", () => {
  it("treats the same content in a different key order as equal", () => {
    const ordered = state({ feeTypes: ["a"], emailSchedule: { enabled: true, frequency: "daily", sendTime: "09:00", recipients: ["x"] } });
    const reordered = { feeTypes: ["a"], ...ordered } as StoredData;

    expect(storedDataEqual(ordered, reordered)).toBe(true);
    expect(deepEqual({ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 })).toBe(true);
    expect(deepEqual({ a: 1, b: undefined }, { a: 1 })).toBe(true);
  });

  it("still detects content differences, including nested arrays and null versus missing", () => {
    expect(storedDataEqual(state(), state({ feeTypes: ["b"] }))).toBe(false);
    expect(deepEqual({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
    expect(deepEqual({ a: null }, { a: undefined })).toBe(false);
    expect(deepEqual({ a: 1 }, { a: "1" })).toBe(false);
  });
});

describe("storedDataMatchesBaseline", () => {
  it("treats an untouched snapshot as unchanged even when the server omits empty collections", () => {
    const local = state({ costs: [{ id: "c1", docId: "d1", clientId: "k1", amount: 10, note: "", createdAt: "2026-01-01", attachments: [] } as never] });
    // 服务端存档里自动账目没有 attachments 键，也没有空数组成员；客户端快照补了 []。
    const remote = state({ costs: [{ id: "c1", docId: "d1", clientId: "k1", amount: 10, note: "", createdAt: "2026-01-01" } as never] });

    expect(storedDataMatchesBaseline(local, remote)).toBe(true);
    expect(projectServerShape({ a: [], b: [1], c: { d: [] } })).toEqual({ b: [1], c: {} });
  });

  it("still treats a locally edited snapshot as unchanged when the edit lands on the baseline value", () => {
    const baseline = state({ feeTypes: ["a", "b"] });
    const local = state({ feeTypes: ["a", "b"] });

    // 本地编辑过又改回同一个值：写上去服务端也不会有变化，应当短路。
    expect(storedDataMatchesBaseline(local, baseline)).toBe(true);
  });

  it("never short-circuits while the local snapshot carries an unsynced change", () => {
    const baseline = state({ feeTypes: ["a"] });

    expect(storedDataMatchesBaseline(state({ feeTypes: ["a", "b"] }), baseline)).toBe(false);
    expect(storedDataMatchesBaseline(state({ clients: [{ id: "k1" } as never] }), baseline)).toBe(false);
    expect(storedDataMatchesBaseline(state(), null)).toBe(false);
  });

  it("never short-circuits when the local snapshot empties a collection the baseline still holds", () => {
    // 清空是真实的编辑动作：删掉最后一个费用类型 / 最后一位客户。
    // 若投影把「空数组键」整个丢掉，本地 [] 与 baseline 的非空集合会双双变成「键不存在」，
    // 于是被误判为相等、跳过 PUT，删除就丢了。
    expect(storedDataMatchesBaseline(state({ feeTypes: [] }), state({ feeTypes: ["a"] }))).toBe(false);
    expect(
      storedDataMatchesBaseline(state({ clients: [] }), state({ clients: [{ id: "k1" } as never] })),
    ).toBe(false);
    // 反向同样要拦住：本地还留着集合、baseline 已被清空。
    expect(storedDataMatchesBaseline(state({ feeTypes: ["a"] }), state({ feeTypes: [] }))).toBe(false);
  });

  it("ignores server-only top-level fields the client never holds", () => {
    const local = state();
    const remote = { ...state(), borrowingBorrowers: [{ id: "b1" }] } as StoredData;

    expect(storedDataMatchesBaseline(local, remote)).toBe(true);
  });
});
