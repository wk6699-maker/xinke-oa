import { describe, expect, it, vi } from 'vitest';
import {
  installTelemetry,
  componentNameFromStack,
  type TelemetryConsole,
  type TelemetryDocument,
  type TelemetryWindow,
} from '../../../src/services/telemetry/install';
import type { TelemetryTransport } from '../../../src/services/telemetry/collector';
import type { TelemetryEvent } from '../../../src/services/telemetry/event';
import type { HeartbeatStorage } from '../../../src/services/telemetry/heartbeat';
import {
  CRASH_HEARTBEAT_STALE_MS,
  HIDDEN_RETURN_GRACE_MS,
} from '../../../src/services/telemetry/heartbeat';

/**
 * 装配层验收点（票 05 第 3 条、票 06 第 1 条）：两套捕获都在，四类来源能区分。
 *
 * 本仓没有 jsdom/happy-dom/@testing-library，也不为本票引入，所以这里用
 * 手写的假 window/document/console —— 装配层接受注入，正是为了让这条路径可测。
 */

type Listener = (event: unknown) => void;

function fakeWindow(pathname = '/records') {
  const listeners = new Map<string, Set<Listener>>();
  const win: TelemetryWindow & { emit: (type: string, event?: unknown) => void } = {
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    location: { pathname },
    emit(type, event) {
      for (const listener of listeners.get(type) ?? []) listener(event);
    },
  };
  return win;
}

function fakeConsole() {
  const calls: unknown[][] = [];
  const fake: TelemetryConsole & { calls: unknown[][] } = {
    calls,
    error: (...args: unknown[]) => {
      calls.push(args);
    },
  };
  return fake;
}

function fakeDocument() {
  const listeners = new Map<string, Set<Listener>>();
  const doc: TelemetryDocument & {
    emit: (type: string) => void;
    listenerCount: (type: string) => number;
    visibilityState?: string;
  } = {
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    emit(type) {
      for (const listener of listeners.get(type) ?? []) listener(undefined);
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
    visibilityState: 'visible',
  };
  return doc;
}

function fakeTransport() {
  const batches: TelemetryEvent[][] = [];
  const transport: TelemetryTransport & { batches: TelemetryEvent[][] } = {
    batches,
    send: vi.fn(async (events: TelemetryEvent[]) => {
      batches.push(events);
      return true;
    }),
  };
  return transport;
}

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  const storage: HeartbeatStorage & { map: Map<string, string> } = {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
  return storage;
}

const BASE_TIME = 1_700_000_000_000;

function setup(
  overrides: {
    pathname?: string;
    buildId?: string;
    console?: TelemetryConsole;
    autoTrack?: boolean;
    storage?: HeartbeatStorage;
    /** 起始时钟。默认 `BASE_TIME`；跨会话用例用它把「下次开页」推到未来。 */
    startAt?: number;
  } = {},
) {
  const win = fakeWindow(overrides.pathname);
  const doc = fakeDocument();
  const transport = fakeTransport();
  let current = overrides.startAt ?? BASE_TIME;
  const telemetry = installTelemetry({
    window: win,
    document: doc,
    transport,
    now: () => current,
    setTimer: () => 0,
    clearTimer: () => {},
    flushIntervalMs: 60_000,
    buildId: overrides.buildId,
    console: overrides.console,
    autoTrack: overrides.autoTrack,
    storage: overrides.storage,
  });
  return {
    win,
    doc,
    transport,
    telemetry,
    advance: (ms: number) => {
      current += ms;
    },
  };
}

describe('装配层：window 一侧的捕获', () => {
  it('window error 事件进队列，带 pathname 与错误消息', async () => {
    const { win, transport, telemetry } = setup({ pathname: '/records' });

    const error = new Error('boom from window');
    win.emit('error', { error, message: error.message });
    expect(telemetry.collector.size()).toBe(1);

    await telemetry.collector.flushNow();
    expect(transport.batches).toHaveLength(1);
    const [event] = transport.batches[0];
    expect(event.kind).toBe('error');
    expect(event.message).toBe('boom from window');
    expect(event.route).toBe('/records');
    expect(event.source).toBe('windowError');
    expect(event.at).toBe(new Date(BASE_TIME).toISOString());
  });

  it('unhandledrejection 记为 rejection，reason 是字符串时也能取到消息', async () => {
    const { win, transport, telemetry } = setup();

    win.emit('unhandledrejection', { reason: 'plain string reason' });
    await telemetry.collector.flushNow();

    const [event] = transport.batches[0];
    expect(event.kind).toBe('rejection');
    expect(event.message).toBe('plain string reason');
    expect(event.source).toBe('unhandledrejection');
  });

  it('资源加载失败（没有 error 也没有 message）不记', () => {
    const { win, telemetry } = setup();
    win.emit('error', { target: { tagName: 'IMG' } });
    expect(telemetry.collector.size()).toBe(0);
  });

  it('route 只留 pathname，query 与 hash 不进遥测', async () => {
    const { win, transport, telemetry } = setup({ pathname: '/clients/C-1024' });
    win.emit('error', { error: new Error('x') });
    await telemetry.collector.flushNow();
    expect(transport.batches[0][0].route).toBe('/clients/C-1024');
    expect(JSON.stringify(transport.batches[0])).not.toContain('?');
  });
});

describe('装配层：React 19 三个钩子', () => {
  it('三个钩子各自可用，且用 boundary 区分是哪一种降级', async () => {
    const { transport, telemetry } = setup();
    const handlers = telemetry.reactErrorHandlers;

    handlers.onUncaughtError(new Error('uncaught'), { componentStack: '\n    at RecordsPanel' });
    handlers.onCaughtError(new Error('caught'), { componentStack: '\n    at LedgerPanel' });
    handlers.onRecoverableError(new Error('recoverable'), { componentStack: '\n    at Hydration' });
    await telemetry.collector.flushNow();

    const events = transport.batches[0];
    expect(events).toHaveLength(3);
    // 三者同属「错误边界」这一类来源：source 相同，靠 meta.boundary 区分。
    expect(events.map((event) => event.source)).toEqual([
      'errorBoundary',
      'errorBoundary',
      'errorBoundary',
    ]);
    expect(events.map((event) => event.message)).toEqual(['uncaught', 'caught', 'recoverable']);
    expect(events[0].meta).toEqual({ boundary: 'root', component: 'RecordsPanel' });
    expect(events[1].meta).toEqual({ boundary: 'error-boundary', component: 'LedgerPanel' });
    expect(events[2].meta).toEqual({ boundary: 'recoverable', component: 'Hydration' });
  });

  it('两套同时存在：window 监听与 React 钩子都在，缺一不可', () => {
    const { win, telemetry } = setup();
    // 钩子存在
    expect(typeof telemetry.reactErrorHandlers.onUncaughtError).toBe('function');
    expect(typeof telemetry.reactErrorHandlers.onCaughtError).toBe('function');
    expect(typeof telemetry.reactErrorHandlers.onRecoverableError).toBe('function');
    // window 监听存在（能收到事件即证明挂上了）
    win.emit('error', { error: new Error('via window') });
    expect(telemetry.collector.size()).toBe(1);
  });

  it('componentStack 缺失时 meta 不带 component，不抛错', () => {
    const { telemetry } = setup();
    expect(() => telemetry.reactErrorHandlers.onCaughtError(new Error('no stack'), {})).not.toThrow();
    expect(componentNameFromStack(undefined)).toBeUndefined();
    expect(componentNameFromStack('')).toBeUndefined();
  });
});

describe('装配层：页面隐藏与卸载', () => {
  it('visibilityState 变成 hidden 时立即 flush', async () => {
    const { win, doc, transport, telemetry } = setup();

    win.emit('error', { error: new Error('before hide') });
    expect(telemetry.collector.size()).toBe(1);

    doc.visibilityState = 'hidden';
    doc.emit('visibilitychange');
    // flushNow 是异步的，但 send 已经同步被调用。
    await Promise.resolve();
    await Promise.resolve();
    expect(transport.batches).toHaveLength(1);
    expect(transport.batches[0][0].message).toBe('before hide');
  });

  it('visibilityState 仍是 visible 时不 flush', async () => {
    const { win, doc, transport, telemetry } = setup();
    win.emit('error', { error: new Error('stay') });
    doc.visibilityState = 'visible';
    doc.emit('visibilitychange');
    await Promise.resolve();
    expect(transport.batches).toHaveLength(0);
    expect(telemetry.collector.size()).toBe(1);
  });

  it('hidden 只落 softHidden，绝不落 cleanExit（hidden ≠ 关闭）', () => {
    // 票 22 / R-04：切标签页、最小化、锁屏都触发 hidden。早先的接线把它当成
    // 「用户要关页面」，无条件写 cleanExit；打过标记之后即使真崩溃，下次开页也
    // 判 recovered = false —— 崩溃恢复检测静默退化。
    const storage = fakeStorage();
    const { doc } = setup({ storage });

    doc.visibilityState = 'hidden';
    doc.emit('visibilitychange');

    expect(storage.map.get('telemetry.softHidden')).toBe(String(BASE_TIME));
    expect(storage.map.has('telemetry.cleanExit')).toBe(false);
  });

  it('hidden 之后回到 visible，cleanExit 依然没有落过', () => {
    const storage = fakeStorage();
    const { doc } = setup({ storage });

    doc.visibilityState = 'hidden';
    doc.emit('visibilitychange');
    doc.visibilityState = 'visible';
    doc.emit('visibilitychange');

    expect(storage.map.has('telemetry.cleanExit')).toBe(false);
    // 回来时 start() 会把 softHidden 清掉，下一次判定不受它影响。
    expect(storage.map.has('telemetry.softHidden')).toBe(false);
  });

  it('hidden 之后真崩溃，下次装配仍报 crash-recovered（端到端）', async () => {
    // 现场：第一段会话跑起来 → 心跳写了 lastBeat → 用户切走（hidden）→
    // 页面被丢弃，心跳不再写 → 很久之后重新打开。必须报 crash-recovered。
    const storage = fakeStorage();
    const first = setup({ storage });
    first.doc.visibilityState = 'hidden';
    first.doc.emit('visibilitychange');
    first.telemetry.dispose();

    // 换一个「新页面」：时间往前推，超出宽限窗口也超出崩溃阈值。
    const second = setup({
      storage,
      startAt: BASE_TIME + HIDDEN_RETURN_GRACE_MS + CRASH_HEARTBEAT_STALE_MS + 1,
    });
    await second.telemetry.collector.flushNow();
    const recovered = second.transport.batches
      .flat()
      .filter((event) => event.kind === 'crash-recovered');
    expect(recovered).toHaveLength(1);
    expect(recovered[0].message).toMatch(/^recovered after \d+s without heartbeat$/);
  });

  it('hidden 之后很快回来（宽限窗口内）不误报 crash-recovered', async () => {
    const storage = fakeStorage();
    const first = setup({ storage });
    first.doc.visibilityState = 'hidden';
    first.doc.emit('visibilitychange');
    first.telemetry.dispose();

    // 只过 5 秒：切走又切回来，页面从头到尾活着。
    const second = setup({ storage, startAt: BASE_TIME + 5_000 });
    await second.telemetry.collector.flushNow();
    expect(
      second.transport.batches.flat().filter((event) => event.kind === 'crash-recovered'),
    ).toHaveLength(0);
  });

  it('dispose 之后不再收事件，监听也摘干净', () => {
    const { win, doc, telemetry } = setup();
    telemetry.dispose();

    win.emit('error', { error: new Error('after dispose') });
    expect(telemetry.collector.size()).toBe(0);
    expect(doc.listenerCount('visibilitychange')).toBe(0);
  });
});

describe('装配层：console.error 包装（第四类来源）', () => {
  it('包装后的 console.error 进遥测，且原输出照旧', async () => {
    const fake = fakeConsole();
    const { transport, telemetry } = setup({ console: fake });

    consoleErrorVia(fake, '保存失败', new Error('disk full'));
    await telemetry.collector.flushNow();

    // 原来的 console.error 行为不能变 —— 包装是为了多一条遥测，不是为了吞日志。
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0][0]).toBe('保存失败');

    const [event] = transport.batches[0];
    expect(event.kind).toBe('error');
    expect(event.source).toBe('consoleError');
    // 首参是「这条日志说了什么」，Error 的 message 是底层原因，两者都要留。
    expect(event.message).toBe('保存失败');
    expect(event.stack).toContain('disk full');
  });

  it('只给字符串时 message 就是那个字符串，没有 stack', async () => {
    const fake = fakeConsole();
    const { transport, telemetry } = setup({ console: fake });

    consoleErrorVia(fake, 'plain message');
    await telemetry.collector.flushNow();

    const [event] = transport.batches[0];
    expect(event.message).toBe('plain message');
    expect(event.stack).toBeUndefined();
  });

  it('不传 console 时连全局 console.error 都不碰', () => {
    const original = globalThis.console.error;
    const { telemetry } = setup();
    expect(globalThis.console.error).toBe(original);
    telemetry.dispose();
    expect(globalThis.console.error).toBe(original);
  });

  it('dispose 只还原自己装的那一层：别人中途换过的 console.error 不覆盖回去', () => {
    const fake = fakeConsole();
    const { telemetry } = setup({ console: fake });
    const replacement = vi.fn();
    fake.error = replacement;

    telemetry.dispose();
    // 包装层已经不是当前值了，说明有人接替了它 —— 那就不要抢回去。
    expect(fake.error).toBe(replacement);
  });

  it('dispose 还原 console.error，之后不再产生事件', async () => {
    const fake = fakeConsole();
    const { telemetry } = setup({ console: fake });
    const wrapped = fake.error;

    telemetry.dispose();
    expect(fake.error).not.toBe(wrapped);

    consoleErrorVia(fake, 'after dispose');
    await Promise.resolve();
    expect(telemetry.collector.size()).toBe(0);
    // 还原后仍会走原实现，日志不丢。
    expect(fake.calls).toHaveLength(1);
  });

  it('采集层自己抛错时静默吞掉，console.error 仍然执行', async () => {
    const fake = fakeConsole();
    const { telemetry } = setup({ console: fake });
    // 让时钟抛错，模拟采集层内部故障。
    const broken = installTelemetry({
      window: fakeWindow(),
      transport: fakeTransport(),
      now: () => {
        throw new Error('clock exploded');
      },
      setTimer: () => 0,
      clearTimer: () => {},
      console: fake,
    });

    expect(() => consoleErrorVia(fake, 'still logged')).not.toThrow();
    expect(fake.calls.at(-1)?.[0]).toBe('still logged');
    broken.dispose();
    telemetry.dispose();
  });
});

/** 走包装后的 console.error（setup 已经把 fake.error 换成包装版）。 */
function consoleErrorVia(fake: TelemetryConsole, ...args: unknown[]) {
  fake.error(...args);
}

describe('装配层：buildId 是事件的一等字段', () => {
  it('注入 buildId 后每条事件都带上它，且不进 meta', async () => {
    const { win, transport, telemetry } = setup({ buildId: 'b-20261208-1' });

    win.emit('error', { error: new Error('with build') });
    telemetry.reactErrorHandlers.onCaughtError(new Error('react with build'), {
      componentStack: '\n    at LedgerPanel',
    });
    await telemetry.collector.flushNow();

    const events = transport.batches[0] as (TelemetryEvent & { buildId?: string })[];
    expect(events).toHaveLength(2);
    for (const event of events) expect(event.buildId).toBe('b-20261208-1');
    // meta 受白名单限制，buildId 塞进去会被服务端丢掉（spec:20）。
    expect(events[1].meta).toEqual({ boundary: 'error-boundary', component: 'LedgerPanel' });
  });

  it('没注入 buildId 时事件里没有这个键（不是空串）', async () => {
    const { win, transport, telemetry } = setup();
    win.emit('error', { error: new Error('no build') });
    await telemetry.collector.flushNow();

    const [event] = transport.batches[0] as (TelemetryEvent & { buildId?: string })[];
    expect('buildId' in event).toBe(false);
  });

  it('buildId 不污染 source：source 仍然只回答「哪类来源」', async () => {
    const { win, transport, telemetry } = setup({ buildId: 'b-42' });
    win.emit('error', { error: new Error('x') });
    await telemetry.collector.flushNow();

    const [event] = transport.batches[0];
    expect(event.source).toBe('windowError');
    expect(event.source).not.toContain('b-42');
  });
});

describe('装配层：autoTrack 只做内存计数', () => {
  it('默认关闭：track 是 undefined', () => {
    const { telemetry } = setup();
    expect(telemetry.track).toBeUndefined();
    expect(telemetry.autoTrackStats()).toEqual({ count: 0, lastAt: null });
  });

  it('开启后 1 秒内调 5 次合并成一个窗口，且不产生任何遥测事件', async () => {
    const { telemetry, transport, advance } = setup({ autoTrack: true });

    for (let i = 0; i < 5; i += 1) {
      telemetry.track?.('record-open');
      advance(100);
    }

    expect(telemetry.autoTrackStats().count).toBe(1);
    expect(telemetry.autoTrackStats().lastAt).toBe(new Date(BASE_TIME).toISOString());
    // 关键：合并的是内存里的记录，不是遥测事件 —— 一条都不该进队列。
    expect(telemetry.collector.size()).toBe(0);
    await telemetry.collector.flushNow();
    expect(transport.batches).toHaveLength(0);
  });

  it('跨过 1 秒窗口后重新计数', () => {
    const { telemetry, advance } = setup({ autoTrack: true });

    telemetry.track?.('a');
    advance(1_001);
    telemetry.track?.('b');
    expect(telemetry.autoTrackStats().count).toBe(2);

    advance(999);
    telemetry.track?.('c');
    // 距上一个窗口 999ms，仍在窗口内 → 合并。
    expect(telemetry.autoTrackStats().count).toBe(2);
    advance(2);
    telemetry.track?.('d');
    expect(telemetry.autoTrackStats().count).toBe(3);
  });

  it('埋点不记录内容：stats 里只有计数与时刻，没有名字', () => {
    const { telemetry } = setup({ autoTrack: true });
    telemetry.track?.('client-name-would-be-here');
    const stats = telemetry.autoTrackStats();
    expect(Object.keys(stats).sort()).toEqual(['count', 'lastAt']);
    expect(JSON.stringify(stats)).not.toContain('client-name');
  });
});
