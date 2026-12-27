/**
 * 状态合并：按集合/数组/对象逐层做 base-local-remote 三方合并，保留双方新增并尊重删除。
 */
import type { StoredData } from "../types/domain";
import { stateArrayModules } from "../../shared/state-modules.mjs";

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
 * 服务端视角的形状：把空数组成员视为缺键（服务端写库时会省略它们）。
 *
 * 服务端自己就是这么比较的：`protectInventorySync` 的 comparable 过滤的是单条记录里的
 * 空数组字段，自动账目（带 sourceId）还会被存档内容覆盖回来。于是客户端快照里补出来的
 * `attachments: []`、`paymentRecords: []` 永远不会出现在 GET payload 上；不把这类形状差异
 * 归一，短路判断永远不成立，回路照旧。
 *
 * `dropEmptyArrays` 对**递归下去的每一层**同样生效，没有「当前层一种、嵌套层另一种」的开关：
 * 两个调用方各自只要一种统一口径——
 *
 * - `moduleSyncQueue`（单模块短路）：默认 `true`，各层都按服务端口径丢空数组；
 * - `storedDataMatchesBaseline`：传 `false`，**各层都保留空数组键**。那里的「空数组 ≡ 缺键」
 *   由 `dropEmptyArraysMissingFrom` 显式表达——它只在**服务端确实没有该键**时才归一。若在
 *   这里就把嵌套空数组丢掉，本地「把 attachments 由 [{id}] 清空」会被投影成「键不存在」，
 *   与服务端省略空数组的形状混淆，短路误判为一致（#20）。
 *
 * 曾有第三个参数 `nestedDropEmptyArrays` 用来分别控制两层，实测全部调用点都传
 * `false/false` 或默认的 `true/true`，两个方向都没有调用方，属于无覆盖的死参数，已删除
 * （t30 F-03）。要加回来必须同时给出「只有该参数在场才能过」的用例，否则先证明有需求。
 *
 * 只用于「本地与服务端」的比较，不改变 `equal` 的通用语义——本地前后比较仍须区分空集合与缺键。
 */
export function projectServerShape(value: unknown, dropEmptyArrays = true): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => projectServerShape(entry, dropEmptyArrays));
  }
  if (!isRecord(value)) return value;
  const projected: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (dropEmptyArrays && Array.isArray(entry) && entry.length === 0) continue;
    projected[key] = projectServerShape(entry, dropEmptyArrays);
  }
  return projected;
}

/**
 * 服务端会**省略**空数组：`attachments: []`、`paymentRecords: []` 不会出现在 GET payload 上
 * （`server/inventory.mjs:699` 的 comparable 过滤；自动账目由服务端直接生成，本来就不写这个键）。
 * 所以客户端快照里补出来的空数组不是编辑——但**只在服务端确实没有该键时**成立：
 * 服务端留着非空内容而本地清空，是真实编辑，差异必须保留（#20）。
 *
 * 与 `trimToReferenceShape` 的分工：那个负责「服务端多出来的键」，这个负责「本地多出来的
 * 空数组键」，两边都不做无差别裁剪——否则「本地删除」会被当成「服务端补字段」吞掉。
 */
function dropEmptyArraysMissingFrom(value: unknown, reference: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry, index) =>
      dropEmptyArraysMissingFrom(entry, Array.isArray(reference) ? reference[index] : undefined),
    );
  }
  if (!isRecord(value)) return value;
  const kept: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    const counterpart = isRecord(reference) ? reference[key] : undefined;
    // 本地是空数组、服务端连键都没有：服务端省略空数组的合法形状，不算编辑。
    if (Array.isArray(entry) && entry.length === 0 && counterpart === undefined) continue;
    kept[key] = dropEmptyArraysMissingFrom(entry, counterpart);
  }
  return kept;
}

/**
 * 按「参考形状」递归裁剪：只保留 `reference` 也拥有的键，值取自 `value`。
 *
 * 用途是把服务端 baseline 裁剪成客户端快照的形状后再比较。服务端在写入时会补一批
 * 客户端从不持有的字段——`recordNumber`（`server/record-numbering.mjs`）、
 * `invoiceSourceVersion`（`server/customer-invoice-sources.mjs`）、
 * `operatorId`/`operatorName`/`operatorUpdatedAt`（`server/record-operators.mjs`）——
 * 它们出现在**集合条目的内部**，只对齐顶层键时整个数组被原样搬过去，深比较必为假，
 * 写回短路永久失效（#18：保存后每 ~650ms 一次全量 PUT）。
 *
 * 裁剪的边界：
 * - 对象按 `reference` 的键集裁剪，`reference` 没有的键一律丢弃；
 * - 数组按**下标**对齐逐项裁剪，但**长度必须一致**：条目数变化（本地新增或删除一条）
 *   是真实编辑，长度不同时原样返回 `value`，让长度差异继续被判定为不同；
 * - `reference` 是标量/`null`/数组而 `value` 是对象时不做裁剪，直接返回 `value`，
 *   让类型不一致继续暴露为差异。
 *
 * 唯一例外是**嵌套层的非空数组**（`depth > 0`）：本地把 `attachments` 键整个删掉、
 * 服务端还留着 `[{id:'a1'}]`，这也是真实编辑，不能因为「本地没有这个键」就裁成一致
 * （#20 场景二）。顶层不走这条——顶层键就是各个集合本身，`borrowingBorrowers` 这类
 * 服务端专属集合必须照旧丢掉，否则短路永久失效（#18）。
 */
function trimToReferenceShape(value: unknown, reference: unknown, depth = 0): unknown {
  if (Array.isArray(reference)) {
    if (!Array.isArray(value)) return value;
    // 长度不同即条目增删：不裁剪，保留原值让比较看到长度差异。
    if (value.length !== reference.length) return value;
    return reference.map((entry, index) => trimToReferenceShape(value[index], entry, depth + 1));
  }
  if (!isRecord(reference)) return value;
  if (!isRecord(value)) return value;
  const trimmed: Record<string, unknown> = {};
  for (const key of Object.keys(reference)) {
    trimmed[key] = trimToReferenceShape(value[key], reference[key], depth + 1);
  }
  // 本地删掉了整个键、服务端仍有内容：条目内容被删减，是真实编辑（#20 场景二）。
  if (depth > 0) {
    for (const key of Object.keys(value)) {
      if (key in trimmed) continue;
      const entry = value[key];
      if (Array.isArray(entry) && entry.length > 0) trimmed[key] = entry;
    }
  }
  return trimmed;
}

/**
 * 服务端所有权字段：权威完全在服务端，客户端没有任何合法修改途径。
 *
 * - `recordNumber`：`server/record-numbering.mjs` 按单据顺序编号，库存单据（`inventory.documents`
 *   与 `inventory.lines`）也归它编号，所以要**递归**剥，不能只剥 `records`；
 * - `invoiceSourceVersion`：`server/customer-invoice-sources.mjs`；
 * - `operatorId` / `operatorName` / `operatorUpdatedAt`：`server/record-operators.mjs`。
 *
 * 为什么必须整类剔除，而不是按值比较：客户端**没有决定这些值的权力**，它手里那个
 * 只是「上一次同步拿到的快照」，天然落后于 baseline。
 *
 * - `operatorUpdatedAt`：服务端在每次实质变化时盖新时间戳（`server/record-operators.mjs:16`），
 *   客户端不产生这个值（#19 已去掉本地自盖），保留的是上一轮的旧值。PUT 成功、baseline
 *   换成服务端新值的那一刻，本地还是旧值——`equal(local, base)` 不成立，`mergeValue`
 *   把它判成「本地有未同步改动」，短路失效；
 * - `operatorId` / `operatorName`：客户端为乐观显示保留当前操作者（#19 有意保留），
 *   服务端按落盘时的操作者覆盖。同一人连改时相等，换人或客户端乐观值与权威值不一致时不等；
 * - `recordNumber` / `invoiceSourceVersion`：纯服务端生成，客户端只在拿回响应后才有值。
 *
 * 这类字段的值「可能永远与 baseline 不同」，任何按值比较的方案都治不了，只能不参与比较。
 * 注意：`server/record-operators.mjs:12-15` 对无实质变化的保存会原样保留旧归属，
 * 所以剔除并不会让「真改动」被漏判——实质变化仍会体现在别的字段上。
 *
 * 剔除不丢失信息：这 5 个字段在 UI 上一个编辑入口都没有（`recordNumber` 只在
 * `BorrowingLedger.tsx` 里展示，`invoiceSourceVersion` 只读），本地值本来就不是「改动」。
 */
const SERVER_OWNED_KEYS = new Set([
  "recordNumber",
  "invoiceSourceVersion",
  "operatorId",
  "operatorName",
  "operatorUpdatedAt",
]);

/**
 * 递归剥掉服务端所有权字段。
 *
 * **只用于 `storedDataMatchesBaseline` 这条「本地 vs 服务端」的路径**，
 * 绝不能用它改写 `deepEqual` / `storedDataEqual` / `equal`：本地前后比较必须保留这些字段，
 * 否则「本地 A 状态 vs 本地 B 状态」只差一个操作人时间戳时会被误判相等，编辑会丢。
 */
function stripServerOwnedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripServerOwnedKeys);
  if (!isRecord(value)) return value;
  const stripped: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (SERVER_OWNED_KEYS.has(key)) continue;
    stripped[key] = stripServerOwnedKeys(entry);
  }
  return stripped;
}

/**
 * 判断本地快照是否仍与服务端 baseline 一致。
 *
 * 三个形状差异都要归一，缺一不可：
 * 1. **本地键集裁剪**（`trimToReferenceShape`）：服务端 payload 会带客户端不持有的键，
 *    顶层如 `borrowingBorrowers`，集合条目内部如 `recordNumber`；
 * 2. **剥离服务端所有权字段**（`stripServerOwnedKeys`）：这些键两边都有但值永远不等，
 *    按键集裁剪裁不掉；
 * 3. **服务端省略的空数组**（`dropEmptyArraysMissingFrom`）：服务端写库时丢掉空数组，
 *    客户端快照里补出来的 `attachments: []` 不是编辑——但只在服务端没有该键时成立。
 *
 * 只做第一项时短路仍然失效——#18 的 25 秒 37 次 PUT 就是这么来的。
 * 本地有未同步编辑时必然不等，删除（本地集合或嵌套数组清空）也照旧算差异（#20）。
 */
export function storedDataMatchesBaseline(local: StoredData, baseline: StoredData | null): boolean {
  if (!baseline) return false;
  // 所有层都保留空数组键：本地清空嵌套数组（移除最后一个附件）必须算作差异（#20）。
  // 「服务端省略空数组」由 dropEmptyArraysMissingFrom 单独归一，不在这里丢键。
  const own = projectServerShape(local, false);
  const remote = projectServerShape(baseline, false);
  const comparable = stripServerOwnedKeys(trimToReferenceShape(remote, own));
  return deepEqual(stripServerOwnedKeys(dropEmptyArraysMissingFrom(own, remote)), comparable);
}

/**
 * 找出本地快照相对 baseline 变化了哪些「模块级可写」的集合键（票 52）。
 *
 * 返回值：
 * - `modules`：发生变化的数组型集合键，前端只对这些模块逐个发 `PUT /api/state/<moduleKey>`；
 * - `needsWholeWrite`：是否只能整包写——baseline 缺失，或模块之外的键
 *   （`deletedClientIds`、`supplierDetails`、`emailSchedule`、`regionCatalog`）也有变化。
 *
 * 比较复用 `storedDataMatchesBaseline` 的服务端视角归一（键序、服务端所有权字段、
 * 省略的空数组），与整包写回短路同一套口径，不另写第二套比较。
 */
export function changedStateModules(
  local: StoredData,
  baseline: StoredData | null,
): { modules: string[]; needsWholeWrite: boolean } {
  if (!baseline) return { modules: [], needsWholeWrite: true };
  const modules: string[] = [];
  for (const key of stateArrayModules as Array<keyof StoredData>) {
    const probe = { ...baseline, [key]: local[key] } as StoredData;
    if (!storedDataMatchesBaseline(probe, baseline)) modules.push(key as string);
  }
  const rest = { ...local } as Record<string, unknown>;
  for (const key of stateArrayModules) rest[key] = (baseline as Record<string, unknown>)[key];
  const needsWholeWrite = !storedDataMatchesBaseline(rest as unknown as StoredData, baseline);
  return { modules, needsWholeWrite };
}
