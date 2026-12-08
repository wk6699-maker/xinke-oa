import { describe, expect, it, vi } from 'vitest';
import type { TelemetryEvent } from '../../../src/services/telemetry/event';
import {
  LONG_TASK_THRESHOLD_MS,
  SLOW_REQUEST_THRESHOLD_MS,
  createPerfCollector,
  type PerfClock,
  type PerfObserverCtor,
  type PerfObserverEntry,
} from '../../../src/services/telemetry/perf';

/**
 * 票 07 性能采集的验收点：
 *   - 模块不直接访问 window / document / PerformanceObserver / Date.now / fetch，
 *     全部依赖注入 —— 这些用例能在没有 DOM 的 node 环境里跑，本身就是那条证据；
 *   - 长任务阈值 50 ms：49 ms 不记、51 ms 记（票面口径）；
 *   - supportedEntryTypes 不含该类型时静默跳过，不抛错（spec:25）；
 *   - 慢请求 3 秒门槛：2.9 s 不记、3.1 s 记（spec:26）；
 *   - 输入延迟与 paint / LCP 的聚合值始终可读（p50 / p90 / 最大值）。
 */

function fakeClock(start = 1_700_000_000_000) {
  let current = start;
  const timers: { id: number; at: number; run: () => void }[] = [];
  let nextId = 1;
  const clock: PerfClock & { advance: (ms: number) => void; pending: () => number } = {
    now: () => current,
    setTimer: (fn, ms) => {
      const id = nextId++;
      timers.push({ id, at: current + ms, run: fn });
      return id;
    },
    clearTimer: (id) => {
      const index = timers.findIndex((timer) => timer.id === id);
      if (index >= 0) timers.splice(index, 1);
    },
    advance: (ms) => {
      current += ms;
      for (const timer of [...timers].sort((a, b) => a.at - b.at)) {
        if (timer.at > current) continue;
        timers.splice(timers.indexOf(timer), 1);
        timer.run();
      }
    },
    pending: () => timers.length,
  };
  return clock;
}

type Observed = {
  callback: (list: { getEntries: () => PerfObserverEntry[] }) => void;
  options: Record<string, unknown>;
  disconnected: boolean;
};

/** 假 PerformanceObserver 构造器：记录每次 observe 的选项，供用例手动灌 entry。 */
function fakeObserverCtor(sink: Observed[]): PerfObserverCtor {
  const ctor = function (this: unknown, callback: Observed['callback']) {
    const record: Observed = { callback, options: {}, disconnected: false };
    sink.push(record);
    return {
      observe: (options: Record<string, unknown>) => {
        record.options = options;
      },
      disconnect: () => {
        record.disconnected = true;
      },
    };
  };
  return ctor as unknown as PerfObserverCtor;
}

function deliver(record: Observed | undefined, entries: PerfObserverEntry[]) {
  expect(record, '观察器未注册').toBeDefined();
  record!.callback({ getEntries: () => entries });
}

function fakeEmit() {
  const events: Partial<TelemetryEvent>[] = [];
  return { events, emit: (raw: Partial<TelemetryEvent>) => events.push(raw) };
}

describe('长任务采集', () => {
  it('49ms 不记、51ms 记（阈值 50ms，严格大于才记）', () => {
    const clock = fakeClock();
    const sink: Observed[] = [];
    const { events, emit } = fakeEmit();
    const perf = createPerfCollector({
      clock,
      emit,
      observerCtor: fakeObserverCtor(sink),
      supportedEntryTypes: ['longtask'],
    });

    expect(perf.observeLongTasks()).toBe(true);
    deliver(sink[0], [
      { entryType: 'longtask', duration: 49 },
      { entryType: 'longtask', duration: 51 },
    ]);

    expect(LONG_TASK_THRESHOLD_MS).toBe(50);
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe('longtask');
    expect(events[0].durationMs).toBe(51);
    perf.dispose();
  });

  it('条数与最长一条可读，且不因阈值过滤而丢计数依据', () => {
    const clock = fakeClock();
    const sink: Observed[] = [];
    const { emit } = fakeEmit();
    const perf = createPerfCollector({
      clock,
      emit,
      observerCtor: fakeObserverCtor(sink),
      supportedEntryTypes: ['longtask'],
    });

    perf.observeLongTasks();
    deliver(sink[0], [
      { entryType: 'longtask', duration: 51 },
      { entryType: 'longtask', duration: 210 },
      { entryType: 'longtask', duration: 49 },
    ]);

    expect(perf.longTaskStats()).toMatchObject({ count: 2, maxMs: 210 });
    perf.dispose();
  });

  it('supportedEntryTypes 不含 longtask 时静默跳过，不抛错', () => {
    const clock = fakeClock();
    const sink: Observed[] = [];
    const { events, emit } = fakeEmit();
    const perf = createPerfCollector({
      clock,
      emit,
      observerCtor: fakeObserverCtor(sink),
      supportedEntryTypes: ['paint'],
    });

    expect(perf.observeLongTasks()).toBe(false);
    expect(sink).toHaveLength(0);
    expect(events).toHaveLength(0);
    expect(perf.longTaskStats()).toMatchObject({ count: 0, maxMs: null });
    perf.dispose();
  });

  it('observerCtor 缺省时不触碰全局 PerformanceObserver，返回 false 而不是抛错', () => {
    const clock = fakeClock();
    const { emit } = fakeEmit();
    const perf = createPerfCollector({ clock, emit });
    expect(perf.observeLongTasks()).toBe(false);
    perf.dispose();
  });
});

describe('首屏与最大内容绘制', () => {
  it('first-paint 与 first-contentful-paint 被记录', () => {
    const clock = fakeClock();
    const sink: Observed[] = [];
    const { emit } = fakeEmit();
    const perf = createPerfCollector({
      clock,
      emit,
      observerCtor: fakeObserverCtor(sink),
      supportedEntryTypes: ['paint', 'largest-contentful-paint'],
    });

    expect(perf.observePaint()).toBe(true);
    const paintRecord = sink.find((record) => record.options.type === 'paint');
    deliver(paintRecord, [
      { entryType: 'paint', name: 'first-paint', startTime: 320 },
      { entryType: 'paint', name: 'first-contentful-paint', startTime: 480 },
    ]);

    expect(perf.paintStats()).toMatchObject({ firstPaintMs: 320, firstContentfulPaintMs: 480 });
    perf.dispose();
  });

  it('LCP 取观测到的最大值', () => {
    const clock = fakeClock();
    const sink: Observed[] = [];
    const { emit } = fakeEmit();
    const perf = createPerfCollector({
      clock,
      emit,
      observerCtor: fakeObserverCtor(sink),
      supportedEntryTypes: ['paint', 'largest-contentful-paint'],
    });

    perf.observePaint();
    const lcpRecord = sink.find((record) => record.options.type === 'largest-contentful-paint');
    deliver(lcpRecord, [
      { entryType: 'largest-contentful-paint', startTime: 900 },
      { entryType: 'largest-contentful-paint', startTime: 2400 },
    ]);

    expect(perf.lcpStats()).toMatchObject({ maxMs: 2400 });
    perf.dispose();
  });

  it('默认不发事件（kind 未定义），注入 kind 后才落事件', () => {
    const clock = fakeClock();
    const sink: Observed[] = [];
    const { events, emit } = fakeEmit();
    const perf = createPerfCollector({
      clock,
      emit,
      observerCtor: fakeObserverCtor(sink),
      supportedEntryTypes: ['paint'],
    });

    perf.observePaint();
    deliver(sink[0], [{ entryType: 'paint', name: 'first-contentful-paint', startTime: 480 }]);
    expect(events).toHaveLength(0);

    const sink2: Observed[] = [];
    const second = fakeEmit();
    const perf2 = createPerfCollector({
      clock,
      emit: second.emit,
      observerCtor: fakeObserverCtor(sink2),
      supportedEntryTypes: ['paint'],
      kinds: { paintKind: 'longtask' },
    });
    perf2.observePaint();
    deliver(sink2[0], [{ entryType: 'paint', name: 'first-contentful-paint', startTime: 480 }]);
    expect(second.events).toHaveLength(1);
    expect(second.events[0].durationMs).toBe(480);

    perf.dispose();
    perf2.dispose();
  });
});

describe('慢请求', () => {
  it('2.9s 不记、3.1s 记；恰好 3.0s 也不记（严格大于）', () => {
    const clock = fakeClock();
    const { events, emit } = fakeEmit();
    const perf = createPerfCollector({ clock, emit });

    expect(SLOW_REQUEST_THRESHOLD_MS).toBe(3000);
    expect(perf.reportSlowRequest({ route: '/api/state', durationMs: 2900 })).toBe(false);
    expect(perf.reportSlowRequest({ route: '/api/state', durationMs: 3000 })).toBe(false);
    expect(perf.reportSlowRequest({ route: '/api/state', durationMs: 3100 })).toBe(true);

    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe('slow-request');
    expect(events[0].durationMs).toBe(3100);
    expect(events[0].route).toBe('/api/state');
    perf.dispose();
  });

  it('阈值可注入，用于按环境调整', () => {
    const clock = fakeClock();
    const { events, emit } = fakeEmit();
    const perf = createPerfCollector({ clock, emit, slowRequestThresholdMs: 100 });

    expect(perf.reportSlowRequest({ route: '/api/x', durationMs: 150 })).toBe(true);
    expect(events[0].durationMs).toBe(150);
    perf.dispose();
  });
});

describe('输入延迟聚合', () => {
  it('p50 与 p90 按最近秩次计算', () => {
    const clock = fakeClock();
    const { emit } = fakeEmit();
    const perf = createPerfCollector({ clock, emit });

    for (let value = 1; value <= 10; value += 1) perf.recordInputDelay(value);

    expect(perf.inputDelayStats()).toMatchObject({ count: 10, p50: 5, p90: 9, max: 10 });
    perf.dispose();
  });

  it('默认不发事件，聚合仍可读；注入 kind 后每条带 durationMs 与 meta.status', () => {
    const clock = fakeClock();
    const first = fakeEmit();
    const perf = createPerfCollector({ clock, emit: first.emit });

    perf.recordInputDelay(12);
    expect(first.events).toHaveLength(0);
    expect(perf.inputDelayStats()).toMatchObject({ count: 1, p50: 12 });

    const second = fakeEmit();
    const perf2 = createPerfCollector({
      clock,
      emit: second.emit,
      kinds: { inputDelayKind: 'longtask' },
    });
    perf2.recordInputDelay(12);
    expect(second.events).toHaveLength(1);
    expect(second.events[0].durationMs).toBe(12);
    expect(second.events[0].meta).toEqual({ status: 'input-delay' });

    perf.dispose();
    perf2.dispose();
  });

  it('满足 p50 ≤16.7ms、p90 ≤25ms 时预算判定为真', () => {
    const clock = fakeClock();
    const { emit } = fakeEmit();
    const perf = createPerfCollector({ clock, emit });

    for (const value of [10, 12, 14, 16, 18, 20, 22, 24]) perf.recordInputDelay(value);
    expect(perf.inputDelayStats()?.withinBudget).toBe(true);

    for (let i = 0; i < 20; i += 1) perf.recordInputDelay(60);
    expect(perf.inputDelayStats()?.withinBudget).toBe(false);
    perf.dispose();
  });
});

describe('自身健壮性', () => {
  it('emit 抛错时采集不向外抛', () => {
    const clock = fakeClock();
    const perf = createPerfCollector({
      clock,
      emit: () => {
        throw new Error('boom');
      },
    });

    expect(() => perf.recordInputDelay(10)).not.toThrow();
    expect(() => perf.reportSlowRequest({ route: '/api/x', durationMs: 5000 })).not.toThrow();
    perf.dispose();
  });

  it('dispose 断开观察器并清掉定时器', () => {
    const clock = fakeClock();
    const sink: Observed[] = [];
    const { emit } = fakeEmit();
    const perf = createPerfCollector({
      clock,
      emit,
      observerCtor: fakeObserverCtor(sink),
      supportedEntryTypes: ['longtask'],
    });

    perf.observeLongTasks();
    perf.dispose();
    expect(sink[0].disconnected).toBe(true);
    expect(clock.pending()).toBe(0);
  });

  it('null / NaN 时长不污染聚合', () => {
    const clock = fakeClock();
    const { events, emit } = fakeEmit();
    const perf = createPerfCollector({ clock, emit });

    perf.recordInputDelay(Number.NaN);
    perf.recordInputDelay(-1);
    expect(perf.inputDelayStats()).toMatchObject({ count: 0, p50: null, p90: null });
    expect(events).toHaveLength(0);
    perf.dispose();
  });
});
