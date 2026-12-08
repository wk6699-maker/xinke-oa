/**
 * API 请求客户端：统一带同源凭据的 fetch 封装，401 时广播登录失效事件供上层处理。
 *
 * 慢请求旁路（票 07）：超过 3 秒的请求交给注册的 reporter 上报遥测。
 * 这里不直接 import 采集实现 —— 由装配层注册，避免基础设施依赖采集模块，
 * 也让本文件在单测里能独立控制上报行为。
 */
import { pathnameOnly } from './telemetry/event';
import { SLOW_REQUEST_THRESHOLD_MS } from './telemetry/perf';

export type SlowRequestReporter = (input: { route: string; durationMs: number }) => void;

let slowRequestReporter: SlowRequestReporter | null = null;

/** 注册慢请求上报口；传 null 取消。由 install.ts 在装配时调用。 */
export const setSlowRequestReporter = (reporter: SlowRequestReporter | null) => {
  slowRequestReporter = reporter;
};

export const dispatchAuthExpired = () => {
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event("xinke-auth-expired"));
};

export const apiFetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const startedAt = performance.now();
  try {
    const response = await fetch(input, { ...init, credentials: "include" });
    if (response.status === 401) dispatchAuthExpired();
    return response;
  } finally {
    // 用 finally 而不是 .then：401 分支与抛错分支都要计时，
    // 否则恰恰是最该被看见的失败慢请求反而漏报。
    const durationMs = performance.now() - startedAt;
    if (durationMs > SLOW_REQUEST_THRESHOLD_MS && slowRequestReporter) {
      try {
        // route 走 pathnameOnly 归一化：query 里可能有 token 之类的敏感值。
        slowRequestReporter({ route: pathnameOnly(String(input)), durationMs });
      } catch {
        // 采集旁路自身异常一律吞掉，不能拖挂主流程。
      }
    }
  }
};
