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
  it('marks a protected financial rejection as terminal without discarding local edits', async () => {
    const original = state();
    const local = state({ feeTypes: ['unsaved'] });
    const version = { current: 1 as number | null };
    const baseline = { current: original as StoredData | null };
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse({ error: '已入账收付不可直接修改或删除，请先撤销核实后再修改' }, 400));
    const onRejected = vi.fn();
    const onFailure = vi.fn();
    const apply = vi.fn();
    const wait = vi.fn();
    expect(await persistStateSnapshot({ apiFetch, version, baseline, initial: local, getLocal: () => local, apply, onRejected, onFailure, wait })).toBe(false);
    expect(onFailure).toHaveBeenCalledWith('已入账收付不可直接修改或删除，请先撤销核实后再修改');
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(onRejected).toHaveBeenCalledWith(local);
    expect(wait).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
    expect(baseline.current).toBe(original);
  });
  it("ignores a save response after the login session changes", async () => {
    const original = state();
    const version = { current: 1 as number | null };
    const baseline = { current: original as StoredData | null };
    let current = true;
    const apply = vi.fn();
    const onSaved = vi.fn();
    const apiFetch = vi.fn<ApiFetch>(async () => {
      current = false;
      return jsonResponse({ version: 2 });
    });
    await expect(persistStateSnapshot({
      apiFetch, version, baseline, initial: original, getLocal: () => original,
      apply, onSaved, isCurrent: () => current,
    })).resolves.toBe(false);
    expect(version.current).toBe(1);
    expect(baseline.current).toBe(original);
    expect(apply).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("reconciles a lost response without duplicating the receipt", async () => {
    const base = state();
    const payment = { id: 'receipt', clientId: 'client', docId: 'doc', amount: 50, method: 'cash', paymentDate: '', note: '' };
    const local = state({ payments: [payment] });
    const version = { current: 1 as number | null };
    const baseline = { current: base as StoredData | null };
    let calls = 0;
    const sent: StoredData[] = [];
    const apiFetch = vi.fn<ApiFetch>(async (_url, init) => {
      sent.push(JSON.parse(String(init?.body)).payload);
      calls += 1;
      if (calls === 1) throw new Error('response lost after commit');
      if (calls === 2) return jsonResponse({ version: 2, payload: local }, 409);
      return jsonResponse({ version: 3 });
    });
    await expect(persistStateSnapshot({
      apiFetch, version, baseline, initial: local, getLocal: () => local,
      apply: () => {}, wait: async () => {},
    })).resolves.toBe(true);
    expect(sent).toHaveLength(3);
    expect(sent.every(snapshot => snapshot.payments.length === 1)).toBe(true);
    expect(baseline.current?.payments).toEqual([payment]);
  });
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
