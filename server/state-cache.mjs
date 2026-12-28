/**
 * 按 version 缓存只读快照（票 03）。
 *
 * 背景：票 52 让轮询在版本未变时不拉全量，但版本一变（每次写入 version + 1，
 * 生产实测 10 分钟 1373 次 PUT），每个在线用户都要各自走一次整包解析：
 * `JSON.parse` + `syncInventoryCustomerRecords` + `normalizeRecordNumbers`。
 * 232 实测单次 17.7ms（JSON.parse 9.5ms + 归一化 6–9ms），7 个用户串行就是 98.6ms
 * 主线程；生产整包约 2MB，20 人并发折算约 880ms。
 *
 * 缓存键就是 version 本身：全仓 5 个写库点（server.mjs 的 writeState 两个分支、
 * cleanCustomerFiles 两个分支、以及空库时的 INSERT）每一次成功写入都同时把 version
 * 加一，同一个 version 对应的整包内容不可能变，所以「版本号相同」等价于「内容相同」，
 * 不需要额外的内容指纹。反过来说，绕过应用直接改库而不动 version 会打破这个前提——
 * 但那同时也会让票 52 的版本探针失效，本模块不额外为它兜底。
 *
 * 两个必须守住的约束：
 *
 * 1. **只给只读入口用**。带 FOR UPDATE 的写路径、命令入口、启动迁移、定时任务
 *    一律走不带缓存的 `readState`：它们要么要读到事务内的最新快照，要么会把候选
 *    载荷写进库，绝不能拿到缓存里那份「别人也在用」的引用。命中缓存拿到的是
 *    **共享引用**，不是副本。本模块的读取函数永远不接收连接、永远不带 FOR UPDATE，
 *    因此从结构上就不可能把缓存里的引用交给写路径。
 *
 * 2. **命中时不深拷贝**。232 实测 `structuredClone` 11.5ms、`JSON.parse(JSON.stringify())`
 *    16.8ms，都比一次 `JSON.parse`（9.5ms）还贵——命中还拷贝等于白缓存。
 *    所以命中直接返回同一个对象，前提是只读链对 payload 零副作用。
 *    这条前提是实测出来的：对真实库 payload 递归 `Object.freeze` 后逐个调用
 *    `permissionSet` / `publicPayload` / `permits` / `inventoryView` / `fundsLedgerView` /
 *    `borrowersView` / `payrollView` / `payrollPaymentView` / `dailyExpensePaymentView` /
 *    `receiptReviewView` / `costPaymentReviewView` / `redactInventory` 等只读视图，
 *    全部不抛错。写路径上的命令函数（`inventoryFundsCommand`、`payCustomerCostsWithFunds`、
 *    `receiveCustomerPaymentWithFunds`、`payrollCommand` 等）里有 `let base = payload` 这类
 *    原地修改分支，它们**不在**这条豁免里——凡是会走到命令的入口必须绕过缓存。
 *    新增只读视图时必须回到这条约束上重新核实。
 */

const DEFAULT_LIMIT = 2;

function isCacheableVersion(version) {
  return Number.isInteger(version) && version > 0;
}

/**
 * @param {number} [limit] 最多保留几个版本，默认 2（当前版本 + 上一个版本）。
 *   只留两个是为了让「刚写完立刻回读上一个版本」的并发请求也能命中，
 *   又不让内存里堆着历史版本的整包（生产每份约 2MB 文本，解析后更大）。
 */
export function createStateCache(limit = DEFAULT_LIMIT) {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error("state cache limit must be a positive integer");
  }
  /** @type {Map<number, { version: number, payload: unknown, updatedAt: string | null }>} */
  const entries = new Map();
  let hits = 0;
  let misses = 0;

  // 淘汰按版本号最小者，而不是按插入先后：并发下「探针读到旧版本、整包读回来已是新版本」
  // 会让插入顺序与版本顺序不一致，按版本号淘汰才符合「只留最近两个版本」。
  function evict() {
    while (entries.size > limit) {
      let oldest = null;
      for (const version of entries.keys()) {
        if (oldest === null || version < oldest) oldest = version;
      }
      entries.delete(oldest);
    }
  }

  return {
    /**
     * 取某个版本的快照。命中返回**共享引用**（调用方不得修改），未命中返回 undefined。
     * @param {number} version
     */
    get(version) {
      if (!isCacheableVersion(version)) return undefined;
      const cached = entries.get(version);
      if (cached === undefined) {
        misses += 1;
        return undefined;
      }
      hits += 1;
      return cached;
    },
    /**
     * 记下一个版本的快照。空载荷（库里还没有 app_state 行）不缓存：
     * version 0 不是有效版本键，缓存它只会让「表被清空后重写」读到脏值。
     * @param {number} version
     * @param {{ version: number, payload: unknown, updatedAt: string | null }} state
     */
    set(version, state) {
      if (!isCacheableVersion(version) || !state || !state.payload) return;
      entries.set(version, state);
      evict();
    },
    /** 观测用：当前缓存了几个版本、命中与未命中各多少次。 */
    stats() {
      return {
        size: entries.size,
        hits,
        misses,
        versions: [...entries.keys()].sort((a, b) => a - b),
      };
    },
    clear() {
      entries.clear();
    },
  };
}

/**
 * 只读入口专用的读取函数：先花一次只读两列的探针（232 实测 0.06–0.13ms）拿 version，
 * 命中直接返回缓存里的共享引用；未命中才整包解析一次并入缓存。
 *
 * 并发未命中时共用同一次整包解析：`inflight` 让同一时刻到达、探到同一个版本的一批请求
 * 只解析一次，而不是各自解析一份内容相同、对象不同的副本（那既多花主线程时间，也多占内存）。
 * 按探到的版本号分桶，而不是全局一个槽：探到不同版本的两个请求内容本来就不同，
 * 共用一次解析会让后者拿到比自己直接读更旧的快照。
 *
 * 写路径不经过这里：调用方需要「事务内最新快照」时直接调 `deps.readState`。
 *
 * @param {{
 *   readState: () => Promise<{ version: number, payload: unknown, updatedAt: string | null }>,
 *   readStateVersion: () => Promise<{ version: number, updatedAt: string | null }>,
 *   cache?: ReturnType<typeof createStateCache>,
 *   onMiss?: (version: number) => void,
 * }} deps
 */
export function createCachedStateReader(deps) {
  const cache = deps.cache || createStateCache();
  /** @type {Map<number, Promise<{ version: number, payload: unknown, updatedAt: string | null }>>} */
  const inflight = new Map();

  const read = async () => {
    const meta = await deps.readStateVersion();
    const cached = cache.get(meta.version);
    if (cached) return cached;
    deps.onMiss?.(meta.version);
    let pending = inflight.get(meta.version);
    if (!pending) {
      // 不传任何参数：readState 的第一个形参是事务连接，第二个是 FOR UPDATE 开关，
      // 这里必须一个都不给，否则缓存里的引用会被写路径拿去当「当前状态」。
      pending = Promise.resolve()
        .then(() => deps.readState())
        .finally(() => {
          // 无论成败都清空：下一个未命中的请求必须自己再发起一次，不能复用已 settle 的 promise。
          inflight.delete(meta.version);
        });
      inflight.set(meta.version, pending);
    }
    const state = await pending;
    if (state?.payload) cache.set(state.version, state);
    return state;
  };
  read.cache = cache;
  return read;
}

export { DEFAULT_LIMIT };