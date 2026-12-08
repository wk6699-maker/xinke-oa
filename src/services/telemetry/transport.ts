/**
 * 上报传输：把一批事件 POST 到 `/api/telemetry`。
 *
 * spec §29：用 `fetch` + `keepalive: true`，不用 `navigator.sendBeacon`。
 * sendBeacon 的队列上限同为 64 KiB，但它拿不到响应、不能自定义请求头，
 * 而我们需要读响应来判断是否被限流。
 *
 * 前端不等待响应、失败不重试（spec §8）。这里的返回值只用于让采集层知道
 * 这一批有没有送成，不改变调用方的行为。
 */
import type { TelemetryEvent } from './event';
import type { TelemetryTransport } from './collector';

export const TELEMETRY_ENDPOINT = '/api/telemetry';

export type TelemetryTransportOptions = {
  /** 注入 fetch，装配层传 window.fetch.bind(window)；单测传假实现。 */
  fetchImpl: typeof fetch;
  endpoint?: string;
};

export function createFetchTransport({
  fetchImpl,
  endpoint = TELEMETRY_ENDPOINT,
}: TelemetryTransportOptions): TelemetryTransport {
  return {
    async send(events: TelemetryEvent[]) {
      if (events.length === 0) return true;
      try {
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ events }),
          // 页面正在卸载时普通请求会被浏览器取消，keepalive 让它继续走完。
          keepalive: true,
          credentials: 'include',
        });
        // 204 是成功；其余（含 429）都不重试，直接丢掉这一批。
        return response.status === 204;
      } catch {
        // 网络错误、页面已卸载 —— 静默。遥测不能影响页面，也不能递归上报。
        return false;
      }
    },
  };
}
