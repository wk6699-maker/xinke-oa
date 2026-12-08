import { describe, expect, it } from 'vitest';
import type { TelemetryEvent } from '../../../src/services/telemetry/event';
import {
  CRASH_HEARTBEAT_INTERVAL_MS,
  CRASH_HEARTBEAT_STALE_MS,
  HEARTBEAT_INTERVAL_MS,
  LIVENESS_HEARTBEAT_INTERVAL_MS,
  createHeartbeat,
  type HeartbeatClock,
  type HeartbeatStorage,
} from '../../../src/services/telemetry/heartbeat';

/**
 * 票 07 两条心跳的验收点：
 *   - 崩溃检测心跳（spec:27）：每 10 秒写 localStorage，启动时读上次值，
 *     超阈值且无正常关闭标记则上报 crash-recovered，只写本地不发网络请求；
 *   - 存活信号心跳（票面新增）：每 30 秒发一条 kind:'heartbeat'，
 *     带内存与事件循环延迟，缺数据时为 null 而不是 0；
 *   - 页面静止时也要周期出现（所以定时器不能依赖用户操作）。
 */

function fakeClock(start = 1_700_000_000_000) {
  let current = start;
  const timers: { id: number; at: number; run: () => void }[] = [];
  let nextId = 1;
  const clock: HeartbeatClock & { advance: (ms: number) => void; pending: () => number } = {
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

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  const storage: HeartbeatStorage & { map: Map<string, string>; writes: number } = {
    map,
    writes: 0,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      storage.writes += 1;
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
  return storage;
}

function fakeEmit() {
  const events: Partial<TelemetryEvent>[] = [];
  return { events, emit: (raw: Partial<TelemetryEvent>) => events.push(raw) };
}

describe('崩溃检测心跳（spec:27）', () => {
  it('每 10 秒写一次时间戳到 localStorage', () => {
    const clock = fakeClock();
    const storage = fakeStorage();
    const { emit } = fakeEmit();
    const beat = createHeartbeat({ clock, storage, emit });

    expect(CRASH_HEARTBEAT_INTERVAL_MS).toBe(10_000);
    beat.start();

    const first = storage.map.get('telemetry.lastBeat');
    expect(first).toBe(String(clock.now()));

    clock.advance(10_000);
    expect(storage.map.get('telemetry.lastBeat')).toBe(String(clock.now()));
    expect(storage.writes).toBe(2);
    beat.dispose();
  });

  it('启动时读上次值：超阈值且无正常关闭标记 → 上报 crash-recovered', () => {
    const clock = fakeClock();
    const lastBeat = clock.now() - (CRASH_HEARTBEAT_STALE_MS + 1);
    const storage = fakeStorage({ 'telemetry.lastBeat': String(lastBeat) });
    const { events, emit } = fakeEmit();
    const beat = createHeartbeat({ clock, storage, emit });

    const result = beat.start();
    expect(result).toMatchObject({ recovered: true, lastBeatAt: lastBeat });
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe('crash-recovered');
    beat.dispose();
  });

  it('超阈值但有正常关闭标记 → 不上报 crash-recovered', () => {
    const clock = fakeClock();
    const lastBeat = clock.now() - (CRASH_HEARTBEAT_STALE_MS + 1);
    const storage = fakeStorage({
      'telemetry.lastBeat': String(lastBeat),
      'telemetry.cleanExit': '1',
    });
    const { events, emit } = fakeEmit();
    const beat = createHeartbeat({ clock, storage, emit });

    const result = beat.start();
    expect(result).toMatchObject({ recovered: false });
    expect(events).toHaveLength(0);
    beat.dispose();
  });

  it('未超阈值 → 不上报', () => {
    const clock = fakeClock();
    const lastBeat = clock.now() - 5_000;
    const storage = fakeStorage({ 'telemetry.lastBeat': String(lastBeat) });
    const { events, emit } = fakeEmit();
    const beat = createHeartbeat({ clock, storage, emit });

    expect(beat.start()).toMatchObject({ recovered: false, lastBeatAt: lastBeat });
    expect(events).toHaveLength(0);
    beat.dispose();
  });

  it('首次访问（没有上次值）→ 不上报', () => {
    const clock = fakeClock();
    const storage = fakeStorage();
    const { events, emit } = fakeEmit();
    const beat = createHeartbeat({ clock, storage, emit });

    expect(beat.start()).toMatchObject({ recovered: false, lastBeatAt: null });
    expect(events).toHaveLength(0);
    beat.dispose();
  });

  it('markCleanExit 写入标记，下次启动不再报', () => {
    const clock = fakeClock();
    const storage = fakeStorage({ 'telemetry.lastBeat': String(clock.now() - 60_000) });
    const { events, emit } = fakeEmit();

    const first = createHeartbeat({ clock, storage, emit });
    first.markCleanExit();
    expect(storage.map.get('telemetry.cleanExit')).toBe('1');
    first.dispose();

    const second = createHeartbeat({ clock, storage, emit });
    expect(second.start()).toMatchObject({ recovered: false });
    expect(events).toHaveLength(0);
    second.dispose();
  });

  it('start 之后清掉上次的 cleanExit 标记，避免影响下一次判定', () => {
    const clock = fakeClock();
    const storage = fakeStorage({
      'telemetry.lastBeat': String(clock.now() - 60_000),
      'telemetry.cleanExit': '1',
    });
    const { emit } = fakeEmit();
    const beat = createHeartbeat({ clock, storage, emit });

    beat.start();
    expect(storage.map.has('telemetry.cleanExit')).toBe(false);
    beat.dispose();
  });

  it('崩溃检测心跳不发网络请求（不调用 emit）', () => {
    const clock = fakeClock();
    const storage = fakeStorage();
    const { events, emit } = fakeEmit();
    const beat = createHeartbeat({ clock, storage, emit });

    beat.start();
    // 只推进到存活心跳（30s）之前，单独观察崩溃心跳这条路径：
    // 它写了 5 次时间戳，但一次 emit 都不该有。
    clock.advance(29_000);
    expect(storage.map.get('telemetry.lastBeat')).toBe(String(clock.now()));
    expect(events).toHaveLength(0);
    beat.dispose();
  });
});

describe('存活信号心跳', () => {
  it('每 30 秒发一条 kind:heartbeat，页面静止也持续', () => {
    const clock = fakeClock();
    const storage = fakeStorage();
    const { events, emit } = fakeEmit();
    const beat = createHeartbeat({ clock, storage, emit });

    expect(LIVENESS_HEARTBEAT_INTERVAL_MS).toBe(30_000);
    expect(HEARTBEAT_INTERVAL_MS).toBe(LIVENESS_HEARTBEAT_INTERVAL_MS);
    beat.start();

    clock.advance(30_000);
    clock.advance(30_000);
    clock.advance(30_000);

    expect(events).toHaveLength(3);
    for (const event of events) expect(event.kind).toBe('heartbeat');
    beat.dispose();
  });

  it('缺数据时字段为 null 而不是 0', () => {
    const clock = fakeClock();
    const storage = fakeStorage();
    const { events, emit } = fakeEmit();
    const beat = createHeartbeat({ clock, storage, emit, readMemory: () => null });

    beat.start();
    clock.advance(30_000);

    expect(events[0].message).toContain('mem=null');
    expect(events[0].message).not.toContain('mem=0');
    beat.dispose();
  });

  it('message 格式固定：alive mem=<MB>MB loop=<ms>ms', () => {
    const clock = fakeClock();
    const storage = fakeStorage();
    const { events, emit } = fakeEmit();
    const beat = createHeartbeat({
      clock,
      storage,
      emit,
      readMemory: () => 512.34,
      readLoopDelay: () => 12.25,
    });

    beat.start();
    clock.advance(30_000);

    // 键名、顺序、单位、1 位小数全部定死，供 jq / 日志检索稳定解析。
    expect(events[0].message).toBe('alive mem=512.3MB loop=12.3ms');
    beat.dispose();
  });

  it('两个指标都不可用时 message 仍是完整可解析格式', () => {
    const clock = fakeClock();
    const storage = fakeStorage();
    const { events, emit } = fakeEmit();
    const beat = createHeartbeat({
      clock,
      storage,
      emit,
      readMemory: () => null,
      readLoopDelay: () => null,
    });

    beat.start();
    clock.advance(30_000);

    expect(events[0].message).toBe('alive mem=null loop=null');
    beat.dispose();
  });

  it('心跳不写 durationMs（spec:9 里它只属 longtask / slow-request）', () => {
    const clock = fakeClock();
    const storage = fakeStorage();
    const { events, emit } = fakeEmit();
    const beat = createHeartbeat({
      clock,
      storage,
      emit,
      readMemory: () => 42.5,
      readLoopDelay: () => 12.25,
    });

    beat.start();
    clock.advance(30_000);

    expect(events[0].durationMs).toBeUndefined();
    beat.dispose();
  });

  it('stop 之后不再发存活心跳，也不再写崩溃心跳', () => {
    const clock = fakeClock();
    const storage = fakeStorage();
    const { events, emit } = fakeEmit();
    const beat = createHeartbeat({ clock, storage, emit });

    beat.start();
    clock.advance(30_000);
    expect(events).toHaveLength(1);

    beat.dispose();
    clock.advance(120_000);
    expect(events).toHaveLength(1);
    expect(clock.pending()).toBe(0);
    beat.dispose();
  });
});

describe('健壮性', () => {
  it('storage 抛错（隐私模式配额满）不向外抛', () => {
    const clock = fakeClock();
    const brokenStorage: HeartbeatStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    const { emit } = fakeEmit();
    const beat = createHeartbeat({ clock, storage: brokenStorage, emit });

    expect(() => beat.start()).not.toThrow();
    expect(() => beat.markCleanExit()).not.toThrow();
    expect(() => clock.advance(30_000)).not.toThrow();
    beat.dispose();
  });

  it('emit 抛错不影响定时器继续走', () => {
    const clock = fakeClock();
    const storage = fakeStorage();
    const beat = createHeartbeat({
      clock,
      storage,
      emit: () => {
        throw new Error('boom');
      },
    });

    beat.start();
    expect(() => clock.advance(30_000)).not.toThrow();
    expect(() => clock.advance(30_000)).not.toThrow();
    beat.dispose();
  });

  it('重复 start 不会叠加定时器', () => {
    const clock = fakeClock();
    const storage = fakeStorage();
    const { events, emit } = fakeEmit();
    const beat = createHeartbeat({ clock, storage, emit });

    beat.start();
    beat.start();
    clock.advance(30_000);

    expect(events).toHaveLength(1);
    beat.dispose();
  });
});
