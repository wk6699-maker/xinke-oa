import { describe, expect, it, vi } from 'vitest';
import { createFetchTransport, TELEMETRY_ENDPOINT } from '../../../src/services/telemetry/transport';
import type { TelemetryEvent } from '../../../src/services/telemetry/event';

/**
 * 传输层验收点（spec §8 / §29）：
 *   - POST /api/telemetry，请求体是 `{ events }`；
 *   - 用 fetch + keepalive: true，不用 sendBeacon；
 *   - 不等待响应、失败不重试：204 之外的状态一律丢弃这一批。
 */

const sample: TelemetryEvent = {
  kind: 'error',
  at: '2026-01-01T00:00:00.000Z',
  route: '/records',
  message: 'boom',
};

function fakeFetch(status = 204) {
  return vi.fn(async () => new Response(null, { status })) as unknown as typeof fetch & {
    mock: { calls: [string, RequestInit][] };
  };
}

describe('传输层：请求形态', () => {
  it('POST 到 /api/telemetry，带 keepalive 与 JSON 请求体', async () => {
    const fetchImpl = fakeFetch(204);
    const transport = createFetchTransport({ fetchImpl });

    await transport.send([sample]);

    expect(fetchImpl.mock.calls).toHaveLength(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(TELEMETRY_ENDPOINT);
    expect(url).toBe('/api/telemetry');
    expect(init.method).toBe('POST');
    expect(init.keepalive).toBe(true);
    expect(init.credentials).toBe('include');
    expect(JSON.parse(String(init.body))).toEqual({ events: [sample] });
  });

  it('空批次不发请求', async () => {
    const fetchImpl = fakeFetch(204);
    const transport = createFetchTransport({ fetchImpl });
    expect(await transport.send([])).toBe(true);
    expect(fetchImpl.mock.calls).toHaveLength(0);
  });
});

describe('传输层：响应处理', () => {
  it('204 视为成功', async () => {
    const transport = createFetchTransport({ fetchImpl: fakeFetch(204) });
    expect(await transport.send([sample])).toBe(true);
  });

  it('429 不重试，也不抛错', async () => {
    const fetchImpl = fakeFetch(429);
    const transport = createFetchTransport({ fetchImpl });
    expect(await transport.send([sample])).toBe(false);
    // 只发了一次：限流就是限流，重试只会让情况更糟。
    expect(fetchImpl.mock.calls).toHaveLength(1);
  });

  it('网络异常被吞掉，返回 false', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    const transport = createFetchTransport({ fetchImpl });
    await expect(transport.send([sample])).resolves.toBe(false);
  });

  it('endpoint 可覆盖，默认是 /api/telemetry', async () => {
    const fetchImpl = fakeFetch(204);
    const transport = createFetchTransport({ fetchImpl, endpoint: '/custom/telemetry' });
    await transport.send([sample]);
    expect(fetchImpl.mock.calls[0][0]).toBe('/custom/telemetry');
  });
});
