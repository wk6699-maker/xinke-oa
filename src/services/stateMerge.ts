/**
 * 状态合并：按集合/数组/对象逐层做 base-local-remote 三方合并，保留双方新增并尊重删除。
 */
import type { StoredData } from "../types/domain";

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * 键序规范化：对象按 key 排序后重建，数组保持顺序递归。
 *
 * 只做「换个键序」这一件事，不参与任何相等判断；判断仍由下面的 `equal` 用原有的
 * `JSON.stringify` 完成。之所以需要它：原先的 `JSON.stringify(a) === JSON.stringify(b)`
 * 依赖键的插入顺序，同一份数据经不同构造路径（内存 state vs 服务端响应反序列化）会得到
 * 不同键序而被判为不相等，短路大面积失效。
 */
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!isRecord(value)) return value;
  const ordered: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) ordered[key] = canonicalize(value[key]);
  return ordered;
}

/** 深比较：沿用原有的 JSON.stringify 语义，比较前先规范化键序。 */
function equal(left: unknown, right: unknown): boolean {
  return JSON.stringify(canonicalize(left)) === JSON.stringify(canonicalize(right));
}

/** 通用深比较入口；`storedDataEqual` 与模块级比较都复用它，不另写第二套。 */
export function deepEqual(left: unknown, right: unknown): boolean {
  return equal(left, right);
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
  return deepEqual(left, right);
}

/**
 * 服务端视角的形状：**条目内部**的空数组成员一律视为缺键，顶层键保持原样。
 *
 * 服务端自己就是这么比较的：`protectInventorySync` 的 comparable 过滤的是单条记录里的
 * 空数组字段，自动账目（带 sourceId）还会被存档内容覆盖回来。于是客户端快照里补出来的
 * `attachments: []`、`paymentRecords: []` 永远不会出现在 GET payload 上；不把这类形状差异
 * 归一，短路判断永远不成立，回路照旧。
 *
 * 顶层不能丢：顶层键就是各个集合本身，丢掉会让「本地清空某集合」与「baseline 仍有内容」
 * 双双变成「键不存在」而被误判为相等，删除操作会被短路吞掉。`dropEmptyArrays` 只对当前层生效。
 *
 * 只用于「本地与服务端」的比较，不改变 `equal` 的通用语义——本地前后比较仍须区分空集合与缺键。
 */
export function projectServerShape(value: unknown, dropEmptyArrays = true): unknown {
  if (Array.isArray(value)) return value.map((entry) => projectServerShape(entry, dropEmptyArrays));
  if (!isRecord(value)) return value;
  const projected: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (dropEmptyArrays && Array.isArray(entry) && entry.length === 0) continue;
    // 进入下一层后一律按服务端口径丢弃空数组：集合内的条目始终是嵌套层。
    projected[key] = projectServerShape(entry, true);
  }
  return projected;
}

/**
 * 判断本地快照是否仍与服务端 baseline 一致。
 * 服务端下发的 payload 可能带客户端不持有的顶层字段（如 borrowingBorrowers），
 * 因此先按服务端视角投影、再按本地快照拥有的键集对齐后深比较；本地有未同步编辑时必然不等。
 */
export function storedDataMatchesBaseline(local: StoredData, baseline: StoredData | null): boolean {
  if (!baseline) return false;
  // 顶层按 StoredData 的键集比对：集合被清空必须算作差异，因此顶层不丢空数组键。
  const own = projectServerShape(local, false) as Record<string, unknown>;
  const remote = projectServerShape(baseline, false) as Record<string, unknown>;
  const projected: Record<string, unknown> = {};
  for (const key of Object.keys(own)) {
    projected[key] = remote[key];
  }
  return deepEqual(own, projected as StoredData);
}
