/**
 * 装配层：把浏览器的两套错误来源接到采集器上。
 *
 * 为什么要两套（spec §24）：React 19 的错误不会冒泡到 `window`，
 * 所以只挂 `window.onerror` 会漏掉所有渲染期错误；反过来，React 的钩子
 * 只看得见自己管的那部分，事件回调里抛出的异常仍然走 `window`。
 *
 * 本文件是**装配层**，允许接触 window/document/console —— 但一律由调用方注入，
 * 不直接读全局，这样单测能用假对象跑完整条路径（本仓没有 jsdom）。
 *
 * 分工（票 06 起）：「哪类来源 → 哪个 kind / source / meta」由 `errorSources.ts`
 * 的一张表回答；本文件只负责挂监听、摘监听，以及把原值递给那张表。
 *
 * 只做错误路径（票 05、06）。longtask、心跳、slow-request 归票 07。
 */
import { createTelemetryCollector, type TelemetryCollector, type TelemetryTransport } from './collector';
import { pathnameOnly, type TelemetryEvent } from './event';
import {
  REACT_BOUNDARIES,
  buildErrorEvent,
  componentNameFromStack,
  describeThrown,
  stackOfThrown,
  type ErrorInput,
  type ErrorSourceKind,
} from './errorSources';

// 票 05 时这三个工具函数住在 install.ts，index.ts 从 './install' 导出它们。
// 现在实现搬到了 errorSources.ts，这里转出一层，免得对外入口跟着改。
export { componentNameFromStack, describeThrown, stackOfThrown };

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

/**
 * 只用到 `error` 一个方法。
 *
 * 传进来才会包装 —— 不传就是不包装。理由：`console.error` 是全局可变状态，
 * 装配层自己悄悄换掉它，任何调用方都难以察觉，也难以在单测里还原。
 */
export type TelemetryConsole = {
  error: (...args: unknown[]) => void;
};

/** `autoTrack` 的内存统计。刻意不落盘：它是节流效果的度量，不是遥测事件。 */
export type AutoTrackStats = {
  /** 已开的节流窗口数。同一窗口内的多次埋点合并，只算一次。 */
  count: number;
  /** 最近一个窗口的开始时刻，ISO 8601；一次都没埋点过时是 null。 */
  lastAt: string | null;
};

export type InstallTelemetryOptions = {
  window: TelemetryWindow;
  document?: TelemetryDocument;
  transport: TelemetryTransport;
  /** 注入时钟：定时 flush、事件时间、埋点节流都走它。 */
  now?: () => number;
  setTimer?: (handler: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** 构建时注入的应用版本标识。事件的一等字段，不进 meta，也不进 source。 */
  buildId?: string;
  /** 注入 console 才会包装 `console.error`（票 06 的第四类来源）。 */
  console?: TelemetryConsole;
  /** 自定义埋点：默认关。开启后只做内存计数，不发任何遥测事件。 */
  autoTrack?: boolean;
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
  /** `autoTrack` 开启时才有；关闭时是 undefined，调用方不必判断开关。 */
  track?: (name: string) => void;
  /** 埋点窗口计数，任何模式下都能读（关闭时恒为 `{ count: 0, lastAt: null }`）。 */
  autoTrackStats: () => AutoTrackStats;
  /** 拆掉 window/document 监听、还原 console.error、停掉定时器。 */
  dispose: () => void;
};

const DEFAULT_FLUSH_INTERVAL_MS = 5_000;
/** `autoTrack` 的合并窗口（票面第 37 行：1 秒内多次埋点合并为一条）。 */
const AUTO_TRACK_THROTTLE_MS = 1_000;

export function installTelemetry({
  window: win,
  document: doc,
  transport,
  now = () => Date.now(),
  setTimer = (handler, ms) => setTimeout(handler, ms),
  clearTimer = (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  buildId,
  console: consoleImpl,
  autoTrack = false,
  flushIntervalMs = DEFAULT_FLUSH_INTERVAL_MS,
}: InstallTelemetryOptions): InstalledTelemetry {
  const clock = { now, setTimer, clearTimer };

  const collector = createTelemetryCollector({
    clock,
    transport,
    route: () => pathnameOnly(win.location?.pathname),
    flushIntervalMs,
  });

  /** 一条来源的原值 → 事件。来源差异全在 errorSources.ts 的表里。 */
  function capture(source: ErrorSourceKind, input: ErrorInput) {
    const event = buildErrorEvent(source, input, {
      buildId,
      route: () => pathnameOnly(win.location?.pathname),
      at: () => new Date(now()).toISOString(),
    });
    if (event) collector.capture(event as TelemetryEvent);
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
    capture('windowError', {
      thrown: payload.error,
      // thrown 缺失时（老浏览器只给 message）退回到那个字符串。
      message: payload.error ? undefined : payload.message,
    });
  };

  const onUnhandledRejection = (event: unknown) => {
    const payload = event as { reason?: unknown };
    capture('unhandledrejection', { thrown: payload?.reason });
  };

  win.addEventListener('error', onWindowError);
  win.addEventListener('unhandledrejection', onUnhandledRejection);

  // —— 第二套：React 19 的三个钩子 ——
  const reactErrorHandlers: ReactErrorHandlers = {
    onUncaughtError: (error, errorInfo) => {
      capture('errorBoundary', {
        thrown: error,
        boundary: REACT_BOUNDARIES.onUncaughtError,
        component: componentNameFromStack(errorInfo?.componentStack),
      });
    },
    onCaughtError: (error, errorInfo) => {
      // 被 ErrorBoundary 接住的错误页面还活着，但仍然要记 —— 用户看到的是降级界面。
      capture('errorBoundary', {
        thrown: error,
        boundary: REACT_BOUNDARIES.onCaughtError,
        component: componentNameFromStack(errorInfo?.componentStack),
      });
    },
    onRecoverableError: (error, errorInfo) => {
      capture('errorBoundary', {
        thrown: error,
        boundary: REACT_BOUNDARIES.onRecoverableError,
        component: componentNameFromStack(errorInfo?.componentStack),
      });
    },
  };

  // —— 第三套：console.error 包装 ——
  // 业务代码里 `console.error('保存失败', err)` 这类调用是最常见的「有人看见了
  // 错误但没人收到报告」的来源。包一层让它也进遥测，但不改它的输出行为。
  const originalConsoleError = consoleImpl?.error;
  let reportingConsoleError = false;
  const onConsoleError = (...args: unknown[]) => {
    // 采集层自己出错时会走 console.error —— 不设这个闸就是无限递归。
    if (!reportingConsoleError) {
      reportingConsoleError = true;
      try {
        const firstError = args.find((arg): arg is Error => arg instanceof Error);
        const head = args[0];
        capture('consoleError', {
          // 有 Error 就取它的堆栈；没有就退回第一个参数（多半是消息字符串）。
          thrown: firstError ?? head,
          // 第一个参数是字符串时它才是「这条日志说了什么」，Error 的 message
          // 往往是底层原因，两者都要留。
          message: firstError && typeof head === 'string' ? head : undefined,
        });
      } catch {
        // spec §23：采集层自身异常静默吞，绝不影响业务调用。
      } finally {
        reportingConsoleError = false;
      }
    }
    originalConsoleError?.apply(consoleImpl, args);
  };
  if (consoleImpl && typeof originalConsoleError === 'function') {
    consoleImpl.error = onConsoleError;
  }

  // —— 第四套：自定义埋点（autoTrack）——
  // 只做内存计数，不发事件：event.ts 的 7 个 kind 里没有「自定义埋点」这一类，
  // 借用 heartbeat 会让票 07 的存活判读把埋点当成心跳。
  let autoTrackWindowStartedAt: number | null = null;
  let autoTrackCount = 0;
  let autoTrackLastAt: string | null = null;

  const track = autoTrack
    ? (name: string): void => {
        // 埋点名是开发者写的常量，不是用户内容；当前不落盘，留着给将来的
        // 本地调试面板按名字归组。`void` 只为让「没用到」这件事显式。
        void name;
        const at = now();
        if (
          autoTrackWindowStartedAt !== null &&
          at - autoTrackWindowStartedAt < AUTO_TRACK_THROTTLE_MS
        ) {
          return;
        }
        autoTrackWindowStartedAt = at;
        autoTrackCount += 1;
        autoTrackLastAt = new Date(at).toISOString();
      }
    : undefined;

  // —— 页面隐藏时立即 flush（spec §28：不用 beforeunload / pagehide）——
  const onVisibilityChange = () => {
    if (doc?.visibilityState !== 'hidden') return;
    void collector.flushNow();
  };
  doc?.addEventListener('visibilitychange', onVisibilityChange);

  return {
    collector,
    reactErrorHandlers,
    track,
    autoTrackStats: () => ({ count: autoTrackCount, lastAt: autoTrackLastAt }),
    dispose() {
      win.removeEventListener('error', onWindowError);
      win.removeEventListener('unhandledrejection', onUnhandledRejection);
      doc?.removeEventListener('visibilitychange', onVisibilityChange);
      // 只还原自己装上去的那个函数：别人中途换过 console.error 就不要覆盖回去。
      if (consoleImpl && consoleImpl.error === onConsoleError) {
        consoleImpl.error = originalConsoleError as TelemetryConsole['error'];
      }
      collector.stop();
    },
  };
}
