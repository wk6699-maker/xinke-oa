/**
 * 模块同步队列：按模块串行提交，冲突时做 base/local/remote 三方合并，并对 5xx 指数退避重试。
 * 提交前先比对服务端已保存的内容，相同则跳过这次 PUT（远端没有任何变化）。
 */
import { deepEqual, projectServerShape } from "./stateMerge";

export type ApiFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

type QueueEntry = {
  items: unknown[];
  waiters: Array<(ok: boolean) => void>;
};

type Identified = { id: string };

export function mergeModuleChanges(base: unknown[], local: unknown[], remote: unknown[]): unknown[] {
  const identified = (items: unknown[]): items is Identified[] =>
    items.every((item) => !!item && typeof item === "object" && typeof (item as Identified).id === "string");
  if (!identified(base) || !identified(local) || !identified(remote)) return local;
  const before = new Map(base.map((item) => [item.id, item]));
  const after = new Map(local.map((item) => [item.id, item]));
  const merged = new Map(remote.map((item) => [item.id, item]));
  for (const id of before.keys()) if (!after.has(id)) merged.delete(id);
  for (const [id, item] of after) {
    if (!before.has(id) || !deepEqual(before.get(id), item)) merged.set(id, item);
  }
  return [...merged.values()];
}

export class ModuleSyncQueue {
  private queue = new Map<string, QueueEntry>();
  private running = false;

  constructor(
    private readonly apiFetch: ApiFetch,
    private readonly serverVersion: { current: number | null },
    private readonly maxAttempts = 3,
  ) {}

  get pending() { return this.running || this.queue.size > 0; }

  sync(moduleKey: string, items: unknown[]): Promise<boolean> {
    return new Promise((resolve) => {
      const queued = this.queue.get(moduleKey);
      if (queued) {
        queued.items = items;
        queued.waiters.push(resolve);
      } else {
        this.queue.set(moduleKey, { items, waiters: [resolve] });
      }
      if (!this.running) void this.flush();
    });
  }

  private async flush() {
    this.running = true;
    try {
      while (this.queue.size) {
        const next = this.queue.entries().next().value as
          | [string, QueueEntry]
          | undefined;
        if (!next) break;
        const [moduleKey, entry] = next;
        this.queue.delete(moduleKey);
        const ok = await this.persist(moduleKey, entry.items);
        entry.waiters.forEach((resolve) => resolve(ok));
      }
    } finally {
      this.running = false;
      if (this.queue.size) void this.flush();
    }
  }

  private async persist(moduleKey: string, items: unknown[]): Promise<boolean> {
    let base: unknown[] | undefined;
    let proposed = items;
    for (let attempt = 0; attempt < this.maxAttempts; attempt += 1) {
      try {
        const state = await this.apiFetch("/api/state", {
          headers: { accept: "application/json" },
        });
        if (!state.ok) {
          if (state.status >= 500 && attempt + 1 < this.maxAttempts) continue;
          return false;
        }
        const { version, payload } = (await state.json()) as { version: number; payload?: Record<string, unknown[]> };
        const remoteItems = payload?.[moduleKey];
        if (base === undefined && remoteItems) base = remoteItems;
        else if (base && remoteItems) proposed = mergeModuleChanges(base, items, remoteItems);
        // 服务端已保存的内容与本次要写的一致：远端不会有任何变化，跳过 PUT。
        if (
          Array.isArray(remoteItems) &&
          deepEqual(projectServerShape(proposed), projectServerShape(remoteItems))
        ) {
          this.serverVersion.current = version;
          return true;
        }
        const response = await this.apiFetch(`/api/state/${moduleKey}`, {
          method: "PUT",
          headers: {
            "content-type": "application/json",
            "if-match": String(version),
          },
          body: JSON.stringify({ items: proposed }),
        });
        if (response.ok) {
          this.serverVersion.current = (await response.json() as { version: number }).version;
          return true;
        }
        if (response.status === 409 || response.status >= 500) {
          if (attempt + 1 < this.maxAttempts) continue;
        }
        return false;
      } catch {
        if (attempt + 1 >= this.maxAttempts) return false;
      }
    }
    return false;
  }
}
