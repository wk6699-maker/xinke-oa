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
    const local = state({ feeTypes: ["local"] });
    let current = true;
    const apply = vi.fn();
    const onSaved = vi.fn();
    const apiFetch = vi.fn<ApiFetch>(async () => {
      current = false;
      return jsonResponse({ version: 2 });
    });
    await expect(persistStateSnapshot({
      apiFetch, version, baseline, initial: local, getLocal: () => local,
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
    const apiFetch = vi.fn<ApiFetch>(async (url, init) => {
      const body = JSON.parse(String(init?.body));
      sent.push(url === "/api/state/payments" ? { ...base, payments: body.items } : body.payload);
      calls += 1;
      if (calls === 1) throw new Error('response lost after commit');
      if (calls === 2) return jsonResponse({ version: 2, payload: local }, 409);
      return jsonResponse({ version: 3 });
    });
    await expect(persistStateSnapshot({
      apiFetch, version, baseline, initial: local, getLocal: () => local,
      apply: () => {}, wait: async () => {},
    })).resolves.toBe(true);
    // 第二次收到 409 时服务端 payload 已与本地一致，写前短路跳过第三次 PUT：
    // 少一次必然无变化的写，同时不重复提交回款。
    expect(sent).toHaveLength(2);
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

  it("refuses to apply a remote poll while the local snapshot just emptied a nested array", () => {
    // #20：移除某条记录的最后一个附件后，本地 attachments 变成 []。
    // 这是未同步的编辑，轮询回来的旧 baseline 不能盖掉它，否则服务端仍留着断链附件，
    // 用户的删除被悄悄撤销。
    const base = state({
      records: [{ id: "r1", fee: 100, attachments: [{ id: "a1", name: "凭证.pdf" }] } as never],
    });
    const local = state({ records: [{ id: "r1", fee: 100, attachments: [] } as never] });

    expect(canApplyRemotePoll(base, base)).toBe(true);
    expect(canApplyRemotePoll(local, base)).toBe(false);
  });

  it("still applies a remote poll when the server merely omits an empty nested array", () => {
    // 对照组：服务端存档本来就没有 attachments 键，客户端补出 [] 不是编辑，轮询照常放行。
    const base = state({ records: [{ id: "r1", fee: 100 } as never] });
    const local = state({ records: [{ id: "r1", fee: 100, attachments: [] } as never] });

    expect(canApplyRemotePoll(local, base)).toBe(true);
  });

  it("rebases a concurrent whole-state write and retries with merged latest data", async () => {
    const base = state({ clients: [{ id: "a", name: "old", company: "A", phone: "", email: "", startDate: "", endDate: "", createdAt: "", groupId: "g" }] });
    const local = state({ clients: [{ ...base.clients[0], phone: "local" }] });
    const remote = state({ clients: [{ ...base.clients[0], company: "remote" }, { ...base.clients[0], id: "b", name: "Other" }] });
    const version = { current: 2 as number | null };
    const baseline = { current: base as StoredData | null };
    const requests: Array<{ headers: Headers; payload: StoredData }> = [];
    const apiFetch = vi.fn<ApiFetch>(async (url, init) => {
      const body = JSON.parse(String(init?.body));
      // 票 52 起保存走模块级 PUT（body { items }）；这里把它还原成整包形状，断言合并结果。
      const moduleKey = String(url).startsWith("/api/state/") ? String(url).slice("/api/state/".length) : null;
      requests.push({ headers: new Headers(init?.headers), payload: moduleKey ? ({ ...base, deletedClientIds: [], [moduleKey]: body.items } as StoredData) : body.payload });
      return requests.length === 1
        ? jsonResponse({ version: 3, payload: remote }, 409)
        : jsonResponse({ version: 4, payload: remote });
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
    // 本地有未同步改动：写前短路不成立，失败必须照常重试到次数上限。
    const local = state({ feeTypes: ["local"] });
    const result = await persistStateSnapshot({
      apiFetch, version: { current: 1 }, baseline: { current: state() }, initial: local,
      getLocal: () => local, apply: () => {}, attempts: 3, wait: async () => {},
    });

    expect(result).toBe(false);
    expect(apiFetch).toHaveBeenCalledTimes(3);
  });
});

describe("persistStateSnapshot write-back short circuit", () => {
  it("skips the PUT when the payload matches the last server baseline, even in another key order", async () => {
    const baselineData = state({ feeTypes: ["已同步"] });
    const { feeTypes: ignored, ...rest } = state();
    const local = { feeTypes: baselineData.feeTypes, ...rest } as StoredData;
    const version = { current: 4 as number | null };
    const baseline = { current: baselineData as StoredData | null };
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse({ version: 5 }));
    const onSaved = vi.fn();
    const onUnchanged = vi.fn();

    await expect(persistStateSnapshot({
      apiFetch, version, baseline, initial: local, getLocal: () => local,
      apply: () => {}, onSaved, onUnchanged,
    })).resolves.toBe(true);

    expect(apiFetch).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onUnchanged).toHaveBeenCalledTimes(1);
    expect(version.current).toBe(4);
    expect(baseline.current).toEqual(baselineData);
  });

  it("also skips when a local edit brings the value back to the baseline value", async () => {
    const baselineData = state({ feeTypes: ["a"] });
    const local = state({ feeTypes: ["a"] });
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse({ version: 5 }));

    await expect(persistStateSnapshot({
      apiFetch, version: { current: 1 }, baseline: { current: baselineData }, initial: local,
      getLocal: () => local, apply: () => {},
    })).resolves.toBe(true);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("skips the follow-up PUT after the server stamped fields the client never holds", async () => {
    // #18 的真实链路：用户新增一条费用 → 第一次 PUT 成功，响应 payload 里服务端已补上
    // recordNumber / invoiceSourceVersion，票 03 把它采纳为新 baseline；本地快照仍然只有
    // 自己提交的字段。下一轮同步循环比较 local 与 baseline 时若判为不同，就会再发一次
    // PUT，如此每 ~650ms 一次永不收敛。服务端补的字段必须被裁掉。
    const local = state({ records: [{ id: "r1", amount: 100 } as never] });
    const stamped = state({
      records: [{ id: "r1", amount: 100, recordNumber: "FY-20261209-00022", invoiceSourceVersion: 1 } as never],
    });
    const version = { current: 5 as number | null };
    const baseline = { current: stamped as StoredData | null };
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse({ version: 6 }));
    const onUnchanged = vi.fn();

    await expect(persistStateSnapshot({
      apiFetch, version, baseline, initial: local, getLocal: () => local,
      apply: () => {}, onUnchanged,
    })).resolves.toBe(true);

    expect(apiFetch).not.toHaveBeenCalled();
    expect(onUnchanged).toHaveBeenCalledTimes(1);
    expect(version.current).toBe(5);
  });

  it("still writes when the local edit only changes a value inside a stamped collection entry", async () => {
    // 裁剪只丢弃「本地没有的键」，本地真改过的值必须照旧触发写入，否则编辑会丢。
    const baselineData = state({ records: [{ id: "r1", amount: 100, recordNumber: "FY-1" } as never] });
    const local = state({ records: [{ id: "r1", amount: 250 } as never] });
    const version = { current: 3 as number | null };
    const baseline = { current: baselineData as StoredData | null };
    const saved = state({ records: [{ id: "r1", amount: 250, recordNumber: "FY-1" } as never] });
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse({ version: 4, payload: saved }));

    await expect(persistStateSnapshot({
      apiFetch, version, baseline, initial: local, getLocal: () => local, apply: () => {},
    })).resolves.toBe(true);

    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it("writes when the local content diverges from the baseline and adopts the saved payload as the new baseline", async () => {
    const base = state();
    const local = state({ feeTypes: ["local"] });
    const saved = state({ feeTypes: ["local"], emailSchedule: { enabled: false, frequency: "daily", sendTime: "09:00", recipients: [] } });
    const version = { current: 2 as number | null };
    const baseline = { current: base as StoredData | null };
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse({ version: 3, payload: saved }));
    const onSaved = vi.fn();

    await expect(persistStateSnapshot({
      apiFetch, version, baseline, initial: local, getLocal: () => local, apply: () => {}, onSaved,
    })).resolves.toBe(true);

    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(baseline.current).toEqual(saved);
    expect(onSaved).toHaveBeenCalledWith(local);
  });

  it("keeps failing writes failing instead of treating them as already synced", async () => {
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse({ error: "unavailable" }, 503));
    const local = state({ feeTypes: ["local"] });

    await expect(persistStateSnapshot({
      apiFetch, version: { current: 1 }, baseline: { current: state() }, initial: local,
      getLocal: () => local, apply: () => {}, attempts: 2, wait: async () => {},
    })).resolves.toBe(false);
    expect(apiFetch).toHaveBeenCalledTimes(2);
  });
});

describe("persistStateSnapshot 模块级写回（票 52）", () => {
  it("只对变化的集合发 PUT /api/state/<moduleKey>，body 是 { items } 并带 If-Match", async () => {
    const base = state();
    const local = state({ feeTypes: ["a"] });
    const version = { current: 1 as number | null };
    const baseline = { current: base as StoredData | null };
    const calls: Array<{ url: string; body: unknown; ifMatch: string | null }> = [];
    const apiFetch = vi.fn<ApiFetch>(async (url, init) => {
      calls.push({
        url: String(url),
        body: JSON.parse(String(init?.body)),
        ifMatch: new Headers(init?.headers).get("if-match"),
      });
      return jsonResponse({ version: 2, updatedAt: "2026-12-28T00:00:00.000Z", module: "feeTypes", items: ["a"] });
    });
    const onSaved = vi.fn();

    await expect(persistStateSnapshot({
      apiFetch, version, baseline, initial: local, getLocal: () => local, apply: () => {}, onSaved,
    })).resolves.toBe(true);

    expect(calls).toEqual([{ url: "/api/state/feeTypes", body: { items: ["a"] }, ifMatch: "1" }]);
    expect(version.current).toBe(2);
    expect(baseline.current?.feeTypes).toEqual(["a"]);
    expect(baseline.current?.records).toEqual(base.records);
    expect(onSaved).toHaveBeenCalledWith(local);
  });

  it("多个模块依次写入，每个模块都用上一个响应的新版本", async () => {
    const base = state();
    const local = state({ feeTypes: ["a"], records: [{ id: "r1", amount: 1 } as never] });
    const version = { current: 1 as number | null };
    const baseline = { current: base as StoredData | null };
    const urls: string[] = [];
    const versions: Array<string | null> = [];
    let nextVersion = 2;
    const apiFetch = vi.fn<ApiFetch>(async (url, init) => {
      urls.push(String(url));
      versions.push(new Headers(init?.headers).get("if-match"));
      const moduleKey = String(url).split("/").pop()!;
      const items = JSON.parse(String(init?.body)).items;
      return jsonResponse({ version: nextVersion++, module: moduleKey, items });
    });

    await expect(persistStateSnapshot({
      apiFetch, version, baseline, initial: local, getLocal: () => local, apply: () => {},
    })).resolves.toBe(true);

    expect(urls).toEqual(["/api/state/records", "/api/state/feeTypes"]);
    expect(versions).toEqual(["1", "2"]);
    expect(version.current).toBe(3);
    expect(baseline.current?.records).toEqual(local.records);
    expect(baseline.current?.feeTypes).toEqual(["a"]);
  });

  it("模块级 PUT 遇到 409 时合并远端改动并重试", async () => {
    const base = state({ feeTypes: ["a"] });
    const local = state({ feeTypes: ["a", "local"] });
    const remote = state({ feeTypes: ["a", "remote"] });
    const version = { current: 1 as number | null };
    const baseline = { current: base as StoredData | null };
    let calls = 0;
    const bodies: unknown[] = [];
    const apiFetch = vi.fn<ApiFetch>(async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      calls += 1;
      if (calls === 1) return jsonResponse({ version: 2, payload: remote }, 409);
      return jsonResponse({ version: 3, module: "feeTypes", items: ["a", "local", "remote"] });
    });
    let applied: StoredData | null = null;

    await expect(persistStateSnapshot({
      apiFetch, version, baseline, initial: local, getLocal: () => local,
      apply: (next) => { applied = next; }, wait: async () => {},
    })).resolves.toBe(true);

    expect(calls).toBe(2);
    expect(bodies[1]).toEqual({ items: ["a", "local", "remote"] });
    expect(version.current).toBe(3);
    expect(applied?.feeTypes).toEqual(["a", "local", "remote"]);
    expect(baseline.current?.feeTypes).toEqual(["a", "local", "remote"]);
  });

  it("非数组字段变化时回退整包 PUT", async () => {
    const base = state();
    const local = state({ emailSchedule: { ...base.emailSchedule, enabled: true } });
    const version = { current: 1 as number | null };
    const baseline = { current: base as StoredData | null };
    const urls: string[] = [];
    const apiFetch = vi.fn<ApiFetch>(async (url, init) => {
      urls.push(String(url));
      return jsonResponse({ version: 2, payload: JSON.parse(String(init?.body)).payload });
    });

    await expect(persistStateSnapshot({
      apiFetch, version, baseline, initial: local, getLocal: () => local, apply: () => {},
    })).resolves.toBe(true);

    expect(urls).toEqual(["/api/state"]);
    expect(baseline.current?.emailSchedule.enabled).toBe(true);
  });

  it("模块级 PUT 被 4xx 拒绝时标记终态并回调错误", async () => {
    const base = state();
    const local = state({ feeTypes: ["a"] });
    const version = { current: 1 as number | null };
    const baseline = { current: base as StoredData | null };
    const apiFetch = vi.fn<ApiFetch>(async () => jsonResponse({ error: "Invalid module payload" }, 400));
    const onRejected = vi.fn();
    const onFailure = vi.fn();
    const wait = vi.fn();

    await expect(persistStateSnapshot({
      apiFetch, version, baseline, initial: local, getLocal: () => local,
      apply: () => {}, onRejected, onFailure, wait,
    })).resolves.toBe(false);

    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(onRejected).toHaveBeenCalledWith(local);
    expect(onFailure).toHaveBeenCalledWith("Invalid module payload");
    expect(wait).not.toHaveBeenCalled();
    expect(version.current).toBe(1);
  });
});
