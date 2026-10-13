import { describe, expect, it, vi } from "vitest";
import { canApplyRemotePoll, mergeLoadedState, mergePolledState, persistStateSnapshot } from "../../src/services/serverStateSync";
import type { ApiFetch } from "../../src/services/moduleSyncQueue";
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

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("serverStateSync", () => {
  it("does not overwrite edits made while the initial load is in flight", () => {
    const before = state({ feeTypes: ["base"] });
    const current = state({ feeTypes: ["base", "local"] });
    const remote = state({ feeTypes: ["base", "remote"] });
    expect(mergeLoadedState(before, current, remote).feeTypes).toEqual(["base", "local", "remote"]);
    expect(mergeLoadedState(before, before, remote)).toEqual(remote);
  });
  it("rechecks local changes made during a poll and merges them with remote changes", () => {
    const base = state({ permissionGroups: [{ id: "r", name: "Finance", permissions: ["dashboard"] }] });
    const local = state({ permissionGroups: [{ id: "r", name: "Finance", permissions: ["dashboard", "payment"] }] });
    const remote = state({ permissionGroups: [{ id: "r", name: "Finance team", permissions: ["dashboard", "clients"] }] });

    expect(canApplyRemotePoll(base, base)).toBe(true);
    expect(canApplyRemotePoll(local, base)).toBe(false);
    expect(mergePolledState(base, local, remote).permissionGroups).toEqual([
      { id: "r", name: "Finance team", permissions: ["dashboard", "payment", "clients"] },
    ]);
  });

  it("rebases a concurrent whole-state write and retries with merged latest data", async () => {
    const base = state({ clients: [{ id: "a", name: "old", company: "A", phone: "", email: "", startDate: "", endDate: "", createdAt: "", groupId: "g" }] });
    const local = state({ clients: [{ ...base.clients[0], phone: "local" }] });
    const remote = state({ clients: [{ ...base.clients[0], company: "remote" }, { ...base.clients[0], id: "b", name: "Other" }] });
    const version = { current: 2 as number | null };
    const baseline = { current: base as StoredData | null };
    const requests: Array<{ headers: Headers; payload: StoredData }> = [];
    const apiFetch = vi.fn<ApiFetch>(async (_url, init) => {
      requests.push({ headers: new Headers(init?.headers), payload: JSON.parse(String(init?.body)).payload });
      return requests.length === 1
        ? jsonResponse({ version: 3, payload: remote }, 409)
        : jsonResponse({ version: 4 });
    });
    let applied: StoredData | null = null;

    await expect(persistStateSnapshot({
      apiFetch, version, baseline, initial: local, getLocal: () => local,
      apply: (next) => { applied = next; }, wait: async () => {},
    })).resolves.toBe(true);

    expect(requests.map(({ headers }) => headers.get("if-match"))).toEqual(["2", "3"]);
    expect(requests[1].payload.clients).toEqual([
      { ...base.clients[0], phone: "local", company: "remote" }, remote.clients[1],
    ]);
    expect(applied).toEqual(requests[1].payload);
    expect(version.current).toBe(4);
  });

  it("retries transient failures a bounded number of times and reports exhaustion", async () => {
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse({ error: "unavailable" }, 503));
    const result = await persistStateSnapshot({
      apiFetch, version: { current: 1 }, baseline: { current: state() }, initial: state(),
      getLocal: state, apply: () => {}, attempts: 3, wait: async () => {},
    });

    expect(result).toBe(false);
    expect(apiFetch).toHaveBeenCalledTimes(3);
  });
});
