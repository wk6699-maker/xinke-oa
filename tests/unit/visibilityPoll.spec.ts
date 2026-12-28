import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  POLL_INTERVAL_MS,
  startVisibilityPoll,
  type VisibilityDocument,
} from '../../src/services/visibilityPoll';

/**
 * 票 56：轮询按页面可见性暂停与恢复。
 *
 * 这里用假 document（只实现 visibilityState 与 visibilitychange 监听）与
 * 注入的假定时器验证：隐藏时不排定时器、不轮询；切回可见立即补一次并恢复
 * 15 秒节奏；stop 后解绑监听并清掉定时器；没有 document 时按可见处理。
 */

function fakeDocument(initial: string) {
  const listeners = new Set<() => void>();
  const doc: VisibilityDocument = {
    visibilityState: initial,
    addEventListener: (_type, listener) => { listeners.add(listener); },
    removeEventListener: (_type, listener) => { listeners.delete(listener); },
  };
  return {
    doc,
    setVisibility(state: string) {
      doc.visibilityState = state;
      for (const listener of [...listeners]) listener();
    },
    listenerCount: () => listeners.size,
  };
}

function fakeTimers() {
  let next = 1;
  const active = new Map<number, { handler: () => void; ms: number }>();
  return {
    active,
    setIntervalImpl: (handler: () => void, ms: number) => {
      const id = next++;
      active.set(id, { handler, ms });
      return id;
    },
    clearIntervalImpl: (handle: unknown) => { active.delete(handle as number); },
    tick() {
      for (const { handler } of [...active.values()]) handler();
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('startVisibilityPoll', () => {
  it('页面可见时按 15 秒节奏轮询', () => {
    const { doc } = fakeDocument('visible');
    const timers = fakeTimers();
    const poll = vi.fn();
    const stop = startVisibilityPoll({
      poll, doc, setIntervalImpl: timers.setIntervalImpl, clearIntervalImpl: timers.clearIntervalImpl,
    });
    expect(timers.active.size).toBe(1);
    expect([...timers.active.values()][0].ms).toBe(POLL_INTERVAL_MS);
    expect(poll).not.toHaveBeenCalled();
    timers.tick();
    expect(poll).toHaveBeenCalledTimes(1);
    stop();
  });

  it('页面隐藏时不排定时器、不轮询；切回可见立即补一次并恢复节奏', () => {
    const { doc, setVisibility } = fakeDocument('visible');
    const timers = fakeTimers();
    const poll = vi.fn();
    const stop = startVisibilityPoll({
      poll, doc, setIntervalImpl: timers.setIntervalImpl, clearIntervalImpl: timers.clearIntervalImpl,
    });
    setVisibility('hidden');
    expect(timers.active.size).toBe(0);
    timers.tick();
    expect(poll).not.toHaveBeenCalled();
    setVisibility('visible');
    expect(poll).toHaveBeenCalledTimes(1);
    expect(timers.active.size).toBe(1);
    timers.tick();
    expect(poll).toHaveBeenCalledTimes(2);
    stop();
  });

  it('启动时页面已隐藏：不排定时器，可见后立即补一次', () => {
    const { doc, setVisibility } = fakeDocument('hidden');
    const timers = fakeTimers();
    const poll = vi.fn();
    const stop = startVisibilityPoll({
      poll, doc, setIntervalImpl: timers.setIntervalImpl, clearIntervalImpl: timers.clearIntervalImpl,
    });
    expect(timers.active.size).toBe(0);
    expect(poll).not.toHaveBeenCalled();
    setVisibility('visible');
    expect(poll).toHaveBeenCalledTimes(1);
    expect(timers.active.size).toBe(1);
    stop();
  });

  it('stop 后解绑监听、清掉定时器、不再轮询', () => {
    const { doc, setVisibility, listenerCount } = fakeDocument('visible');
    const timers = fakeTimers();
    const poll = vi.fn();
    const stop = startVisibilityPoll({
      poll, doc, setIntervalImpl: timers.setIntervalImpl, clearIntervalImpl: timers.clearIntervalImpl,
    });
    expect(listenerCount()).toBe(1);
    stop();
    expect(listenerCount()).toBe(0);
    expect(timers.active.size).toBe(0);
    setVisibility('hidden');
    setVisibility('visible');
    expect(poll).not.toHaveBeenCalled();
    expect(timers.active.size).toBe(0);
  });

  it('没有 document（SSR / 单测环境）时按可见处理', () => {
    const timers = fakeTimers();
    const poll = vi.fn();
    const stop = startVisibilityPoll({
      poll, doc: null, setIntervalImpl: timers.setIntervalImpl, clearIntervalImpl: timers.clearIntervalImpl,
    });
    expect(timers.active.size).toBe(1);
    timers.tick();
    expect(poll).toHaveBeenCalledTimes(1);
    stop();
  });
});
