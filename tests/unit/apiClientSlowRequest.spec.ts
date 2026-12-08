import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  apiFetch,
  setSlowRequestReporter,
  type SlowRequestReporter,
} from '../../src/services/apiClient';

/**
 * 慢请求旁路（票 07）。
 *
 * 计时用 `performance.now()` 的序列替身：每次 `apiFetch` 调用恰好读两次
 * （开始一次、finally 一次），所以给一对值就能精确指定这次请求「耗时」。
 * 不引入假时钟库，也不真的等 3 秒。
 */
function mockDuration(durationMs: number) {
  let call = 0;
  return vi.spyOn(performance, 'now').mockImplementation(() => {
    call += 1;
    // 奇数次是开始时间，偶数次是结束时间。
    return call % 2 === 1 ? 1000 : 1000 + durationMs;
  });
}

function okResponse(status = 200) {
  return new Response('{}', { status, headers: { 'content-type': 'application/json' } });
}

describe('apiFetch 慢请求计时（票 07）', () => {
  let reporter: ReturnType<typeof vi.fn<SlowRequestReporter>>;

  beforeEach(() => {
    reporter = vi.fn<SlowRequestReporter>();
    setSlowRequestReporter(reporter);
  });

  afterEach(() => {
    setSlowRequestReporter(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('2999ms 不上报（阈值以下）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => okResponse()));
    mockDuration(2999);

    await apiFetch('/api/x');

    expect(reporter).not.toHaveBeenCalled();
  });

  it('恰好 3000ms 也不上报（严格大于才报）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => okResponse()));
    mockDuration(3000);

    await apiFetch('/api/x');

    expect(reporter).not.toHaveBeenCalled();
  });

  it('3001ms 上报一次，route 已归一化为 pathname', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => okResponse()));
    mockDuration(3001);

    await apiFetch('/api/x?a=1&token=secret');

    expect(reporter).toHaveBeenCalledTimes(1);
    const arg = reporter.mock.calls[0][0];
    expect(arg.route).toBe('/api/x');
    expect(arg.durationMs).toBe(3001);
    // query 里的敏感值绝不能进日志。
    expect(JSON.stringify(arg)).not.toContain('secret');
    expect(JSON.stringify(arg)).not.toContain('a=1');
  });

  it('fetch 抛错时仍然计时并上报（finally 分支）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network down');
      }),
    );
    mockDuration(3200);

    await expect(apiFetch('/api/slow')).rejects.toThrow('network down');

    expect(reporter).toHaveBeenCalledTimes(1);
    expect(reporter.mock.calls[0][0]).toMatchObject({ route: '/api/slow', durationMs: 3200 });
  });

  it('401 时既广播登录失效又照常计时上报', async () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', { dispatchEvent });
    vi.stubGlobal('fetch', vi.fn(async () => okResponse(401)));
    mockDuration(3100);

    const response = await apiFetch('/api/protected');

    expect(response.status).toBe(401);
    expect(dispatchEvent).toHaveBeenCalledTimes(1);
    expect(reporter).toHaveBeenCalledTimes(1);
    expect(reporter.mock.calls[0][0].route).toBe('/api/protected');
  });

  it('未注册 reporter 时超时也不报错', async () => {
    setSlowRequestReporter(null);
    vi.stubGlobal('fetch', vi.fn(async () => okResponse()));
    mockDuration(5000);

    await expect(apiFetch('/api/x')).resolves.toBeInstanceOf(Response);
    expect(reporter).not.toHaveBeenCalled();
  });

  it('reporter 自身抛错被吞掉，不影响请求结果', async () => {
    setSlowRequestReporter(() => {
      throw new Error('reporter boom');
    });
    vi.stubGlobal('fetch', vi.fn(async () => okResponse()));
    mockDuration(4000);

    const response = await apiFetch('/api/x');

    expect(response.status).toBe(200);
  });

  it('仍然带同源凭据', async () => {
    const fetchMock = vi.fn(async () => okResponse());
    vi.stubGlobal('fetch', fetchMock);
    mockDuration(10);

    await apiFetch('/api/x');

    expect(fetchMock).toHaveBeenCalledWith('/api/x', { credentials: 'include' });
  });
});
