import { describe, expect, it } from 'vitest';
import {
  buildErrorEvent,
  componentNameFromStack,
  describeThrown,
  stackOfThrown,
  ERROR_SOURCE_KINDS,
  REACT_BOUNDARIES,
  type ErrorEventContext,
  type ErrorSourceKind,
} from '../../../src/services/telemetry/errorSources';

/**
 * 票 06 第 1 条的落点：四类来源各自能在日志里被区分。
 *
 * 这里断言的是**映射表本身**与归一化后的形状 —— 装配层（install.ts）只负责
 * 把浏览器事件翻译成 ErrorInput，翻译完交给本模块。两件事分开测，装配层
 * 的红不会连累这张表。
 */

const AT = '2026-12-08T10:00:00.000Z';

function context(overrides: Partial<ErrorEventContext> = {}): ErrorEventContext {
  return {
    route: () => '/records',
    at: () => AT,
    ...overrides,
  };
}

describe('来源 → kind/source 映射（票面四行表）', () => {
  const cases: Array<{ source: ErrorSourceKind; kind: string }> = [
    { source: 'errorBoundary', kind: 'error' },
    { source: 'unhandledrejection', kind: 'rejection' },
    { source: 'windowError', kind: 'error' },
    { source: 'consoleError', kind: 'error' },
    // 票 14 加进来的第五类：接口非 2xx。没有自己的 kind，复用 error。
    { source: 'httpError', kind: 'error' },
  ];

  for (const { source, kind } of cases) {
    it(`${source} → kind=${kind}，source 字段就是来源名本身`, () => {
      const event = buildErrorEvent(source, { thrown: new Error('boom') }, context());
      expect(event).not.toBeNull();
      expect(event!.kind).toBe(kind);
      // source 是取值不是前缀：票 05 曾拼成 web/<buildId>/window，
      // 结果同一个构建里区分来源要靠解析字符串。
      expect(event!.source).toBe(source);
      expect(event!.message).toBe('boom');
    });
  }

  it('五类来源两两不同，日志里能只靠 source 区分', () => {
    const sources = (Object.keys(ERROR_SOURCE_KINDS) as ErrorSourceKind[]).map(
      (source) => buildErrorEvent(source, { thrown: new Error('same') }, context())!.source,
    );
    expect(new Set(sources).size).toBe(5);
  });

  it('三个 React 钩子的边界名互不相同', () => {
    expect(REACT_BOUNDARIES.onUncaughtError).toBe('root');
    expect(REACT_BOUNDARIES.onCaughtError).toBe('error-boundary');
    expect(REACT_BOUNDARIES.onRecoverableError).toBe('recoverable');
    expect(new Set(Object.values(REACT_BOUNDARIES)).size).toBe(3);
  });
});

describe('定位维度：route 与 buildId', () => {
  it('route 只留 pathname：/a/../b?x=1 落成 /b', () => {
    const event = buildErrorEvent(
      'windowError',
      { thrown: new Error('x'), route: '/a/../b?x=1' },
      context(),
    );
    expect(event!.route).toBe('/b');
  });

  it('完整 URL 也归一成 pathname，query 与 hash 都不留', () => {
    const event = buildErrorEvent(
      'windowError',
      { thrown: new Error('x'), route: 'https://example.test/ledger?amount=99#top' },
      context(),
    );
    expect(event!.route).toBe('/ledger');
    expect(JSON.stringify(event)).not.toContain('amount');
  });

  it('调用点没给 route 时取 context.route()，每次现取', () => {
    let pathname = '/records';
    const ctx = context({ route: () => pathname });
    const first = buildErrorEvent('windowError', { thrown: new Error('a') }, ctx);
    pathname = '/ledger';
    const second = buildErrorEvent('windowError', { thrown: new Error('b') }, ctx);
    expect(first!.route).toBe('/records');
    expect(second!.route).toBe('/ledger');
  });

  it('buildId 是事件的一等字段，不在 meta 里', () => {
    const event = buildErrorEvent(
      'windowError',
      { thrown: new Error('x') },
      context({ buildId: 'index-abc123' }),
    );
    expect(event!.buildId).toBe('index-abc123');
    // 塞进 meta 会被服务端按 spec:20 的白名单丢掉，所以必须在顶层。
    expect(event!.meta).toBeUndefined();
  });

  it('没有 buildId 时记录里不带这个键，不写空串', () => {
    const event = buildErrorEvent('windowError', { thrown: new Error('x') }, context());
    expect('buildId' in event!).toBe(false);
  });

  it('at 由注入的时钟给出，本模块不摸 Date.now', () => {
    const event = buildErrorEvent('windowError', { thrown: new Error('x') }, context());
    expect(event!.at).toBe(AT);
  });
});

describe('截断：message ≤500、stack ≤8000 且只留前 20 帧', () => {
  it('超长 message 截到 500', () => {
    const event = buildErrorEvent(
      'consoleError',
      { message: 'm'.repeat(4000) },
      context(),
    );
    expect(event!.message).toHaveLength(500);
  });

  it('堆栈只留前 20 帧，第 21 帧起不出现', () => {
    const stack = [
      'Error: deep',
      ...Array.from({ length: 60 }, (_, i) => `    at frame${i} (src/a.ts:${i}:1)`),
    ].join('\n');
    const event = buildErrorEvent('windowError', { thrown: { message: 'deep', stack } }, context());
    expect(event!.stack).toContain('frame0');
    expect(event!.stack).toContain('frame19');
    expect(event!.stack).not.toContain('frame20');
  });

  it('超长堆栈整体截到 8000 字符', () => {
    // 每帧都很长，20 帧加起来远超 8000。
    const stack = Array.from(
      { length: 20 },
      (_, i) => `    at frame${i} (src/very/long/path/segment/${'p'.repeat(600)}.ts:${i}:1)`,
    ).join('\n');
    const event = buildErrorEvent('windowError', { thrown: { message: 'big', stack } }, context());
    expect(event!.stack!.length).toBeLessThanOrEqual(8000);
  });
});

describe('meta：白名单外丢弃，不是整条事件被拒', () => {
  it('白名单外的键被丢掉，事件仍然成立', () => {
    // buildErrorEvent 的入参类型本身只收 component/boundary，
    // 这里从「调用点硬塞」的角度验：多给的键不会让事件消失。
    const event = buildErrorEvent(
      'windowError',
      {
        thrown: new Error('x'),
        component: 'RecordsPanel',
        // 下面两个不在 ErrorInput 里，故意绕过类型检查模拟调用点写错。
        ...({ clientName: '深圳某某有限公司', amount: 88000 } as object),
      } as never,
      context(),
    );
    expect(event).not.toBeNull();
    expect(event!.meta).toEqual({ component: 'RecordsPanel' });
    const serialized = JSON.stringify(event);
    expect(serialized).not.toContain('深圳某某有限公司');
    expect(serialized).not.toContain('88000');
  });

  it('component 与 boundary 有值才写，没有就不带 meta', () => {
    const bare = buildErrorEvent('unhandledrejection', { thrown: 'reason' }, context());
    expect(bare!.meta).toBeUndefined();

    const withBoundary = buildErrorEvent(
      'errorBoundary',
      { thrown: new Error('x'), boundary: 'error-boundary', component: 'LedgerPanel' },
      context(),
    );
    expect(withBoundary!.meta).toEqual({ boundary: 'error-boundary', component: 'LedgerPanel' });
  });

  it('空消息的 Error 不会让事件消失，message 退回 Error 名', () => {
    // 兜底：normalizeTelemetryEvent 拒掉时 buildErrorEvent 返回 null，
    // 调用点不必自己判断。空 message 不在被拒之列 —— 一条没消息的错误
    // 仍然是错误，丢掉它就等于丢现场。
    const event = buildErrorEvent('windowError', { thrown: new Error('') }, context());
    expect(event).not.toBeNull();
    expect(event!.message).toBe('Error');
  });
});

describe('原值提取：describeThrown / stackOfThrown / componentNameFromStack', () => {
  it('Error 取 message，空 message 退回 name', () => {
    expect(describeThrown(new Error('boom'))).toBe('boom');
    const named = new Error('');
    named.name = 'TypeError';
    expect(describeThrown(named)).toBe('TypeError');
  });

  it('字符串原样返回', () => {
    expect(describeThrown('plain string reason')).toBe('plain string reason');
  });

  it('对象取 message，没有就 JSON 化', () => {
    expect(describeThrown({ message: 'from object' })).toBe('from object');
    expect(describeThrown({ code: 500 })).toBe('{"code":500}');
  });

  it('循环引用不抛错', () => {
    const looped: Record<string, unknown> = {};
    looped.self = looped;
    expect(() => describeThrown(looped)).not.toThrow();
    expect(describeThrown(looped)).toBe('[object Object]');
  });

  it('数字与 undefined 走 String', () => {
    expect(describeThrown(42)).toBe('42');
    expect(describeThrown(undefined)).toBe('undefined');
  });

  it('stackOfThrown 只认带 stack 的 Error 与对象', () => {
    expect(stackOfThrown(new Error('x'))).toContain('Error: x');
    expect(stackOfThrown({ stack: 'fake stack' })).toBe('fake stack');
    expect(stackOfThrown('no stack')).toBeUndefined();
    expect(stackOfThrown(null)).toBeUndefined();
  });

  it('componentNameFromStack 取首个组件名', () => {
    expect(componentNameFromStack('\n    at RecordsPanel (src/Records.tsx:1:1)')).toBe(
      'RecordsPanel',
    );
    expect(componentNameFromStack('\n    at LedgerPanel\n    at App')).toBe('LedgerPanel');
    expect(componentNameFromStack(undefined)).toBeUndefined();
    expect(componentNameFromStack('')).toBeUndefined();
  });
});
