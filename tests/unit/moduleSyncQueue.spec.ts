import { describe, expect, it, vi } from "vitest";
import { ModuleSyncQueue, mergeModuleChanges, type ApiFetch } from "../../src/services/moduleSyncQueue";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("ModuleSyncQueue", () => {
  it("keeps unrelated remote edits while replaying local updates and deletions", () => {
    const base = [{ id: "a", name: "old" }, { id: "b", name: "old" }];
    const local = [{ id: "a", name: "local" }];
    const remote = [{ id: "a", name: "old" }, { id: "b", name: "old" }, { id: "c", name: "remote" }];
    expect(mergeModuleChanges(base, local, remote)).toEqual([
      { id: "a", name: "local" }, { id: "c", name: "remote" },
    ]);
  });

  it("rebases a conflicting module write on the latest remote records", async () => {
    let reads = 0;
    let writes = 0;
    const bodies: unknown[][] = [];
    const apiFetch = vi.fn<ApiFetch>(async (input, init) => {
      if (String(input) === "/api/state") {
        reads++;
        return jsonResponse({ version: reads, payload: { clients: reads === 1
          ? [{ id: "a", name: "old" }]
          : [{ id: "a", name: "old" }, { id: "b", name: "other user" }] } });
      }
      bodies.push(JSON.parse(String(init?.body)).items);
      return ++writes === 1 ? jsonResponse({ error: "conflict" }, 409) : jsonResponse({ version: 3 });
    });
    const queue = new ModuleSyncQueue(apiFetch, { current: null });
    await expect(queue.sync("clients", [{ id: "a", name: "mine" }])).resolves.toBe(true);
    expect(bodies[1]).toEqual([{ id: "a", name: "mine" }, { id: "b", name: "other user" }]);
    expect(queue.pending).toBe(false);
  });
  it("serializes modules and keeps an in-flight write separate from queued updates", async () => {
    const calls: Array<{ url: string; body?: string }> = [];
    let releaseFirst!: () => void;
    let announceFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const firstStarted = new Promise<void>((resolve) => { announceFirst = resolve; });
    const apiFetch = vi.fn<ApiFetch>(async (input, init) => {
      const url = String(input);
      calls.push({ url, body: typeof init?.body === "string" ? init.body : undefined });
      if (url === "/api/state" && calls.filter((call) => call.url === url).length === 1) {
        announceFirst();
        await firstGate;
      }
      if (url === "/api/state") return jsonResponse({ version: 10 });
      return jsonResponse({ version: 11 });
    });
    const serverVersion = { current: null as number | null };
    const queue = new ModuleSyncQueue(apiFetch, serverVersion);

    const clientsOne = queue.sync("clients", [{ id: "old" }]);
    await firstStarted;
    const clientsTwo = queue.sync("clients", [{ id: "latest" }]);
    const payments = queue.sync("payments", [{ id: "payment" }]);
    releaseFirst();

    await expect(Promise.all([clientsOne, clientsTwo, payments])).resolves.toEqual([true, true, true]);
    const writes = calls.filter((call) => call.url.startsWith("/api/state/") );
    expect(writes.map((call) => call.url)).toEqual([
      "/api/state/clients", "/api/state/clients", "/api/state/payments",
    ]);
    expect(writes.map((call) => call.body)).toEqual([
      JSON.stringify({ items: [{ id: "old" }] }),
      JSON.stringify({ items: [{ id: "latest" }] }),
      JSON.stringify({ items: [{ id: "payment" }] }),
    ]);
    expect(serverVersion.current).toBe(11);
  });

  it("refreshes the version and retries a 409 conflict up to success", async () => {
    let version = 4;
    let writes = 0;
    const apiFetch = vi.fn<ApiFetch>(async (input) => {
      if (String(input) === "/api/state") return jsonResponse({ version: version++ });
      writes += 1;
      return writes === 1 ? jsonResponse({ error: "conflict" }, 409) : jsonResponse({ version: 7 });
    });
    const serverVersion = { current: null as number | null };
    const queue = new ModuleSyncQueue(apiFetch, serverVersion);

    await expect(queue.sync("clients", [])).resolves.toBe(true);
    expect(writes).toBe(2);
    expect(serverVersion.current).toBe(7);
    const writeCalls = apiFetch.mock.calls.filter(([url]) => String(url) === "/api/state/clients");
    expect(writeCalls.map(([, init]) => new Headers(init?.headers).get("if-match"))).toEqual(["4", "5"]);
  });

  it("returns false after retryable server failures are exhausted", async () => {
    const apiFetch = vi.fn<ApiFetch>(async (input) =>
      String(input) === "/api/state" ? jsonResponse({ version: 1 }) : jsonResponse({}, 503),
    );
    const queue = new ModuleSyncQueue(apiFetch, { current: null }, 3);

    await expect(queue.sync("clients", [])).resolves.toBe(false);
    expect(apiFetch.mock.calls.filter(([url]) => String(url) === "/api/state/clients")).toHaveLength(3);
  });

  it("does not retry non-conflict client errors", async () => {
    const apiFetch = vi.fn<ApiFetch>(async (input) =>
      String(input) === "/api/state" ? jsonResponse({ version: 1 }) : jsonResponse({}, 403),
    );
    const queue = new ModuleSyncQueue(apiFetch, { current: null });

    await expect(queue.sync("clients", [])).resolves.toBe(false);
    expect(apiFetch.mock.calls.filter(([url]) => String(url) === "/api/state/clients")).toHaveLength(1);
  });

  it("returns false after network errors are exhausted", async () => {
    const apiFetch = vi.fn<ApiFetch>(async () => { throw new Error("offline"); });
    const queue = new ModuleSyncQueue(apiFetch, { current: null }, 2);

    await expect(queue.sync("clients", [])).resolves.toBe(false);
    expect(apiFetch).toHaveBeenCalledTimes(2);
  });
});

describe("ModuleSyncQueue write-back short circuit", () => {
  it("skips the module PUT when the server already holds the same items", async () => {
    let writes = 0;
    const apiFetch = vi.fn<ApiFetch>(async (input) => {
      if (String(input) === "/api/state") {
        return jsonResponse({ version: 6, payload: { clients: [{ id: "a", name: "same" }] } });
      }
      writes += 1;
      return jsonResponse({ version: 7 });
    });
    const queue = new ModuleSyncQueue(apiFetch, { current: null });

    await expect(queue.sync("clients", [{ name: "same", id: "a" }])).resolves.toBe(true);
    expect(writes).toBe(0);
  });

  it("still writes module changes that differ from the server items", async () => {
    const bodies: unknown[] = [];
    const apiFetch = vi.fn<ApiFetch>(async (input, init) => {
      if (String(input) === "/api/state") {
        return jsonResponse({ version: 1, payload: { clients: [{ id: "a", name: "server" }] } });
      }
      bodies.push(JSON.parse(String(init?.body)).items);
      return jsonResponse({ version: 2 });
    });
    const queue = new ModuleSyncQueue(apiFetch, { current: null });

    await expect(queue.sync("clients", [{ id: "a", name: "local" }])).resolves.toBe(true);
    expect(bodies).toEqual([[{ id: "a", name: "local" }]]);
  });

  it("still writes a module item whose nested array was emptied locally", async () => {
    // #20 的反证：单模块短路用的是两侧对称的 `projectServerShape`（各层丢空数组），
    // 所以「本地清空 attachments、服务端还有内容」不会被吞成一致。若哪天有人把它也
    // 改成 `storedDataMatchesBaseline` 那套「有对照的归一」，这条会立刻变红。
    let writes = 0;
    const bodies: unknown[] = [];
    const apiFetch = vi.fn<ApiFetch>(async (input, init) => {
      if (String(input) === "/api/state") {
        return jsonResponse({
          version: 1,
          payload: { clients: [{ id: "a", name: "same", attachments: [{ id: "f1" }] }] },
        });
      }
      writes += 1;
      bodies.push(JSON.parse(String(init?.body)).items);
      return jsonResponse({ version: 2 });
    });
    const queue = new ModuleSyncQueue(apiFetch, { current: null });

    await expect(
      queue.sync("clients", [{ id: "a", name: "same", attachments: [] }]),
    ).resolves.toBe(true);
    expect(writes, "清空嵌套数组必须真的发出模块 PUT").toBe(1);
    expect(bodies[0]).toEqual([{ id: "a", name: "same", attachments: [] }]);
  });
});
