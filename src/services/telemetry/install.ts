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
 * 错误路径（票 05、06）与性能/心跳路径（票 07）都在这里装配：
 * 前者把「哪类来源 → 哪个 kind / source / meta」交给 `errorSources.ts` 的一张表，
 * 后者把观察器构造器、localStorage、performance 一并注入 `perf.ts` / `heartbeat.ts`。
 * 本文件只负责挂监听、起定时器、摘监听。
 */
import { setHttpErrorReporter, setSlowRequestReporter } from '../apiClient';
import { createTelemetryCollector, type TelemetryCollector, type TelemetryTransport } from './collector';
import { normalizeTelemetryEvent, pathnameOnly, type TelemetryEvent } from './event';
import {
  REACT_BOUNDARIES,
  buildErrorEvent,
  componentNameFromStack,
  describeThrown,
  httpErrorMessage,
  stackOfThrown,
  type ErrorInput,
  type ErrorSourceKind,
} from './errorSources';
import {
  createPerfCollector,
  type PerfCollector,
  type PerfObserverCtor,
  type PerfObserverEntry,
  type PerfObserverLike,
} from './perf';
import {
  createHeartbeat,
  readMemoryFrom,
  type Heartbeat,
  type HeartbeatStorage,
} from './heartbeat';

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

/**
 * `PerformanceObserver` 的最小可用形状。不传就是不采集长任务/首屏 ——
 * node 环境里没有它，`perf.ts` 的 `observe*` 会返回 false 静默跳过。
 */
export type TelemetryPerformanceObserverCtor = new (
  callback: (list: { getEntries: () => PerfObserverEntry[] }) => void,
) => PerfObserverLike;

/**
 * `performance` 只用来看内存占用；不可用返回 null（不是 0）。
 *
 * 类型是 `unknown` 而不是 `{ memory?: ... }`：`memory` 是 Chrome 的非标准
 * 扩展，不在 lib.dom 的 `Performance` 上，收窄成结构类型会让浏览器传进来的
 * `Performance` 因「没有共同属性」被拒。真正读字段的 `readMemoryFrom`
 * 自己做了结构校验，这里不必也不该提前收窄。
 */
export type TelemetryPerformance = unknown;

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
  /**
   * 性能采集用的观察器构造器。传了才观测长任务与首屏；
   * 不传（node 环境）就只保留 `inputDelayStats()` 之类的本地聚合能力。
   */
  performanceObserver?: TelemetryPerformanceObserverCtor;
  /** `PerformanceObserver.supportedEntryTypes`；缺省视为「不支持任何类型」。 */
  supportedEntryTypes?: readonly string[];
  /** `performance` 对象，用来读内存占用。缺省视为不可用（心跳里写 `mem=null`）。 */
  performance?: TelemetryPerformance;
  /** `localStorage`，崩溃检测心跳写这里。缺省则跳过崩溃检测（只发存活心跳）。 */
  storage?: HeartbeatStorage;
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
  /** 性能聚合：长任务条数/最长一条、首屏、LCP、输入延迟分位（票 07）。 */
  perf: PerfCollector;
  /** 崩溃检测心跳的「正常关闭」标记入口；存活心跳由 `start()` 起定时器。 */
  heartbeat: Heartbeat;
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

/** 事件循环延迟采样间隔。1 秒够密（能抓到 1 秒级的卡顿），也不至于自己成为负担。 */
const LOOP_DELAY_SAMPLE_MS = 1_000;

/**
 * 没有 localStorage 时的替身。崩溃检测心跳只在 `storage` 真的传进来时才起
 * （见 `installTelemetry` 里的 `if (storage)`），这个替身只是为了让
 * `createHeartbeat` 的依赖项不必是可选的 —— 它永远不会被用到。
 */
const NULL_STORAGE: HeartbeatStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};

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
  performanceObserver,
  supportedEntryTypes,
  performance: perfImpl,
  storage,
}: InstallTelemetryOptions): InstalledTelemetry {
  const clock = { now, setTimer, clearTimer };

  const collector = createTelemetryCollector({
    clock,
    transport,
    route: () => pathnameOnly(win.location?.pathname),
    flushIntervalMs,
  });

  /**
   * perf / heartbeat 的事件出口：与错误路径同一条队列、同一套归一化。
   *
   * 这里**不**直接 `collector.capture(raw)`：`perf.ts` 与 `heartbeat.ts` 发的是
   * `Partial<TelemetryEvent>`，缺 `route` 与 `at`（它们刻意不摸全局）。归一化
   * 在这一层补齐，`kind` 不在枚举内的直接返回 null 丢弃 —— 服务端遇到未知
   * `kind` 会整批 400，一条坏事件会毒化同批的错误事件。
   */
  function emitTelemetry(raw: Partial<TelemetryEvent>) {
    const event = normalizeTelemetryEvent(raw, new Date(now()).toISOString());
    if (event) collector.capture(event);
  }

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

  // —— 第五套：性能采集（票 07）——
  // 长任务与慢请求默认就发事件（kind 在枚举内）；输入延迟与首屏/LCP 默认
  // 只做本地聚合 —— 它们的 kind 不在 spec:108 钉死的 7 个里，硬发会被服务端
  // 整批 400。seam 留给将来扩枚举的票。
  const perf = createPerfCollector({
    clock,
    emit: emitTelemetry,
    observerCtor: performanceObserver as PerfObserverCtor | undefined,
    supportedEntryTypes,
  });
  perf.observeLongTasks();
  perf.observePaint();

  // 慢请求：把 apiFetch 的旁路口接到 perf 上。`route` 由 apiFetch 归一化后传入。
  setSlowRequestReporter(({ route, durationMs }) => {
    perf.reportSlowRequest({ route, durationMs });
  });

  // —— 第五套半：HTTP 错误（票 14）——
  // 接口 500/4xx 由 apiFetch 在 `!response.ok` 时交出，这里把它翻成一条
  // 普通错误事件（kind=error、source=httpError），走与其它四类来源同一条队列、
  // 同一套截断与去重 —— 面板与落盘日志因此不需要为它加特例。
  //
  // 401 也会进这里：它同样是「请求没成」。前端另有 `xinke-auth-expired`
  // 事件把用户送回登录页，两条路径互不替代。
  setHttpErrorReporter(({ route, status, reqId, durationMs }) => {
    capture('httpError', {
      // 事件里的 route 保持「哪一页」的语义（与其它四类来源一致，面板按页面
      // 分组才有意义），由 collector 用当前 location 统一填充。
      // 「哪个接口失败」是另一个维度，进 message：HTTP 500 /api/state (reqId=…)。
      message: httpErrorMessage(status, route, reqId),
      status,
      // 4ms 的 500 与 4s 的 500 是两种故障（后端立刻拒绝 vs 后端卡死后超时）。
      // durationMs 是 TelemetryEvent 已有的一等字段，不必挤进 meta。
      durationMs,
    });
  });

  // —— 第六套：心跳（票 07）——
  // 两条心跳语义不同（见 heartbeat.ts 头注释）：崩溃检测写 localStorage、
  // 存活信号发事件。没有 localStorage 时用 NULL_STORAGE：存活心跳照常起，
  // 崩溃检测读不到上次时间戳，自然永不误报 `crash-recovered`。
  //
  // 事件循环延迟采样：每 1 秒一个 tick，量「实际触发时刻 − 预期触发时刻」。
  // 页面卡住时 tick 被推迟，差值就是卡顿时长 —— 这正是存活心跳要暴露的信号
  // （「客户端卡死但没报错」与「客户端还活着」的区别）。第一次 tick 之前是
  // null，不是 0：0 是一个合法的延迟值，缺数据不是。
  //
  // 页面隐藏时停采样：隐藏的标签页会被浏览器 throttle timer，测出来的延迟
  // 是节流造成的，不是页面卡顿，留着只会污染判读。
  let loopDelayMs: number | null = null;
  let loopTickExpectedAt = 0;
  let loopTimer: unknown = null;

  function startLoopSampling() {
    if (loopTimer !== null) return;
    loopTickExpectedAt = now() + LOOP_DELAY_SAMPLE_MS;
    loopTimer = setTimer(function sampleLoopDelay() {
      const at = now();
      const delay = at - loopTickExpectedAt;
      loopDelayMs = delay >= 0 ? delay : null;
      loopTickExpectedAt = at + LOOP_DELAY_SAMPLE_MS;
      loopTimer = setTimer(sampleLoopDelay, LOOP_DELAY_SAMPLE_MS);
    }, LOOP_DELAY_SAMPLE_MS);
  }

  function stopLoopSampling() {
    if (loopTimer === null) return;
    clearTimer(loopTimer);
    loopTimer = null;
    loopDelayMs = null;
  }

  const heartbeat = createHeartbeat({
    clock,
    storage: storage ?? NULL_STORAGE,
    emit: emitTelemetry,
    readMemory: () => readMemoryFrom(perfImpl),
    readLoopDelay: () => loopDelayMs,
  });
  // spec §23：采集层自身异常一律静默吞掉。`start()` 会读 `clock.now()`，
  // 注入的时钟坏掉时不能因此让整个应用起不来 —— 装配失败就只是没有心跳。
  try {
    heartbeat.start();
    startLoopSampling();
  } catch {
    // 静默：没有心跳也要让页面跑起来。
  }

  // —— 页面隐藏时立即 flush（spec §28：不用 beforeunload / pagehide）——
  const onVisibilityChange = () => {
    if (doc?.visibilityState === 'hidden') {
      // 先落盘再停采集：flush 是异步的，但 send 已经同步被调用。
      void collector.flushNow();
      stopLoopSampling();
      // hidden ≠ 关闭：切标签页、最小化、锁屏都会走到这里。只记「此刻被隐藏」，
      // **不**落「正常关闭」标记 —— 否则隐藏之后真发生的崩溃在下次开页时会被
      // 判成 recovered = false，崩溃恢复检测静默退化（票 22 / R-04）。
      try {
        heartbeat.markHidden();
      } catch {
        // 静默：心跳是旁路，不能因为标记失败影响 flush。
      }
      return;
    }
    // 回来了：start() 会依据 softHidden 距今的远近区分「切走了又切回来」与
    // 「在 hidden 状态下消失过」，并重新计时。它幂等 —— 已经起着的定时器不会
    // 叠加（heartbeat.ts 里的 `if (!started)`）。
    try {
      heartbeat.start();
    } catch {
      // 同上。
    }
    startLoopSampling();
  };
  doc?.addEventListener('visibilitychange', onVisibilityChange);

  return {
    collector,
    reactErrorHandlers,
    perf,
    heartbeat,
    track,
    autoTrackStats: () => ({ count: autoTrackCount, lastAt: autoTrackLastAt }),
    dispose() {
      win.removeEventListener('error', onWindowError);
      win.removeEventListener('unhandledrejection', onUnhandledRejection);
      doc?.removeEventListener('visibilitychange', onVisibilityChange);
      stopLoopSampling();
      // 慢请求旁路口要置 null：否则 perf 实例被 dispose 后，apiFetch 仍会往
      // 一个已停掉的采集器里塞事件。HTTP 错误口同理。
      setSlowRequestReporter(null);
      setHttpErrorReporter(null);
      perf.dispose();
      heartbeat.dispose();
      // 只还原自己装上去的那个函数：别人中途换过 console.error 就不要覆盖回去。
      if (consoleImpl && consoleImpl.error === onConsoleError) {
        consoleImpl.error = originalConsoleError as TelemetryConsole['error'];
      }
      collector.stop();
    },
  };
}
