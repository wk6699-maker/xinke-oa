import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  apiFetch,
  setHttpErrorReporter,
  type HttpErrorReporter,
} from '../../../src/services/apiClient';
import {
  ERROR_SOURCE_KINDS,
  buildErrorEvent,
  httpErrorMessage,
  type ErrorEventContext,
  type ErrorSourceKind,
} from '../../../src/services/telemetry/errorSources';

/**
 * 票 14：HTTP 错误（500/4xx）进前端遥测。
 *
 * 之前 `apiFetch` 只看耗时 —— 一次 4ms 的 500 既不是「慢请求」也不在任何错误
 * 来源里，于是前端遥测里根本查不到它。这里守三件事：
 *
 *   1. `!response.ok` 一定上报，与耗时无关；
 *   2. 上报里带 status、归一化后的 route，以及后端 `x-request-id` 那个 reqId
 *      （两端唯一的共同关联键）；
 *   3. `httpError` 作为第五个来源进 errorSources 的表，kind 仍是枚举内的 `error`。
 *
 * 计时沿用 `apiClientSlowRequest.spec.ts` 的奇偶替身：每次 `apiFetch` 恰好读
 * 两次 `performance.now()`。这条不变式由本文件同时守住 —— 上报 httpError
 * 不能额外多读一次，否则所有耗时断言都会偏。
 */

function mockDuration(durationMs: number) {
  let call = 0;
  return vi.spyOn(performance, 'now').mockImplementation(() => {
    call += 1;
    return call % 2 === 1 ? 1000 : 1000 + durationMs;
  });
}

function jsonResponse(status: number, headers: Record<string, string> = {}) {
  return new Response('{}', {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

const AT = '2026-12-09T02:00:00.000Z';

function context(overrides: Partial<ErrorEventContext> = {}): ErrorEventContext {
  return {
    route: () => '/dashboard',
    at: () => AT,
    ...overrides,
  };
}

describe('apiFetch 上报 HTTP 错误（票 14 第 1 条）', () => {
  let reporter: ReturnType<typeof vi.fn<HttpErrorReporter>>;

  beforeEach(() => {
    reporter = vi.fn<HttpErrorReporter>();
    setHttpErrorReporter(reporter);
  });

  afterEach(() => {
    setHttpErrorReporter(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('500 上报一次，带 status、route、reqId 与耗时', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(500, { 'x-request-id': 'req-abc-123' })),
    );
    mockDuration(4);

    const response = await apiFetch('/uploads/__t11_500__.png');

    expect(response.status).toBe(500);
    expect(reporter).toHaveBeenCalledTimes(1);
    expect(reporter.mock.calls[0][0]).toEqual({
      route: '/uploads/__t11_500__.png',
      status: 500,
      reqId: 'req-abc-123',
      durationMs: 4,
    });
  });

  it('200 不上报（成功不是错误）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200)));
    mockDuration(10);

    await apiFetch('/api/state');

    expect(reporter).not.toHaveBeenCalled();
  });

  it('4xx 同样上报：404 与 400 都是「请求没成」', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(404)));
    mockDuration(7);

    await apiFetch('/api/nope');

    expect(reporter).toHaveBeenCalledTimes(1);
    expect(reporter.mock.calls[0][0]).toMatchObject({ status: 404, route: '/api/nope' });
  });

  it('没有 x-request-id 响应头时 reqId 是 null，不写空串', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(502)));
    mockDuration(9);

    await apiFetch('/api/gateway');

    expect(reporter.mock.calls[0][0].reqId).toBeNull();
  });

  it('route 只留 pathname：query 里的敏感值不进遥测', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(500)));
    mockDuration(3);

    await apiFetch('/api/clients/C-1024?token=secret#frag');

    const arg = reporter.mock.calls[0][0];
    expect(arg.route).toBe('/api/clients/C-1024');
    expect(JSON.stringify(arg)).not.toContain('secret');
  });

  it('一次请求既慢又失败时两个口各报一次，互不吞并', async () => {
    const slow = vi.fn();
    setHttpErrorReporter(reporter);
    const { setSlowRequestReporter } = await import('../../../src/services/apiClient');
    setSlowRequestReporter(slow);
    try {
      vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(503)));
      mockDuration(3500);

      await apiFetch('/api/heavy');

      expect(reporter).toHaveBeenCalledTimes(1);
      expect(slow).toHaveBeenCalledTimes(1);
    } finally {
      setSlowRequestReporter(null);
    }
  });

  it('上报 httpError 不额外多读 performance.now（耗时不变式）', async () => {
    const spy = mockDuration(2500);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(500)));

    await apiFetch('/api/x');

    // 开始一次 + 结束一次，正好两次；多读一次会让所有耗时断言偏一半。
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('reporter 自身抛错被吞掉，请求结果照常返回', async () => {
    setHttpErrorReporter(() => {
      throw new Error('reporter boom');
    });
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(500)));
    mockDuration(5);

    const response = await apiFetch('/api/x');

    expect(response.status).toBe(500);
  });

  it('未注册 reporter 时 500 不报错', async () => {
    setHttpErrorReporter(null);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(500)));
    mockDuration(6);

    await expect(apiFetch('/api/x')).resolves.toBeInstanceOf(Response);
  });

  it('fetch 本身抛错时不走 httpError（那是网络错误，不是 HTTP 状态）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network down');
      }),
    );
    mockDuration(20);

    await expect(apiFetch('/api/x')).rejects.toThrow('network down');
    expect(reporter).not.toHaveBeenCalled();
  });
});

describe('httpError 作为第五个错误来源（票 14 第 2 条）', () => {
  it('kind 是枚举内的 error，source 是 httpError', () => {
    expect(ERROR_SOURCE_KINDS.httpError).toBe('error');

    const event = buildErrorEvent(
      'httpError',
      { message: httpErrorMessage(500, '/uploads/a.png', 'req-abc'), status: 500 },
      context(),
    );

    expect(event).not.toBeNull();
    expect(event!.kind).toBe('error');
    expect(event!.source).toBe('httpError');
    // route 是「哪一页」：没给就取 context.route()，与其它四类来源同一套语义。
    // 「哪个接口」在 message 里。
    expect(event!.route).toBe('/dashboard');
    expect(event!.message).toBe('HTTP 500 /uploads/a.png (reqId=req-abc)');
  });

  it('status 落在 meta.status（白名单键），不进 message 的重复字段', () => {
    const event = buildErrorEvent(
      'httpError',
      { message: httpErrorMessage(500, '/api/state', null), status: 500 },
      context(),
    );

    expect(event!.meta).toEqual({ status: 500 });
  });

  it('五个来源两两不同，日志里只靠 source 就能区分', () => {
    const sources = (Object.keys(ERROR_SOURCE_KINDS) as ErrorSourceKind[]).map(
      (source) =>
        buildErrorEvent(source, { thrown: new Error('same'), message: 'same' }, context())!.source,
    );
    expect(new Set(sources).size).toBe(5);
  });

  it('message 只带状态码与路由，不带响应体（响应体可能含敏感数据）', () => {
    const message = httpErrorMessage(500, '/api/company-info', 'req-abc');

    expect(message).toBe('HTTP 500 /api/company-info (reqId=req-abc)');
    // 没有 reqId 时不追加括号，不留一个空的关联位。
    expect(httpErrorMessage(502, '/api/x', null)).toBe('HTTP 502 /api/x');
  });
});
