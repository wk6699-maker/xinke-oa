/**
 * 装配层：把浏览器的两套错误来源接到采集器上。
 *
 * 为什么要两套（spec §24）：React 19 的错误不会冒泡到 `window`，
 * 所以只挂 `window.onerror` 会漏掉所有渲染期错误；反过来，React 的钩子
 * 只看得见自己管的那部分，事件回调里抛出的异常仍然走 `window`。
 *
 * 本文件是**装配层**，允许接触 window/document —— 但一律由调用方注入，
 * 不直接读全局，这样单测能用假对象跑完整条路径（本仓没有 jsdom）。
 *
 * 只做错误路径（票 05）。longtask、心跳、slow-request 归票 07。
 */
import { createTelemetryCollector, type TelemetryCollector, type TelemetryTransport } from './collector';
import { normalizeTelemetryEvent, pathnameOnly, type TelemetryEvent } from './event';

/** 只用到的那几个成员，方便测试替换成假对象。 */
export type TelemetryWindow = {
  addEventListener: (type: string, listener: (event: unknown) => void) => void;
  removeEventListener: (type: string, listener: (event: unknown) => void) => void;
  location?: { pathname?: string };
  navigator?: { userAgent?: string };
};

export type TelemetryDocument = {
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
  visibilityState?: string;
};

export type InstallTelemetryOptions = {
  window: TelemetryWindow;
  document?: TelemetryDocument;
  transport: TelemetryTransport;
  /** 注入时钟：定时 flush 与事件时间都走它。 */
  now?: () => number;
  setTimer?: (handler: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** 应用版本标识，写进 source，便于区分构建。 */
  buildId?: string;
  /** 定时 flush 间隔，默认 5 秒。 */
  flushIntervalMs?: number;
};

export type ReactErrorHandlers = {
  onUncaughtError: (error: unknown, errorInfo: { componentStack?: string | null }) => void;
  onCaughtError: (error: unknown, errorInfo: { componentStack?: string | null }) => void;
  onRecoverableError: (error: unknown, errorInfo: { componentStack?: string | null }) => void;
};

export type InstalledTelemetry = {
  collector: TelemetryCollector;
  /** 传给 createRoot 的三个钩子，必须与 window 监听同时生效。 */
  reactErrorHandlers: ReactErrorHandlers;
  /** 拆掉 window/document 监听与定时器。 */
  dispose: () => void;
};

const DEFAULT_FLUSH_INTERVAL_MS = 5_000;

function describeThrown(value: unknown): string {
  if (value instanceof Error) return value.message || value.name;
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const message = (value as { message?: unknown }).message;
    if (typeof message === 'string' && message) return message;
    try {
      return JSON.stringify(value);
    } catch {
      return Object.prototype.toString.call(value);
    }
  }
  return String(value);
}

function stackOfThrown(value: unknown): string | undefined {
  if (value instanceof Error && typeof value.stack === 'string') return value.stack;
  if (value && typeof value === 'object') {
    const stack = (value as { stack?: unknown }).stack;
    if (typeof stack === 'string' && stack) return stack;
  }
  return undefined;
}

/** componentStack 形如 `\n    at Foo (…)\n    at Bar (…)`，取首个组件名。 */
export function componentNameFromStack(componentStack?: string | null): string | undefined {
  if (!componentStack) return undefined;
  const match = /^\s*at\s+([^\s(]+)/m.exec(componentStack);
  return match?.[1];
}

export function installTelemetry({
  window: win,
  document: doc,
  transport,
  now = () => Date.now(),
  setTimer = (handler, ms) => setTimeout(handler, ms),
  clearTimer = (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  buildId,
  flushIntervalMs = DEFAULT_FLUSH_INTERVAL_MS,
}: InstallTelemetryOptions): InstalledTelemetry {
  const clock = { now, setTimer, clearTimer };

  const collector = createTelemetryCollector({
    clock,
    transport,
    route: () => pathnameOnly(win.location?.pathname),
    flushIntervalMs,
  });

  const source = buildId ? `web/${buildId}` : 'web';

  function push(raw: Partial<TelemetryEvent>) {
    // 调用点可以带更细的来源（web/window、web/react-caught…），没带才用兜底值。
    const event = normalizeTelemetryEvent(
      { source, ...raw },
      new Date(now()).toISOString(),
    );
    if (event) collector.capture(event);
  }

  // —— 第一套：window 的 error 与 unhandledrejection ——
  const onWindowError = (event: unknown) => {
    const payload = event as {
      error?: unknown;
      message?: string;
      filename?: string;
      lineno?: number;
      colno?: number;
    };
    // 资源加载失败（img/script 的 error 事件）不冒泡到 window 且没有 error 字段；
    // 它们不是运行期异常，不进遥测。
    if (!payload?.error && !payload?.message) return;
    const thrown = payload.error;
    push({
      kind: 'error',
      message: describeThrown(thrown ?? payload.message),
      stack: stackOfThrown(thrown),
      source: `${source}/window`,
    });
  };

  const onUnhandledRejection = (event: unknown) => {
    const payload = event as { reason?: unknown };
    push({
      kind: 'rejection',
      message: describeThrown(payload?.reason),
      stack: stackOfThrown(payload?.reason),
      source: `${source}/unhandledrejection`,
    });
  };

  win.addEventListener('error', onWindowError);
  win.addEventListener('unhandledrejection', onUnhandledRejection);

  // —— 第二套：React 19 的三个钩子 ——
  const reactErrorHandlers: ReactErrorHandlers = {
    onUncaughtError: (error, errorInfo) => {
      push({
        kind: 'error',
        message: describeThrown(error),
        stack: stackOfThrown(error),
        source: `${source}/react-uncaught`,
        meta: { boundary: 'root', component: componentNameFromStack(errorInfo?.componentStack) },
      });
    },
    onCaughtError: (error, errorInfo) => {
      // 被 ErrorBoundary 接住的错误页面还活着，但仍然要记 —— 用户看到的是降级界面。
      push({
        kind: 'error',
        message: describeThrown(error),
        stack: stackOfThrown(error),
        source: `${source}/react-caught`,
        meta: { boundary: 'error-boundary', component: componentNameFromStack(errorInfo?.componentStack) },
      });
    },
    onRecoverableError: (error, errorInfo) => {
      push({
        kind: 'error',
        message: describeThrown(error),
        stack: stackOfThrown(error),
        source: `${source}/react-recoverable`,
        meta: { boundary: 'recoverable', component: componentNameFromStack(errorInfo?.componentStack) },
      });
    },
  };

  // —— 页面隐藏时立即 flush（spec §28：不用 beforeunload / pagehide）——
  const onVisibilityChange = () => {
    if (doc?.visibilityState !== 'hidden') return;
    void collector.flushNow();
  };
  doc?.addEventListener('visibilitychange', onVisibilityChange);

  return {
    collector,
    reactErrorHandlers,
    dispose() {
      win.removeEventListener('error', onWindowError);
      win.removeEventListener('unhandledrejection', onUnhandledRejection);
      doc?.removeEventListener('visibilitychange', onVisibilityChange);
      collector.stop();
    },
  };
}
