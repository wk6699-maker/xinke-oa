/**
 * 四类错误来源 → 事件的映射（票 06）。
 *
 * 票 05 的 `install.ts` 把「挂监听」和「造事件」揉在一个文件里，四个来源各写
 * 一遍 `push({...})`。票 06 给每条事件加上 `buildId`、`route`、`meta.component`
 * 这些维度之后，重复的那四段就成了四条会各自走偏的路径：改一处截断忘了另一处，
 * 加一个字段漏掉某个来源。本文件把那四段收成一张表，`install.ts` 只负责挂监听
 * 与调用 —— 新增来源是往表里加一行，不是复制一段。
 *
 * 契约见 .scratch/runtime-diagnostics/issues/06-*.md 的来源表与 spec 第 9、17-20 节：
 *
 * | 来源                  | kind        | source            |
 * |-----------------------|-------------|-------------------|
 * | React 错误边界捕获    | `error`     | `errorBoundary`   |
 * | `unhandledrejection`  | `rejection` | `unhandledrejection` |
 * | window 的 `error`     | `error`     | `windowError`     |
 * | `console.error` 包装  | `error`     | `consoleError`    |
 * | HTTP 非 2xx 响应      | `error`     | `httpError`       |
 *
 * 第五行由票 14 补上：接口 500 既不是「慢请求」（一次 4ms 的 500 根本不到
 * 3 秒阈值），也不属于前四类来源里的任何一类 —— 它是浏览器拿到的**一个响应**，
 * 没有人「抛」过。所以 `apiClient` 在 `!response.ok` 时直接造这条事件。
 *
 * 这里的四个 `source` 是**取值**，不是前缀：票 05 曾把它们拼成 `web/<buildId>/window`
 * 这样的复合串，结果是同一个构建里区分来源要靠解析字符串。`buildId` 现在是事件的
 * 一等字段，`source` 回到只回答「哪类来源」这一个问题。
 */
import { normalizeTelemetryEvent, type TelemetryEvent } from './event';

/** 票面来源表左列，四个值即 `source` 的全部取值。 */
export type ErrorSourceKind =
  | 'errorBoundary'
  | 'unhandledrejection'
  | 'windowError'
  | 'consoleError'
  | 'httpError';

/** 每条来源固定的 `kind`（票面表格中列）。 */
export const ERROR_SOURCE_KINDS: Readonly<Record<ErrorSourceKind, TelemetryEvent['kind']>> = {
  errorBoundary: 'error',
  unhandledrejection: 'rejection',
  windowError: 'error',
  consoleError: 'error',
  httpError: 'error',
};

/**
 * 来源无关的原始输入。
 *
 * `thrown` 是浏览器或 React 交出来的原值（Error、字符串、任意对象都见过），
 * 由本模块统一提取 message/stack —— 调用点不需要各自判断一次。
 */
export type ErrorInput = {
  /** 抛出的原值。`message` 给了就优先用它，没有才从 thrown 提取。 */
  thrown?: unknown;
  /** 显式消息，覆盖从 thrown 提取的结果。 */
  message?: string;
  /** 组件名。errorBoundary 来源由 componentStack 推出，其余来源通常没有。 */
  component?: string;
  /** 边界名，仅 errorBoundary 来源携带。 */
  boundary?: string;
  /** 页面 pathname。调用点给的是完整 location 也行，归一化在 event.ts 里。 */
  route?: string;
  /**
   * HTTP 状态码，仅 httpError 来源携带。
   *
   * 落在 `meta.status` 而不是单独的一等字段：`meta` 白名单里本来就有 `status`
   * （spec §20），而复用一个已允许的键不需要改服务端契约。它同时是
   * `jq 'select(.meta.status == 500)'` 这类查询的抓手。
   */
  status?: number;
  /**
   * 请求耗时，仅 httpError 来源携带。
   *
   * 4ms 的 500 与 4s 的 500 是两种故障（后端立刻拒绝 vs 后端卡死后超时），
   * 只有状态码分不开。`durationMs` 是 `TelemetryEvent` 已有的一等字段，
   * 不需要动 meta 白名单。
   */
  durationMs?: number;
};

/** 事件的定位维度：来源、构建、路由。三者一起才能回答「哪个版本的哪个页面」。 */
export type ErrorEventContext = {
  /** 构建时注入的应用版本标识。缺失时事件不带该字段，不写空串。 */
  buildId?: string;
  /** 当前 pathname 的取值器。每次造事件时现取，不在装配时定死。 */
  route: () => string;
  /** 事件时间，ISO 8601。时钟由调用方注入，本模块不摸 Date.now。 */
  at: () => string;
};

export function describeThrown(value: unknown): string {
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

export function stackOfThrown(value: unknown): string | undefined {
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

/**
 * 一条错误 → 规范化事件；`kind` 或截断后不合法时返回 null。
 *
 * `buildId` 与 `route` 放在事件顶层：前者是构建标识（spec:17 的「应用版本标识」
 * 属于允许字段），后者是 spec:9 定义的一等字段。都不进 `meta` —— `meta` 受白名单
 * 限制，塞进去会被服务端按 spec:20 丢掉。
 */
export function buildErrorEvent(
  source: ErrorSourceKind,
  input: ErrorInput,
  context: ErrorEventContext,
): TelemetryEvent | null {
  const message = input.message ?? describeThrown(input.thrown);
  const meta: NonNullable<TelemetryEvent['meta']> = {};
  if (input.component) meta.component = input.component;
  if (input.boundary) meta.boundary = input.boundary;
  // status 只对 httpError 有意义；其他来源即便误传也不写，免得 meta 里多一个
  // 与来源无关的键让下游判读分不清。
  if (source === 'httpError' && typeof input.status === 'number') meta.status = input.status;

  const raw: Partial<TelemetryEvent> & { buildId?: string } = {
    kind: ERROR_SOURCE_KINDS[source],
    route: input.route ?? context.route(),
    message,
    source,
    stack: stackOfThrown(input.thrown),
  };
  if (typeof input.durationMs === 'number' && Number.isFinite(input.durationMs)) {
    raw.durationMs = input.durationMs;
  }
  if (Object.keys(meta).length) raw.meta = meta;

  const event = normalizeTelemetryEvent(raw, context.at());
  if (!event) return null;
  // buildId 不在 TelemetryEvent 的类型里（event.ts 是票 05 定型的、不在本票
  // inScope），所以在归一化之后挂上去。它是一等字段，不进 meta。
  const buildId = context.buildId;
  if (buildId) return { ...event, buildId } as TelemetryEvent & { buildId: string };
  return event;
}

/** 带 `buildId` 的事件形状。与 `TelemetryEvent` 的差别只有这一个字段。 */
export type ErrorEvent = TelemetryEvent & { buildId?: string };

/**
 * HTTP 错误的 `message`。
 *
 * 只拼状态码、路由与 reqId 三样，**不读响应体**：500 的响应体可能是
 * `{"error":"internal_error","reqId":...}`，也可能是某些中间件回显的请求片段，
 * 前者没有信息量、后者可能把用户数据写进日志。要细节就按 reqId 去后端日志取。
 *
 * 没有 reqId 时不追加空括号 —— 空的关联位会让读者以为「有 id 但丢了」。
 */
export function httpErrorMessage(status: number, route: string, reqId: string | null): string {
  const head = `HTTP ${status} ${route}`;
  return reqId ? `${head} (reqId=${reqId})` : head;
}

/**
 * React 钩子的 `errorInfo` 只保证有 `componentStack`。
 * 三个钩子映射到同一个来源（`errorBoundary`），边界名区分是哪一种降级。
 */
export const REACT_BOUNDARIES = {
  onUncaughtError: 'root',
  onCaughtError: 'error-boundary',
  onRecoverableError: 'recoverable',
} as const;
