import type { TelemetryEvent } from './event';

/**
 * 两条心跳（票 07）。它们用途不同，绝不能混成一条：
 *
 * 1. **崩溃检测心跳**（spec:27）：每 10 秒把时间戳写进 localStorage，
 *    **不发网络请求**。下次启动时读上次的值，若距今超过阈值且没有正常
 *    关闭标记，就上报一条 `crash-recovered` —— 这是「上次是不是被硬关掉
 *    的」的唯一证据来源。正常关闭时由接线方调 `markCleanExit()`。
 *
 * 2. **存活信号心跳**（票面新增，spec 未规定间隔）：每 30 秒发一条
 *    `kind:'heartbeat'`，带内存与前端侧事件循环延迟。它要能在人不在、
 *    页面不动时也周期出现，用来区分「客户端还活着但没出事」与
 *    「客户端卡死了所以什么都没报」。
 *
 * 设计约束与 perf.ts 相同：不直接访问 localStorage / Date.now / window，
 * 全部注入；自身异常静默吞掉。
 */

/** 崩溃检测心跳间隔（spec:27 定死 10 秒）。 */
export const CRASH_HEARTBEAT_INTERVAL_MS = 10_000;
/** 存活信号心跳间隔（票面定死 30 秒）。 */
export const LIVENESS_HEARTBEAT_INTERVAL_MS = 30_000;
/** 兼容别名：老口径里只有一个「心跳间隔」，指向存活信号那条。 */
export const HEARTBEAT_INTERVAL_MS = LIVENESS_HEARTBEAT_INTERVAL_MS;
/**
 * 判定「上次是被硬关掉的」阈值。取崩溃心跳间隔的 3 倍：单次掉帧或标签页
 * 短暂冻结不该被误判成崩溃，但也不能宽到把「午休后回来」当成崩溃。
 */
export const CRASH_HEARTBEAT_STALE_MS = CRASH_HEARTBEAT_INTERVAL_MS * 3;
/**
 * 「刚切走又回来」的宽限窗口。
 *
 * `visibilityState === 'hidden'` **不等于**关闭：切标签页、最小化、锁屏都会
 * 触发它。早先的接线把 hidden 一律当成正常关闭去落标记，结果 hidden 之后
 * 真崩溃也判 `recovered = false` —— 崩溃恢复检测静默退化。
 *
 * 现在 hidden 只落一个 softHidden 时间戳（并停掉崩溃心跳，见 `markHidden()`）。
 * 下次 `start()` 时：softHidden 距今还在这个窗口内，说明上次只是「切走了又
 * 切回来」，页面从头到尾活着，不该报崩溃；超出窗口则按 lastBeat 是否超阈值
 * 正常判定 —— 那时页面在 hidden 状态下消失，是关闭还是崩溃无从区分，宁可
 * 报出来。
 */
export const HIDDEN_RETURN_GRACE_MS = 30_000;

export const HEARTBEAT_STORAGE_KEYS = {
  lastBeat: 'telemetry.lastBeat',
  cleanExit: 'telemetry.cleanExit',
  softHidden: 'telemetry.softHidden',
} as const;

export type HeartbeatClock = {
  now: () => number;
  setTimer: (handler: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
};

/** localStorage 的最小可用子集（只用到这三个方法）。 */
export type HeartbeatStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
};

export type HeartbeatEmit = (raw: Partial<TelemetryEvent>) => void;

export type HeartbeatStartResult = {
  /** 上次是否被判定为「硬关掉」。 */
  recovered: boolean;
  /** 上次心跳时间戳（毫秒）；首次访问或值不可解析时为 null。 */
  lastBeatAt: number | null;
};

export type Heartbeat = {
  start: () => HeartbeatStartResult;
  markCleanExit: () => void;
  /**
   * 页面进入 hidden（切标签页 / 最小化 / 锁屏）。
   *
   * **不是关闭**：只落 softHidden 时间戳并停掉崩溃心跳，绝不写 cleanExit。
   * 下次 `start()` 依据 softHidden 距今是否还在 `HIDDEN_RETURN_GRACE_MS` 内
   * 区分「切走了又切回来」与「在 hidden 状态下消失了」。
   */
  markHidden: () => void;
  dispose: () => void;
};

export type HeartbeatDeps = {
  clock: HeartbeatClock;
  storage: HeartbeatStorage;
  emit: HeartbeatEmit;
  /** 读内存占用（MB）。不可用返回 null —— 不是 0。 */
  readMemory?: () => number | null;
  /** 读前端侧事件循环延迟（ms）。不可用返回 null —— 不是 0。 */
  readLoopDelay?: () => number | null;
  crashIntervalMs?: number;
  livenessIntervalMs?: number;
  staleMs?: number;
  /** 「切走又切回来」的宽限窗口，见 `HIDDEN_RETURN_GRACE_MS`。 */
  hiddenReturnGraceMs?: number;
};

/** 把 `performance.memory.usedJSHeapSize` 折算成 MB；结构不符或不可用返回 null。 */
export function readMemoryFrom(perf: unknown): number | null {
  const memory = (perf as { memory?: { usedJSHeapSize?: unknown } } | undefined)?.memory;
  const used = memory?.usedJSHeapSize;
  if (typeof used !== 'number' || !Number.isFinite(used) || used < 0) return null;
  return Math.round((used / (1024 * 1024)) * 10) / 10;
}

/**
 * 心跳里的两个数值都放进 message，**不用 durationMs**：
 * spec:9 明确写 `durationMs`（仅 longtask / slow-request），心跳用它不合规；
 * 而 meta 白名单只有 component/boundary/attempt/status 四键、值类型是
 * string/number/boolean，装不下 null —— 但「缺数据必须是 null 而不是 0」
 * 是票面的硬要求。
 *
 * 所以定死这个机器可解析格式（键名与顺序固定，jq 可过滤，零契约改动）：
 *   `alive mem=512.3MB loop=12.3ms`
 *   `alive mem=null loop=12.3ms`
 */
function formatMb(value: number | null): string {
  return value === null ? 'null' : `${value.toFixed(1)}MB`;
}

function formatMs(value: number | null): string {
  return value === null ? 'null' : `${value.toFixed(1)}ms`;
}

export function describeHeartbeat(memoryMb: number | null, loopDelayMs: number | null): string {
  return `alive mem=${formatMb(memoryMb)} loop=${formatMs(loopDelayMs)}`;
}

export function createHeartbeat(deps: HeartbeatDeps): Heartbeat {
  const {
    clock,
    storage,
    emit,
    readMemory = () => null,
    readLoopDelay = () => null,
    crashIntervalMs = CRASH_HEARTBEAT_INTERVAL_MS,
    livenessIntervalMs = LIVENESS_HEARTBEAT_INTERVAL_MS,
    staleMs = CRASH_HEARTBEAT_STALE_MS,
    hiddenReturnGraceMs = HIDDEN_RETURN_GRACE_MS,
  } = deps;

  let crashTimer: unknown = null;
  let livenessTimer: unknown = null;
  let started = false;
  let disposed = false;
  /**
   * 本实例是否经历过一次 hidden。
   *
   * 这是「同一个页面里切走了又切回来」与「新开一页」的分水岭：前者页面从头到尾
   * 活着，`lastBeat` 之所以显得陈旧只是因为 hidden 期间心跳被主动停了（浏览器会
   * throttle 定时器，不写反而更诚实）。这种情况下无论切走多久都不该报崩溃 ——
   * localStorage 里的 softHidden 会被别的东西覆盖，内存里的这个标志不会。
   */
  let hiddenSinceStart = false;

  function safeRead(key: string): string | null {
    try {
      return storage.getItem(key);
    } catch {
      return null;
    }
  }

  function safeWrite(key: string, value: string) {
    try {
      storage.setItem(key, value);
    } catch {
      // 隐私模式配额满、被策略禁用 —— 心跳是旁路，不能因此影响页面。
    }
  }

  function safeRemove(key: string) {
    try {
      storage.removeItem(key);
    } catch {
      // 同上。
    }
  }

  function safeEmit(raw: Partial<TelemetryEvent>) {
    try {
      emit(raw);
    } catch {
      // 同上。
    }
  }

  function writeCrashBeat() {
    safeWrite(HEARTBEAT_STORAGE_KEYS.lastBeat, String(clock.now()));
  }

  function sendLivenessBeat() {
    const memoryMb = readMemory();
    const loopDelayMs = readLoopDelay();
    // 两个数值都在 message 里；durationMs 按 spec:9 只属 longtask/slow-request，
    // 心跳不写它。
    safeEmit({
      kind: 'heartbeat',
      at: new Date(clock.now()).toISOString(),
      message: describeHeartbeat(memoryMb, loopDelayMs),
    });
  }

  function scheduleCrashBeat() {
    crashTimer = clock.setTimer(() => {
      if (disposed) return;
      writeCrashBeat();
      scheduleCrashBeat();
    }, crashIntervalMs);
  }

  function scheduleLivenessBeat() {
    livenessTimer = clock.setTimer(() => {
      if (disposed) return;
      sendLivenessBeat();
      scheduleLivenessBeat();
    }, livenessIntervalMs);
  }

  return {
    start() {
      if (disposed) return { recovered: false, lastBeatAt: null };

      // 读上次值必须在覆盖它之前，否则永远判定不出崩溃。
      const rawLastBeat = safeRead(HEARTBEAT_STORAGE_KEYS.lastBeat);
      const hadCleanExit = safeRead(HEARTBEAT_STORAGE_KEYS.cleanExit) !== null;
      const rawSoftHidden = safeRead(HEARTBEAT_STORAGE_KEYS.softHidden);
      const lastBeatAt = rawLastBeat === null ? null : Number(rawLastBeat);
      const validLastBeat =
        typeof lastBeatAt === 'number' && Number.isFinite(lastBeatAt) ? lastBeatAt : null;

      // 上次停在 hidden 状态、且距现在还在宽限窗口内 → 页面只是被切走了又切回来，
      // 从头到尾活着。hidden 期间崩溃心跳本来就不写（见 markHidden），
      // 不排除这种情形会把每次切标签页都误报成崩溃。
      const softHiddenAt = rawSoftHidden === null ? null : Number(rawSoftHidden);
      const hiddenJustNow =
        typeof softHiddenAt === 'number' &&
        Number.isFinite(softHiddenAt) &&
        clock.now() - softHiddenAt < hiddenReturnGraceMs;

      // 同一个页面里经历过 hidden：页面从头到尾活着，lastBeat 陈旧只是因为
      // hidden 期间心跳被主动停了。切走多久都不算崩溃（`hiddenSinceStart`）。
      const recovered =
        validLastBeat !== null &&
        !hadCleanExit &&
        !hiddenSinceStart &&
        !hiddenJustNow &&
        clock.now() - validLastBeat > staleMs;

      // 本次会话一旦开始，上次的「正常关闭」与「刚被隐藏」标记就都失效了。
      safeRemove(HEARTBEAT_STORAGE_KEYS.cleanExit);
      safeRemove(HEARTBEAT_STORAGE_KEYS.softHidden);

      if (recovered && validLastBeat !== null) {
        const gap = clock.now() - validLastBeat;
        safeEmit({
          kind: 'crash-recovered',
          at: new Date(clock.now()).toISOString(),
          message: `recovered after ${Math.round(gap / 1000)}s without heartbeat`,
        });
      }

      writeCrashBeat();

      // 重复 start 不叠加定时器。
      if (!started) {
        started = true;
        scheduleCrashBeat();
        scheduleLivenessBeat();
      }

      return { recovered, lastBeatAt: validLastBeat };
    },

    markCleanExit() {
      safeWrite(HEARTBEAT_STORAGE_KEYS.cleanExit, '1');
    },

    markHidden() {
      // 只记「此刻被隐藏」，不写 cleanExit：hidden 不是关闭。
      hiddenSinceStart = true;
      safeWrite(HEARTBEAT_STORAGE_KEYS.softHidden, String(clock.now()));
      // 隐藏期间浏览器会 throttle 定时器，崩溃心跳再写下去只会把「被节流」
      // 记成「还活着」。停掉它，让 lastBeat 停在被隐藏的那一刻 ——
      // 页面若真的在 hidden 状态下消失，下一次 start() 才判得出来。
      if (crashTimer !== null) {
        clock.clearTimer(crashTimer);
        crashTimer = null;
      }
      if (livenessTimer !== null) {
        clock.clearTimer(livenessTimer);
        livenessTimer = null;
      }
      started = false;
    },

    dispose() {
      disposed = true;
      if (crashTimer !== null) {
        clock.clearTimer(crashTimer);
        crashTimer = null;
      }
      if (livenessTimer !== null) {
        clock.clearTimer(livenessTimer);
        livenessTimer = null;
      }
      started = false;
    },
  };
}
