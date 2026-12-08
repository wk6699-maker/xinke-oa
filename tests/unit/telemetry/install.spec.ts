import { describe, expect, it, vi } from 'vitest';
import {
  installTelemetry,
  componentNameFromStack,
  type TelemetryDocument,
  type TelemetryWindow,
} from '../../../src/services/telemetry/install';
import type { TelemetryTransport } from '../../../src/services/telemetry/collector';
import type { TelemetryEvent } from '../../../src/services/telemetry/event';

/**
 * 装配层验收点（票 05 第 3 条）：两套捕获都在。
 *
 * 本仓没有 jsdom/happy-dom/@testing-library，也不为本票引入，所以这里用
 * 手写的假 window/document —— 装配层接受注入，正是为了让这条路径可测。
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

const BASE_TIME = 1_700_000_000_000;

function setup(overrides: { pathname?: string } = {}) {
  const win = fakeWindow(overrides.pathname);
  const doc = fakeDocument();
  const transport = fakeTransport();
  let current = BASE_TIME;
  const telemetry = installTelemetry({
    window: win,
    document: doc,
    transport,
    now: () => current,
    setTimer: () => 0,
    clearTimer: () => {},
    flushIntervalMs: 60_000,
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
    expect(event.source).toBe('web/window');
    expect(event.at).toBe(new Date(BASE_TIME).toISOString());
  });

  it('unhandledrejection 记为 rejection，reason 是字符串时也能取到消息', async () => {
    const { win, transport, telemetry } = setup();

    win.emit('unhandledrejection', { reason: 'plain string reason' });
    await telemetry.collector.flushNow();

    const [event] = transport.batches[0];
    expect(event.kind).toBe('rejection');
    expect(event.message).toBe('plain string reason');
    expect(event.source).toBe('web/unhandledrejection');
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
  it('三个钩子各自可用，且来源能区分', async () => {
    const { transport, telemetry } = setup();
    const handlers = telemetry.reactErrorHandlers;

    handlers.onUncaughtError(new Error('uncaught'), { componentStack: '\n    at RecordsPanel' });
    handlers.onCaughtError(new Error('caught'), { componentStack: '\n    at LedgerPanel' });
    handlers.onRecoverableError(new Error('recoverable'), { componentStack: '\n    at Hydration' });
    await telemetry.collector.flushNow();

    const events = transport.batches[0];
    expect(events).toHaveLength(3);
    expect(events.map((event) => event.source)).toEqual([
      'web/react-uncaught',
      'web/react-caught',
      'web/react-recoverable',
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

  it('dispose 之后不再收事件，监听也摘干净', () => {
    const { win, doc, telemetry } = setup();
    telemetry.dispose();

    win.emit('error', { error: new Error('after dispose') });
    expect(telemetry.collector.size()).toBe(0);
    expect(doc.listenerCount('visibilitychange')).toBe(0);
  });
});
