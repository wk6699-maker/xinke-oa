/**
 * API 请求客户端：统一带同源凭据的 fetch 封装，401 时广播登录失效事件供上层处理。
 *
 * 两条上报旁路，都只在这里「量」、不在这里「发」：
 *
 *   - 慢请求（票 07）：超过 3 秒的请求交给 slowRequestReporter；
 *   - HTTP 错误（票 14）：`!response.ok` 的响应交给 httpErrorReporter。
 *
 * 两者分开注册而不是合成一个回调，因为它们回答不同的问题：「慢」是性能信号，
 * 「失败」是可用性信号；一次请求可能同时是两者，合并会让任一方被另一方吞掉。
 *
 * 这里不直接 import 采集实现 —— 由装配层注册，避免基础设施依赖采集模块，
 * 也让本文件在单测里能独立控制上报行为。
 */
import { pathnameOnly } from './telemetry/event';
import { SLOW_REQUEST_THRESHOLD_MS } from './telemetry/perf';

export type SlowRequestReporter = (input: { route: string; durationMs: number }) => void;

/**
 * 一次失败的 HTTP 响应。
 *
 * `reqId` 取自后端回写的 `x-request-id` 响应头：这是前后端日志之间**唯一**
 * 可靠的共同关联键。没有这个头时是 null，不写空串 —— 空串会让「后端没给」
 * 和「后端给了个空值」在日志里长得一样。
 */
export type HttpErrorReport = {
  route: string;
  status: number;
  reqId: string | null;
  durationMs: number;
};

export type HttpErrorReporter = (report: HttpErrorReport) => void;

let slowRequestReporter: SlowRequestReporter | null = null;
let httpErrorReporter: HttpErrorReporter | null = null;

/** 注册慢请求上报口；传 null 取消。由 install.ts 在装配时调用。 */
export const setSlowRequestReporter = (reporter: SlowRequestReporter | null) => {
  slowRequestReporter = reporter;
};

/** 注册 HTTP 错误上报口；传 null 取消。由 install.ts 在装配时调用。 */
export const setHttpErrorReporter = (reporter: HttpErrorReporter | null) => {
  httpErrorReporter = reporter;
};

export const dispatchAuthExpired = () => {
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event("xinke-auth-expired"));
};

export const apiFetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const startedAt = performance.now();
  // response 提到 try 外面：finally 里要读它的 status 与响应头。
  // 不声明成 `let response` + 断言，是因为「fetch 抛错」与「拿到响应」
  // 是两条路，null 就是「没拿到响应」这个事实本身。
  let response: Response | null = null;
  try {
    response = await fetch(input, { ...init, credentials: "include" });
    if (response.status === 401) dispatchAuthExpired();
    return response;
  } finally {
    // 用 finally 而不是 .then：401 分支与抛错分支都要计时，
    // 否则恰恰是最该被看见的失败慢请求反而漏报。
    // 只读一次 performance.now()：两条旁路共用这个耗时，多读一次会让
    // 「这次请求花了多久」变成两个不同的答案。
    const durationMs = performance.now() - startedAt;
    // route 走 pathnameOnly 归一化：query 里可能有 token 之类的敏感值。
    const route = pathnameOnly(String(input));

    // —— 旁路一：HTTP 错误（票 14）——
    // fetch 抛错（断网、DNS 失败）没有 response，不走这里 —— 那不是 HTTP
    // 状态层面的失败，已由 reject 交给调用方。
    if (response && !response.ok && httpErrorReporter) {
      try {
        httpErrorReporter({
          route,
          status: response.status,
          // 后端回写的请求 id：前后端日志唯一的共同关联键。
          reqId: response.headers.get("x-request-id") || null,
          durationMs,
        });
      } catch {
        // 采集旁路自身异常一律吞掉，不能拖挂主流程。
      }
    }

    // —— 旁路二：慢请求（票 07）——
    if (durationMs > SLOW_REQUEST_THRESHOLD_MS && slowRequestReporter) {
      try {
        slowRequestReporter({ route, durationMs });
      } catch {
        // 采集旁路自身异常一律吞掉，不能拖挂主流程。
      }
    }
  }
};
