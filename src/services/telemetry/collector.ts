/**
 * 采集器：内存队列 + 定时 flush + 页面隐藏立即 flush + 容量上限 + 同指纹去重。
 *
 * 设计约束（票 05 验收第 4 条）：本模块**不直接访问** window / document /
 * Date.now / fetch / performance / localStorage。所有环境能力由调用方注入：
 *
 *   - clock：现在几点、怎么设定时器；
 *   - transport：怎么把一批事件送出去；
 *   - route：当前页面的 pathname（由装配层从 window.location 取）。
 *
 * 这样做的直接好处是单测能在纯 node 环境里跑完整套逻辑 —— 本仓没有
 * jsdom/happy-dom/@testing-library，也不打算为这条路径引入。
 *
 * 自身异常一律静默吞掉（spec §23）：上报失败再上报「上报失败」会递归。
 */
import type { TelemetryEvent } from './event';

export type TelemetryClock = {
  now: () => number;
  setTimer: (handler: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
};

export type TelemetryTransport = {
  /** 把一批事件送出去。返回 false / 抛错都表示这次没送成，采集层不重试。 */
  send: (events: TelemetryEvent[]) => Promise<boolean> | boolean;
};

export type TelemetryCollectorOptions = {
  clock: TelemetryClock;
  transport: TelemetryTransport;
  /** 当前页面 pathname。给函数是为了让 SPA 路由切换后新事件带新路由。 */
  route?: () => string;
  /** 定时 flush 间隔，默认 5 秒（spec §30）。 */
  flushIntervalMs?: number;
  /** 单页面生命周期条数上限，默认 500（spec §21）。 */
  maxEvents?: number;
  /** 去重窗口，默认 5 分钟（spec §22）。 */
  dedupeWindowMs?: number;
};

export type TelemetryCollector = {
  /** 入队一条事件。超过上限后丢弃并计数，不抛错。 */
  capture: (event: TelemetryEvent) => void;
  /** 定时器触发的 flush：没有待发事件时什么也不做。 */
  flush: () => Promise<void>;
  /** 页面隐藏时调用：立即 flush，不等到下一个定时点。 */
  flushNow: () => Promise<void>;
  /** 当前队列长度（测试与诊断面板用）。 */
  size: () => number;
  /** 因容量上限被丢弃的条数。 */
  dropped: () => number;
  /** 因去重被抑制的条数。 */
  suppressed: () => number;
  /** 停止定时器（卸载/测试收尾用）。 */
  stop: () => void;
};

const DEFAULT_FLUSH_INTERVAL_MS = 5_000;
const DEFAULT_MAX_EVENTS = 500;
const DEFAULT_DEDUPE_WINDOW_MS = 5 * 60 * 1000;

export function createTelemetryCollector({
  clock,
  transport,
  route,
  flushIntervalMs = DEFAULT_FLUSH_INTERVAL_MS,
  maxEvents = DEFAULT_MAX_EVENTS,
  dedupeWindowMs = DEFAULT_DEDUPE_WINDOW_MS,
}: TelemetryCollectorOptions): TelemetryCollector {
  let queue: TelemetryEvent[] = [];
  let accepted = 0;
  let dropped = 0;
  let suppressed = 0;
  let timer: unknown = null;
  let flushing = false;
  let stopped = false;

  /** 指纹 → 该指纹上次被接受的时间戳。只保留窗口内的条目，避免无限增长。 */
  const seen = new Map<string, number>();

  function fingerprint(event: TelemetryEvent): string {
    const message = typeof event.message === 'string' ? event.message : '';
    const firstStackLine = typeof event.stack === 'string' ? (event.stack.split('\n')[0] ?? '') : '';
    return `${message}\u0000${firstStackLine}`;
  }

  function isDuplicate(event: TelemetryEvent): boolean {
    const now = clock.now();
    const key = fingerprint(event);
    const last = seen.get(key);
    if (last !== undefined && now - last < dedupeWindowMs) return true;
    // 顺手清掉过窗条目：窗口 5 分钟，错误风暴时这个 Map 最多也就几百条。
    for (const [entry, at] of seen) {
      if (now - at >= dedupeWindowMs) seen.delete(entry);
    }
    seen.set(key, now);
    return false;
  }

  function schedule() {
    if (timer !== null || stopped) return;
    timer = clock.setTimer(() => {
      timer = null;
      void flush();
    }, flushIntervalMs);
  }

  function takeBatch(): TelemetryEvent[] {
    if (queue.length === 0) return [];
    const batch = queue;
    queue = [];
    return batch;
  }

  async function deliver(batch: TelemetryEvent[]) {
    if (batch.length === 0) return;
    // flushing 只挡住「同一次定时器里重入」，不挡页面隐藏时的 flushNow：
    // 后者是用户离开前的最后一次机会，宁可多一条请求也不能丢事件。
    flushing = true;
    try {
      await transport.send(batch);
    } catch {
      // 静默：遥测失败不重试、不上报、不影响页面。
    } finally {
      flushing = false;
    }
  }

  async function flush() {
    if (flushing) return;
    await deliver(takeBatch());
  }

  return {
    capture(event) {
      try {
        if (stopped) return;
        if (accepted >= maxEvents) {
          dropped += 1;
          return;
        }
        if (isDuplicate(event)) {
          suppressed += 1;
          return;
        }
        const withRoute: TelemetryEvent = route ? { ...event, route: route() } : event;
        queue.push(withRoute);
        accepted += 1;
        schedule();
      } catch {
        // 静默：采集层不能因为自己出错而影响页面。
      }
    },

    flush,

    async flushNow() {
      // 不检查 flushing：页面隐藏是最后一次机会，与定时 flush 撞车时也要发。
      await deliver(takeBatch());
    },

    size: () => queue.length,
    dropped: () => dropped,
    suppressed: () => suppressed,

    stop() {
      stopped = true;
      if (timer !== null) {
        clock.clearTimer(timer);
        timer = null;
      }
    },
  };
}
