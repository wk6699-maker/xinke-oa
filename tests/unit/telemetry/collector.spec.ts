import { describe, expect, it, vi } from 'vitest';
import type { TelemetryEvent } from '../../../src/services/telemetry/event';
import {
  createTelemetryCollector,
  type TelemetryClock,
  type TelemetryTransport,
} from '../../../src/services/telemetry/collector';

/**
 * 采集层的验收点（票 05）：
 *   - 不直接访问 window/document/Date.now/fetch，全部依赖注入 —— 所以这些用例
 *     能在没有 DOM 的 node 环境里跑，本身就是那条验收的证据；
 *   - 内存队列 + 定时 flush + 页面隐藏立即 flush；
 *   - 单页面生命周期 500 条上限，同指纹 5 分钟去重；
 *   - 采集层自身异常静默吞掉，绝不把主流程拖挂。
 */

function fakeClock(start = 1_700_000_000_000) {
  let current = start;
  const timers: { id: number; at: number; run: () => void }[] = [];
  let nextId = 1;
  const clock: TelemetryClock & {
    advance: (ms: number) => void;
    pending: () => number;
    now: () => number;
  } = {
    now: () => current,
    setTimer: (fn, ms) => {
      const id = nextId++;
      timers.push({ id, at: current + ms, run: fn });
      return id;
    },
    clearTimer: (id) => {
      const index = timers.findIndex((timer) => timer.id === id);
      if (index >= 0) timers.splice(index, 1);
    },
    advance: (ms) => {
      current += ms;
      for (const timer of [...timers].sort((a, b) => a.at - b.at)) {
        if (timer.at > current) continue;
        timers.splice(timers.indexOf(timer), 1);
        timer.run();
      }
    },
    pending: () => timers.length,
  };
  return clock;
}

function fakeTransport() {
  const batches: TelemetryEvent[][] = [];
  const transport: TelemetryTransport & { batches: TelemetryEvent[][] } = {
    batches,
    send: vi.fn(async (events: TelemetryEvent[]) => {
      batches.push(events);
      return true;
    }),
  };
  return transport;
}

const baseEvent = (overrides: Partial<TelemetryEvent> = {}): TelemetryEvent => ({
  kind: 'error',
  at: new Date(1_700_000_000_000).toISOString(),
  route: '/records',
  message: 'boom',
  source: 'window.error',
  ...overrides,
});

describe('采集层：队列与 flush', () => {
  it('事件先进内存队列，到点才批量发出', async () => {
    const clock = fakeClock();
    const transport = fakeTransport();
    const collector = createTelemetryCollector({ clock, transport, flushIntervalMs: 5000 });

    collector.capture(baseEvent());
    // 未到 flush 点：一条都不该发出去（否则「批量」就是假的）。
    expect(transport.batches).toEqual([]);

    clock.advance(5000);
    await collector.flush();
    expect(transport.batches).toHaveLength(1);
    expect(transport.batches[0]).toHaveLength(1);
    expect(transport.batches[0]?.[0]?.message).toBe('boom');
  });

  it('页面隐藏时立即 flush，不等定时器', async () => {
    const clock = fakeClock();
    const transport = fakeTransport();
    const collector = createTelemetryCollector({ clock, transport, flushIntervalMs: 5000 });

    collector.capture(baseEvent({ message: 'before hide' }));
    await collector.flushNow();
    expect(transport.batches).toHaveLength(1);
    expect(transport.batches[0]?.[0]?.message).toBe('before hide');
    // flush 之后定时器不应再重复发同一批。
    clock.advance(5000);
    await collector.flush();
    expect(transport.batches).toHaveLength(1);
  });

  it('空队列 flush 不发请求', async () => {
    const clock = fakeClock();
    const transport = fakeTransport();
    const collector = createTelemetryCollector({ clock, transport, flushIntervalMs: 5000 });
    await collector.flushNow();
    await collector.flush();
    expect(transport.batches).toEqual([]);
  });

  it('发送失败的事件不重试，也不把异常抛给调用方', async () => {
    const clock = fakeClock();
    const transport = fakeTransport();
    transport.send = vi.fn(async () => {
      throw new Error('network down');
    });
    const collector = createTelemetryCollector({ clock, transport, flushIntervalMs: 5000 });

    collector.capture(baseEvent());
    await expect(collector.flushNow()).resolves.toBeUndefined();
    // 失败后队列已清空：遥测不是业务数据，重试只会把故障放大。
    expect(collector.size()).toBe(0);
  });
});

describe('采集层：容量与去重', () => {
  it('单页面生命周期超过 500 条后不再接收', () => {
    const clock = fakeClock();
    const transport = fakeTransport();
    const collector = createTelemetryCollector({ clock, transport, flushIntervalMs: 60_000 });

    for (let index = 0; index < 600; index += 1) {
      collector.capture(baseEvent({ message: `event ${index}` }));
    }
    expect(collector.size()).toBe(500);
    expect(collector.dropped()).toBe(100);
  });

  it('同指纹 5 分钟内只留第一条，超窗后重新放行', () => {
    const clock = fakeClock();
    const transport = fakeTransport();
    // 定时 flush 设得远大于去重窗口，免得定时器把队列清空、让 size 断言变成在测 flush。
    const collectorWithLongFlush = createTelemetryCollector({
      clock,
      transport,
      flushIntervalMs: 3_600_000,
    });
    const repeated = baseEvent({ message: 'same fingerprint' });
    collectorWithLongFlush.capture(repeated);
    collectorWithLongFlush.capture(repeated);
    collectorWithLongFlush.capture(repeated);
    expect(collectorWithLongFlush.size()).toBe(1);
    expect(collectorWithLongFlush.suppressed()).toBe(2);

    // 4 分 59 秒仍在窗口内。
    clock.advance(299_000);
    collectorWithLongFlush.capture(repeated);
    expect(collectorWithLongFlush.size()).toBe(1);

    // 过窗后放行。
    clock.advance(2_000);
    collectorWithLongFlush.capture(repeated);
    expect(collectorWithLongFlush.size()).toBe(2);
  });

  it('指纹按 message + stack 首行算，不看时间与次数', () => {
    const clock = fakeClock();
    const transport = fakeTransport();
    const collector = createTelemetryCollector({ clock, transport, flushIntervalMs: 60_000 });

    collector.capture(baseEvent({ at: '2026-01-01T00:00:00.000Z', stack: 'Error: boom\n    at a.ts:1:1' }));
    // 时间与栈深处的帧都变了，但 message 与 stack 首行相同 —— 同一条错误。
    collector.capture(baseEvent({ at: '2026-06-06T06:06:06.000Z', stack: 'Error: boom\n    at b.ts:9:9' }));
    expect(collector.size()).toBe(1);

    collector.capture(baseEvent({ message: 'different' }));
    expect(collector.size()).toBe(2);
  });
});

describe('采集层：自身异常不拖挂主流程', () => {
  it('transport 同步抛错时 capture/flush 都不抛', async () => {
    const clock = fakeClock();
    const transport = fakeTransport();
    transport.send = vi.fn(() => {
      throw new Error('transport exploded');
    });
    const collector = createTelemetryCollector({ clock, transport, flushIntervalMs: 5000 });

    expect(() => collector.capture(baseEvent())).not.toThrow();
    await expect(collector.flushNow()).resolves.toBeUndefined();
  });

  it('事件字段缺失时仍能构造指纹，不抛错', () => {
    const clock = fakeClock();
    const transport = fakeTransport();
    const collector = createTelemetryCollector({ clock, transport, flushIntervalMs: 60_000 });

    expect(() =>
      collector.capture({ kind: 'error', at: '', route: '', message: '' } as TelemetryEvent),
    ).not.toThrow();
    expect(collector.size()).toBe(1);
  });
});
