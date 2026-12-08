import type { TelemetryEvent, TelemetryKind } from './event';

/**
 * 前端性能采集（票 07）。
 *
 * 设计约束：
 * - **不直接访问 window / PerformanceObserver / Date.now / fetch**：时钟、
 *   观察器构造器、支持的 entry 类型、事件出口全部注入。这样它能在没有 DOM
 *   的 node 环境里被单测覆盖（本仓没有 jsdom），接线由 install.ts 统一做。
 * - **自身异常一律静默吞掉**：采集是旁路，绝不能因为埋点把主流程拖挂。
 * - **kind 由接线方决定**：`input-delay` 与 `paint` / LCP 在当前
 *   `TelemetryKind` 枚举里没有对应值（spec:108 把枚举钉死为 7 个），
 *   服务端遇到枚举外的 kind 会整批 400（server/telemetry.mjs:282）。
 *   所以默认只做本地聚合、不发事件；接线方显式注入 `kinds` 后才落事件。
 *   这保证了「即使枚举没扩，本模块也不会毒化其他事件的批次」。
 */

/** 长任务阈值：严格大于才记（spec:25 定为 50 ms）。 */
export const LONG_TASK_THRESHOLD_MS = 50;
/** 慢请求阈值：严格大于才记（spec:26 定为 3 秒）。 */
export const SLOW_REQUEST_THRESHOLD_MS = 3000;
/** 输入延迟门槛，来自票 01 在 232 上的实测口径（spec:218）。 */
export const INPUT_DELAY_BUDGET = { p50Ms: 16.7, p90Ms: 25 } as const;

export type PerfClock = {
  now: () => number;
  setTimer: (handler: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
};

/** PerformanceObserver 观测到的 entry 的最小可用形状。 */
export type PerfObserverEntry = {
  entryType?: string;
  name?: string;
  duration?: number;
  startTime?: number;
};

export type PerfObserverLike = {
  observe: (options: Record<string, unknown>) => void;
  disconnect: () => void;
};

export type PerfObserverCtor = new (
  callback: (list: { getEntries: () => PerfObserverEntry[] }) => void,
) => PerfObserverLike;

/** 事件出口。与 collector.capture 同签名，接线时直接传 `collector.capture`。 */
export type PerfEmit = (raw: Partial<TelemetryEvent>) => void;

/**
 * 指标到 kind 的映射。
 *
 * `longtask` 与 `slow-request` 在 `TelemetryKind` 枚举内（spec:9/spec:108），
 * 所以默认就用这两个字面量，不需要接线方额外配置。
 *
 * `inputDelayKind` 与 `paintKind` 默认 `null` = **只聚合、不发事件**：
 * 输入延迟与首屏/LCP 在枚举内没有对应值（spec 的采集清单第 24–30 条
 * 也没有输入延迟这一项），而服务端遇到枚举外的 kind 会整批 400
 * （server/telemetry.mjs:282）。这两个 seam 留给将来扩枚举的新票用，
 * 本模块无需再改。
 */
export type PerfKinds = {
  longTaskKind?: TelemetryKind;
  slowRequestKind?: TelemetryKind;
  /** 默认 null = 不发事件。 */
  inputDelayKind?: TelemetryKind | null;
  /** 默认 null = 不发事件。 */
  paintKind?: TelemetryKind | null;
};

export type InputDelayStats = {
  count: number;
  p50: number | null;
  p90: number | null;
  max: number | null;
  /** 是否满足票 01 的口径：p50 ≤ 16.7 ms 且 p90 ≤ 25 ms。 */
  withinBudget: boolean;
};

export type LongTaskStats = { count: number; maxMs: number | null };

export type PaintStats = {
  firstPaintMs: number | null;
  firstContentfulPaintMs: number | null;
};

export type LcpStats = { maxMs: number | null };

export type PerfCollector = {
  observeLongTasks: () => boolean;
  observePaint: () => boolean;
  reportSlowRequest: (input: { route?: string; durationMs: number }) => boolean;
  recordInputDelay: (durationMs: number) => void;
  inputDelayStats: () => InputDelayStats;
  longTaskStats: () => LongTaskStats;
  paintStats: () => PaintStats;
  lcpStats: () => LcpStats;
  dispose: () => void;
};

export type PerfCollectorDeps = {
  clock: PerfClock;
  emit: PerfEmit;
  /** 缺省时 observe* 返回 false（node 环境无 PerformanceObserver）。 */
  observerCtor?: PerfObserverCtor;
  /** 等价于 PerformanceObserver.supportedEntryTypes；缺省视为「不支持任何类型」。 */
  supportedEntryTypes?: readonly string[];
  kinds?: PerfKinds;
  longTaskThresholdMs?: number;
  slowRequestThresholdMs?: number;
  /** 输入延迟保留的样本数，超出后丢弃最旧的。 */
  inputDelayWindow?: number;
};

/**
 * 最近秩次分位数（nearest-rank）。样本为空返回 null —— 与「值为 0」区分开，
 * 0 是一个合法的时长，缺数据不是。
 */
function percentile(sorted: readonly number[], ratio: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.ceil(ratio * sorted.length);
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  return sorted[index];
}

function isUsableDuration(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function createPerfCollector(deps: PerfCollectorDeps): PerfCollector {
  const {
    clock,
    emit,
    observerCtor,
    supportedEntryTypes = [],
    kinds = {},
    longTaskThresholdMs = LONG_TASK_THRESHOLD_MS,
    slowRequestThresholdMs = SLOW_REQUEST_THRESHOLD_MS,
    inputDelayWindow = 200,
  } = deps;

  const observers: PerfObserverLike[] = [];
  let disposed = false;

  const inputDelays: number[] = [];
  let longTaskCount = 0;
  let longTaskMax: number | null = null;
  let firstPaintMs: number | null = null;
  let firstContentfulPaintMs: number | null = null;
  let lcpMax: number | null = null;

  function safeEmit(raw: Partial<TelemetryEvent>) {
    try {
      emit(raw);
    } catch {
      // 静默：埋点不能影响页面。
    }
  }

  function supports(type: string): boolean {
    return supportedEntryTypes.includes(type);
  }

  /**
   * 注册一个观察器。entry 类型不受支持、或没有构造器时返回 false，
   * 调用方据此跳过 —— 这就是 spec:25 的「静默跳过」。
   */
  function observe(
    type: string,
    handle: (entries: PerfObserverEntry[]) => void,
  ): boolean {
    if (disposed) return false;
    if (!observerCtor) return false;
    if (!supports(type)) return false;
    try {
      const observer = new observerCtor((list) => {
        try {
          handle(list.getEntries());
        } catch {
          // 静默。
        }
      });
      observer.observe({ type, buffered: true });
      observers.push(observer);
      return true;
    } catch {
      return false;
    }
  }

  return {
    observeLongTasks() {
      const kind = kinds.longTaskKind ?? 'longtask';
      return observe('longtask', (entries) => {
        for (const entry of entries) {
          const duration = entry.duration;
          // 阈值是「严格大于」：49 不记、50 不记、51 记。
          if (!isUsableDuration(duration) || duration <= longTaskThresholdMs) continue;
          longTaskCount += 1;
          if (longTaskMax === null || duration > longTaskMax) longTaskMax = duration;
          if (!kind) continue;
          safeEmit({
            kind,
            at: new Date(clock.now()).toISOString(),
            message: `longtask ${Math.round(duration)}ms`,
            durationMs: duration,
          });
        }
      });
    },

    observePaint() {
      const paintKind = kinds.paintKind ?? null;
      const paintRegistered = observe('paint', (entries) => {
        for (const entry of entries) {
          const start = entry.startTime;
          if (!isUsableDuration(start)) continue;
          if (entry.name === 'first-paint') firstPaintMs = start;
          else if (entry.name === 'first-contentful-paint') firstContentfulPaintMs = start;
          else continue;
          if (!paintKind) continue;
          safeEmit({
            kind: paintKind,
            at: new Date(clock.now()).toISOString(),
            message: `${entry.name} ${Math.round(start)}ms`,
            durationMs: start,
          });
        }
      });
      // LCP 是独立 entry 类型，单独注册；两类都注册失败才算不支持。
      const lcpRegistered = observe('largest-contentful-paint', (entries) => {
        for (const entry of entries) {
          const start = entry.startTime;
          if (!isUsableDuration(start)) continue;
          if (lcpMax === null || start > lcpMax) lcpMax = start;
        }
      });
      return paintRegistered || lcpRegistered;
    },

    reportSlowRequest({ route, durationMs }) {
      if (!isUsableDuration(durationMs)) return false;
      if (durationMs <= slowRequestThresholdMs) return false;
      const kind = kinds.slowRequestKind ?? 'slow-request';
      if (!kind) return false;
      safeEmit({
        kind,
        at: new Date(clock.now()).toISOString(),
        message: `slow request ${Math.round(durationMs)}ms`,
        route,
        durationMs,
      });
      return true;
    },

    recordInputDelay(durationMs) {
      if (!isUsableDuration(durationMs)) return;
      inputDelays.push(durationMs);
      if (inputDelays.length > inputDelayWindow) inputDelays.shift();
      const kind = kinds.inputDelayKind ?? null;
      if (!kind) return;
      safeEmit({
        kind,
        at: new Date(clock.now()).toISOString(),
        message: `input delay ${Math.round(durationMs)}ms`,
        durationMs,
        // 票面要求用 meta.status 标出这是输入延迟而非长任务。
        meta: { status: 'input-delay' },
      });
    },

    inputDelayStats() {
      const sorted = [...inputDelays].sort((a, b) => a - b);
      const p50 = percentile(sorted, 0.5);
      const p90 = percentile(sorted, 0.9);
      const max = sorted.length ? sorted[sorted.length - 1] : null;
      return {
        count: sorted.length,
        p50,
        p90,
        max,
        withinBudget:
          p50 !== null &&
          p90 !== null &&
          p50 <= INPUT_DELAY_BUDGET.p50Ms &&
          p90 <= INPUT_DELAY_BUDGET.p90Ms,
      };
    },

    longTaskStats() {
      return { count: longTaskCount, maxMs: longTaskMax };
    },

    paintStats() {
      return { firstPaintMs, firstContentfulPaintMs };
    },

    lcpStats() {
      return { maxMs: lcpMax };
    },

    dispose() {
      disposed = true;
      for (const observer of observers) {
        try {
          observer.disconnect();
        } catch {
          // 静默。
        }
      }
      observers.length = 0;
    },
  };
}
