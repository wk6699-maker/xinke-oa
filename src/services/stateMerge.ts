/**
 * 状态合并：按集合/数组/对象逐层做 base-local-remote 三方合并，保留双方新增并尊重删除。
 */
import type { StoredData } from "../types/domain";

function equal(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function mergeValue(base: unknown, local: unknown, remote: unknown): unknown {
  if (equal(local, base)) return remote;
  if (equal(remote, base)) return local;
  if (equal(local, remote)) return local;

  if (!Array.isArray(base) && Array.isArray(local) && Array.isArray(remote)) {
    const identified = [...local, ...remote].every(
      (item) => item && typeof item === "object" && typeof item.id === "string",
    );
    if (identified) {
      const items = new Map(remote.map((item) => [item.id, item]));
      local.forEach((item) => items.set(item.id, item));
      return [...items.values()];
    }
    if ([...local, ...remote].every((item) => item == null || typeof item !== "object")) {
      return [...new Set([...local, ...remote])];
    }
    return local;
  }

  if (Array.isArray(base) && Array.isArray(local) && Array.isArray(remote)) {
    const identified = [...base, ...local, ...remote].every(
      (item) => item && typeof item === "object" && typeof item.id === "string",
    );
    if (identified) {
      const baseById = new Map(base.map((item) => [item.id, item]));
      const localById = new Map(local.map((item) => [item.id, item]));
      const remoteById = new Map(remote.map((item) => [item.id, item]));
      const merged = new Map<string, unknown>();
      const order = [...remote.map((item) => item.id), ...local.map((item) => item.id)];
      for (const id of order) {
        const before = baseById.get(id);
        const own = localById.get(id);
        const theirs = remoteById.get(id);
        if (before !== undefined && own === undefined && theirs === undefined) continue;
        if (before !== undefined && own === undefined) continue;
        if (before !== undefined && theirs === undefined) {
          if (own !== undefined && equal(own, before)) continue;
          if (own !== undefined) merged.set(id, own);
          continue;
        }
        if (own === undefined) {
          if (theirs !== undefined) merged.set(id, theirs);
        } else if (theirs === undefined || before === undefined) {
          merged.set(id, own);
        } else {
          merged.set(id, mergeValue(before, own, theirs));
        }
      }
      return [...merged.values()];
    }

    if ([...base, ...local, ...remote].every((item) => item == null || typeof item !== "object")) {
      const before = new Set(base);
      const own = new Set(local);
      const theirs = new Set(remote);
      return [...new Set([...local, ...remote])].filter((item) => {
        const had = before.has(item);
        const hasLocal = own.has(item);
        const hasRemote = theirs.has(item);
        if (had && !hasLocal) return false;
        if (had && !hasRemote && hasLocal) return true;
        return hasLocal || hasRemote;
      });
    }
    return local;
  }

  if (base && local && remote && typeof base === "object" && typeof local === "object" && typeof remote === "object") {
    const before = base as Record<string, unknown>;
    const own = local as Record<string, unknown>;
    const theirs = remote as Record<string, unknown>;
    const merged: Record<string, unknown> = {};
    for (const key of new Set([...Object.keys(before), ...Object.keys(own), ...Object.keys(theirs)])) {
      merged[key] = mergeValue(before[key], own[key], theirs[key]);
      if (merged[key] === undefined) delete merged[key];
    }
    return merged;
  }

  return local;
}

export function mergeStoredData(
  base: StoredData | null,
  local: StoredData,
  remote: StoredData,
): StoredData {
  const merged = mergeValue(base || {}, local, remote) as StoredData;
  function authoritativeEntries<T extends { id: string; sourceId?: string }>(localItems: T[] = [], remoteItems: T[] = []) {
    const authoritative = remoteItems.filter(item => item.sourceId);
    const ids = new Set(authoritative.map(item => item.id));
    // Inventory entries are written atomically by the server, never by browser merge.
    return [...localItems.filter(item => !ids.has(item.id) && !item.sourceId), ...authoritative];
  }
  merged.records = authoritativeEntries(merged.records, remote.records);
  merged.costs = authoritativeEntries(merged.costs, remote.costs);
  const paidCosts = new Map((remote.costs || []).filter(cost => cost.paymentRecords?.length).map(cost => [cost.id, cost]));
  // A server-confirmed payment must survive stale edits from another browser.
  merged.costs = merged.costs.map(cost => {
    const paid = paidCosts.get(cost.id);
    return paid ? { ...cost, amount: paid.amount, supplier: paid.supplier, paymentStatus: paid.paymentStatus, paymentRecords: paid.paymentRecords } : cost;
  });
  merged.payments = authoritativeEntries(merged.payments, remote.payments);
  const deleted = new Set(remote.deletedClientIds || []);
  merged.deletedClientIds = remote.deletedClientIds || [];
  merged.clients = (merged.clients || []).filter(item => !deleted.has(item.id));
  merged.records = (merged.records || []).filter(item => !deleted.has(item.clientId));
  merged.payments = (merged.payments || []).filter(item => !deleted.has(item.clientId));
  merged.costs = (merged.costs || []).filter(item => !deleted.has(item.clientId));
  merged.customerInfos = (merged.customerInfos || []).filter(item => !deleted.has(item.clientId));
  return merged;
}

export function storedDataEqual(left: StoredData, right: StoredData) {
  return equal(left, right);
}
