import { describe, expect, it } from "vitest";
import { mergeStoredData } from "../../src/services/stateMerge";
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
