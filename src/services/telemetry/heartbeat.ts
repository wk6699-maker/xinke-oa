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

export const HEARTBEAT_STORAGE_KEYS = {
  lastBeat: 'telemetry.lastBeat',
  cleanExit: 'telemetry.cleanExit',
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
  } = deps;

  let crashTimer: unknown = null;
  let livenessTimer: unknown = null;
  let started = false;
  let disposed = false;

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
      const lastBeatAt = rawLastBeat === null ? null : Number(rawLastBeat);
      const validLastBeat =
        typeof lastBeatAt === 'number' && Number.isFinite(lastBeatAt) ? lastBeatAt : null;

      const recovered =
        validLastBeat !== null && !hadCleanExit && clock.now() - validLastBeat > staleMs;

      // 本次会话一旦开始，上次的「正常关闭」标记就失效了。
      safeRemove(HEARTBEAT_STORAGE_KEYS.cleanExit);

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
