/**
 * 前端遥测事件的结构与客户端侧归一化。
 *
 * 契约见 .scratch/runtime-diagnostics/spec.md 第 9 节。这里的截断与白名单
 * 不是「服务端会做所以前端不用做」—— 服务端是最后一道闸，前端先做一遍是为了
 * 别把 64 KB 的请求体预算浪费在一个超长堆栈上。
 */

export type TelemetryKind =
  | 'error'
  | 'rejection'
  | 'longtask'
  | 'slow-request'
  | 'heartbeat'
  | 'crash-recovered'
  | 'user-report';

export const TELEMETRY_KINDS: readonly TelemetryKind[] = [
  'error',
  'rejection',
  'longtask',
  'slow-request',
  'heartbeat',
  'crash-recovered',
  'user-report',
];

/** meta 只允许这四个键（spec §20），与服务端白名单保持一致。 */
export type TelemetryMetaKey = 'component' | 'boundary' | 'attempt' | 'status';

export type TelemetryMeta = Partial<Record<TelemetryMetaKey, string | number | boolean>>;

export type TelemetryEvent = {
  kind: TelemetryKind;
  /** ISO 8601。服务端以自身 recvAt 为准，这里只作参考。 */
  at: string;
  /** 仅 pathname。 */
  route: string;
  message: string;
  stack?: string;
  source?: string;
  durationMs?: number;
  meta?: TelemetryMeta;
};

/** 上报给服务端的行：事件 + 服务端补充的字段（前端看不到 recvAt/reqId）。 */
export type TelemetryRecord = TelemetryEvent & { recvAt?: string; reqId?: string | null };

export const TELEMETRY_LIMITS = {
  route: 200,
  message: 500,
  stack: 8000,
  stackFrames: 20,
  source: 100,
  metaValue: 200,
} as const;

const META_KEYS: readonly TelemetryMetaKey[] = ['component', 'boundary', 'attempt', 'status'];

function clamp(raw: unknown, max: number): string {
  if (typeof raw !== 'string') return '';
  return raw.length <= max ? raw : raw.slice(0, max);
}

/** URL → pathname。完整 URL、带 query/hash 的路径都归一；解析不出来退回 `/`。 */
export function pathnameOnly(raw: unknown): string {
  if (typeof raw !== 'string' || raw === '') return '/';
  try {
    const parsed = new URL(raw, 'http://telemetry.invalid');
    return parsed.pathname || '/';
  } catch {
    return '/';
  }
}

/**
 * 堆栈截断：非帧行（`Error: boom` 之类）整行保留，帧行只留前 20 个。
 * 按行数直接切会把首行算进 20 帧里，实际只留 19 帧。
 */
export function clampStack(raw: unknown): string {
  if (typeof raw !== 'string' || raw === '') return '';
  const headers: string[] = [];
  const frames: string[] = [];
  for (const line of raw.split('\n')) {
    if (!/^\s+at\s/.test(line)) {
      headers.push(line);
      continue;
    }
    if (frames.length < TELEMETRY_LIMITS.stackFrames) frames.push(line);
  }
  const text = [...headers, ...frames].join('\n');
  return text.length <= TELEMETRY_LIMITS.stack ? text : text.slice(0, TELEMETRY_LIMITS.stack);
}

export function clampMeta(raw: unknown): TelemetryMeta | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const meta: TelemetryMeta = {};
  for (const key of META_KEYS) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === 'string') meta[key] = clamp(value, TELEMETRY_LIMITS.metaValue);
    else if (typeof value === 'number' && Number.isFinite(value)) meta[key] = value;
    else if (typeof value === 'boolean') meta[key] = value;
  }
  return Object.keys(meta).length ? meta : undefined;
}

/**
 * 一条事件 → 可直接入队的规范化事件。kind 不合法时返回 null。
 * 时间由调用方注入（采集层不许直接摸 Date.now）。
 */
export function normalizeTelemetryEvent(
  raw: Partial<TelemetryEvent>,
  at: string,
): TelemetryEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  if (!raw.kind || !TELEMETRY_KINDS.includes(raw.kind)) return null;
  const event: TelemetryEvent = {
    kind: raw.kind,
    at,
    route: clamp(pathnameOnly(raw.route), TELEMETRY_LIMITS.route),
    message: clamp(raw.message, TELEMETRY_LIMITS.message),
  };
  const source = clamp(raw.source, TELEMETRY_LIMITS.source);
  if (source) event.source = source;
  const stack = clampStack(raw.stack);
  if (stack) event.stack = stack;
  if (typeof raw.durationMs === 'number' && Number.isFinite(raw.durationMs)) {
    event.durationMs = raw.durationMs;
  }
  const meta = clampMeta(raw.meta);
  if (meta) event.meta = meta;
  return event;
}

/**
 * 去重指纹：`message` + 堆栈首行（spec §22）。
 * 刻意不含 kind —— 同一个异常经 window.onerror 与 React 钩子各报一次时，
 * 应当被认成同一条；否则每个 React 错误都会重复两遍。
 */
export function telemetryFingerprint(event: TelemetryEvent): string {
  const firstStackLine = (event.stack ?? '').split('\n')[0] ?? '';
  return `${event.message ?? ''}\u0000${firstStackLine}`;
}
