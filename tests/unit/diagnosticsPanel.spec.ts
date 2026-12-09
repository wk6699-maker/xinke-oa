import { expect, it } from 'vitest';
import {
  DIAGNOSTICS_HEARTBEAT_STALE_MS,
  DIAGNOSTICS_REPORT_EVENT_LIMIT,
  REPORT_COPIED_ONLY,
  REPORT_EXCLUDED,
  REPORT_INCLUDED,
  buildReportText,
  eventHeadline,
  heartbeatStatus,
  recentEventsForReport,
  reportingStatusLine,
  type DiagnosticsEvent,
} from '../../src/components/diagnostics';

/**
 * 票 08「诊断面板与用户上报」的纯逻辑层。
 *
 * 面板本身是视觉件，按票面要求由 Playwright E2E 验（spec:204，不引入
 * jsdom / @testing-library）。这里只测三块不依赖 DOM 的判定：
 * - 「报告一个问题」产出的文本到底包含什么（票面验收：route、buildId、最近 20 条）；
 * - 确认文案对 spec:18 禁止清单的逐条覆盖（票面验收：逐条对上）；
 * - 心跳是否在跳的判定（票面验收：面板要显示心跳状态）。
 */

function event(overrides: Partial<DiagnosticsEvent> = {}): DiagnosticsEvent {
  return {
    kind: 'error',
    at: '2026-12-08T10:00:00.000Z',
    recvAt: '2026-12-08T10:00:01.000Z',
    route: '/financial',
    message: 'Cannot read properties of undefined',
    ...overrides,
  };
}

it('报告文本包含 route、buildId 与最近 20 条日志', () => {
  // 服务端读侧已按时间倒序返回，所以数组第 0 项就是最新一条。
  const events = Array.from({ length: 35 }, (_, index) =>
    event({ message: `boom-${String(index).padStart(2, '0')}`, at: `2026-12-08T10:00:${String(index).padStart(2, '0')}.000Z` }),
  );
  const text = buildReportText({
    description: '我点了保存然后没反应',
    route: '/inventory/products',
    buildId: 'abc1234',
    events,
    reportedAt: '2026-12-08T10:05:00.000Z',
  });

  expect(text).toContain('我点了保存然后没反应');
  expect(text).toContain('/inventory/products');
  expect(text).toContain('abc1234');
  // 只带最近 20 条：数组是倒序，所以是 boom-00…boom-19，boom-20 起不该出现。
  expect(text).toContain('boom-00');
  expect(text).toContain('boom-19');
  expect(text).not.toContain('boom-20');
  expect(text.split('\n').filter((line) => line.includes('boom-'))).toHaveLength(
    DIAGNOSTICS_REPORT_EVENT_LIMIT,
  );
});

it('报告文本只取事件白名单字段，不夹带载荷', () => {
  const text = buildReportText({
    description: '页面白了',
    route: '/clients',
    buildId: 'abc1234',
    reportedAt: '2026-12-08T10:05:00.000Z',
    events: [
      event({
        // 服务端读侧已白名单过一遍，这里再塞几个「万一漏出来」的键：
        // 组装函数必须只挑自己认识的字段，不能把对象整体 JSON 化。
        ...({ cookie: 'session=secret', authorization: 'Bearer t', payload: '{"fee":12345}' } as object),
      }),
    ],
  });

  expect(text).not.toContain('session=secret');
  expect(text).not.toContain('Bearer t');
  expect(text).not.toContain('12345');
});

it('确认文案逐条覆盖 spec:18 的禁止清单', () => {
  const included = REPORT_INCLUDED.join('\n');
  const excluded = REPORT_EXCLUDED.join('\n');
  const copiedOnly = REPORT_COPIED_ONLY.join('\n');

  // 会发给服务器：路径、buildId、用户描述。
  expect(included).toContain('路径');
  expect(included).toContain('构建');
  expect(included).toContain('现象描述');
  // 最近 20 条日志只进复制文本，不随上报重发 —— 说清楚，别让用户以为又多传了一份。
  expect(copiedOnly).toContain('最近 20 条');
  expect(copiedOnly).toContain('不会');
  expect(included).not.toContain('最近 20 条');

  // 不会包含：spec:18 的禁止项一个都不能少。
  for (const phrase of [
    '表单里填的值',
    '页面上的文字内容',
    '网址里的 ? 查询参数和 # 片段',
    '金额、客户名、身份证号、卡号、手机号',
    'Cookie 与 Authorization',
    '用户 ID 与用户名',
    'localStorage 与 sessionStorage',
  ]) {
    expect(excluded).toContain(phrase);
  }
});

it('心跳状态按最近一条心跳的接收时间判定', () => {
  const now = Date.parse('2026-12-08T10:10:00.000Z');
  const alive = heartbeatStatus(
    [
      event({ kind: 'heartbeat', recvAt: '2026-12-08T10:09:40.000Z' }),
      event({ kind: 'error', recvAt: '2026-12-08T10:09:50.000Z' }),
    ],
    now,
  );
  expect(alive).toEqual({ state: 'alive', lastAt: '2026-12-08T10:09:40.000Z' });

  const stale = heartbeatStatus(
    [event({ kind: 'heartbeat', recvAt: '2026-12-08T10:00:00.000Z' })],
    now,
  );
  expect(stale.state).toBe('stale');
  expect(DIAGNOSTICS_HEARTBEAT_STALE_MS).toBe(90_000);

  expect(heartbeatStatus([], now)).toEqual({ state: 'unknown', lastAt: null });
});

it('上报开关状态只有两种真实取值，不编造第三态', () => {
  // 自动采集由装配层常开，面板不能关；用户上报永远需要逐次确认。
  expect(reportingStatusLine({ autoCollect: true })).toContain('开启');
  expect(reportingStatusLine({ autoCollect: true })).toContain('逐次确认');
});

it('事件单行摘要只拼白名单字段', () => {
  expect(
    eventHeadline(event({ kind: 'slow-request', durationMs: 4200, message: 'GET /api/state' })),
  ).toBe('slow-request · GET /api/state · 4200ms');
  expect(eventHeadline(event({ kind: 'error', message: 'boom' }))).toBe('error · boom');
});

it('recentEventsForReport 保留服务端给的倒序，只截前 N 条', () => {
  const events = [event({ message: 'a' }), event({ message: 'b' }), event({ message: 'c' })];
  expect(recentEventsForReport(events).map((item) => item.message)).toEqual(['a', 'b', 'c']);
  expect(recentEventsForReport(events, 2).map((item) => item.message)).toEqual(['a', 'b']);
});
