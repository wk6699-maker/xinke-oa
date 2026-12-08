/**
 * 诊断面板的纯逻辑层：事件摘要、心跳判定、上报文本组装与确认文案。
 *
 * 为什么单独拆出来：面板是视觉件，按票面（spec:204）由 Playwright E2E 验，
 * 本仓不引入 jsdom / @testing-library。但「上报文本里到底装了什么」是本票最
 * 容易出隐私事故的一处（spec:18 是一张禁止清单），它必须能在 gate 里被断言，
 * 所以把组装逻辑做成不依赖 DOM 的纯函数，面板组件只负责渲染与点击。
 *
 * 一条硬规矩：**这里只挑自己认识的字段重建对象**。服务端读侧已经白名单过一遍
 * （server/telemetry.mjs 的 TELEMETRY_RECENT_EVENT_KEYS），但「上游过滤过」不能
 * 成为下游直接 JSON.stringify 的理由 —— 过滤链任何一环漏了，泄漏就是全量。
 */

/** `GET /api/telemetry/recent` 返回的一条事件（读侧白名单的镜像）。 */
export type DiagnosticsEvent = {
  kind: string;
  at?: string;
  recvAt?: string;
  route?: string;
  message?: string;
  source?: string;
  stack?: string;
  durationMs?: number;
  meta?: Record<string, string | number | boolean>;
  reqId?: string | null;
  /** 票 06 起，构建标识是一等字段（可能不存在：未注入 __BUILD_ID__ 的构建）。 */
  buildId?: string;
};

export type RecentResponse = {
  events: DiagnosticsEvent[];
  serverTime: string;
  truncated: boolean;
};

/** 「报告一个问题」带走的日志条数（票面：最近 20 条）。 */
export const DIAGNOSTICS_REPORT_EVENT_LIMIT = 20;

/**
 * 心跳多久没到就算「不跳了」。
 *
 * 前端存活心跳是 30 秒一次（heartbeat.ts 的 LIVENESS_HEARTBEAT_INTERVAL_MS），
 * 这里留三个周期：一个周期丢包不该在面板上闪成故障，连续三次才算。
 */
export const DIAGNOSTICS_HEARTBEAT_STALE_MS = 90_000;

/** 事件单行摘要：`kind · message · 4200ms`。只拼白名单里的展示字段。 */
export function eventHeadline(event: DiagnosticsEvent): string {
  const parts = [event.kind];
  if (event.message) parts.push(event.message);
  if (typeof event.durationMs === 'number' && Number.isFinite(event.durationMs)) {
    parts.push(`${Math.round(event.durationMs)}ms`);
  }
  return parts.join(' · ');
}

/**
 * 心跳状态：`alive` 在跳、`stale` 停了、`unknown` 今天还没有心跳记录。
 *
 * 判定只看服务端写下的 `recvAt`（服务端时间），不看客户端的 `at` —— 客户端的
 * 时钟本来就不可信，而这台机器的时钟漂移恰恰是「心跳看起来停了」的常见假象。
 */
export function heartbeatStatus(
  events: readonly DiagnosticsEvent[],
  now: number,
): { state: 'alive' | 'stale' | 'unknown'; lastAt: string | null } {
  let lastAt: string | null = null;
  let lastMs = Number.NEGATIVE_INFINITY;
  for (const event of events) {
    if (event.kind !== 'heartbeat') continue;
    const stamp = event.recvAt ?? event.at;
    if (!stamp) continue;
    const ms = Date.parse(stamp);
    if (!Number.isFinite(ms)) continue;
    if (ms > lastMs) {
      lastMs = ms;
      lastAt = stamp;
    }
  }
  if (lastAt === null) return { state: 'unknown', lastAt: null };
  return { state: now - lastMs > DIAGNOSTICS_HEARTBEAT_STALE_MS ? 'stale' : 'alive', lastAt };
}

/**
 * 上报开关状态。本票不提供「关掉自动采集」的开关 —— 自动采集在装配层常开
 * （spec 的落地方式就是常开），面板写一个假的开关只会让用户以为关了。
 * 用户上报则永远是逐次确认，这是票面的硬要求。
 */
export function reportingStatusLine({ autoCollect }: { autoCollect: boolean }): string {
  return autoCollect
    ? '自动采集：开启（错误、心跳与性能事件由系统自动上报）｜用户上报：逐次确认，不点就不发'
    : '自动采集：关闭｜用户上报：逐次确认，不点就不发';
}

/** 服务端已按时间倒序返回，这里只截前 N 条，不重排。 */
export function recentEventsForReport(
  events: readonly DiagnosticsEvent[],
  limit = DIAGNOSTICS_REPORT_EVENT_LIMIT,
): DiagnosticsEvent[] {
  return events.slice(0, Math.max(0, limit));
}

/**
 * 确认文案里「会发给服务器」的一侧。
 *
 * 关键区分：**最近 20 条日志不随这次上报再发一遍** —— 票 05/06/07 已经把错误、
 * 心跳与性能事件落进服务端磁盘了，重复发送只会把同一件事记两遍，还会让
 * 「用户上报」这条事件的体量取决于日志多少。这里发的是用户当场看到的现象，
 * 让它在服务端日志里和已有事件按时间对上（spec:35）。
 */
export const REPORT_INCLUDED = [
  '你在上面写的现象描述（最多 500 字）',
  '当前页面的路径（只有 pathname，不含 ? 查询参数与 # 片段）',
  '当前构建标识（buildId）',
] as const;

/**
 * 确认文案里「只出现在复制文本里、不会自动发送」的一侧。
 * 用户要贴给开发看的就是这段，说清楚它不会被额外上传。
 */
export const REPORT_COPIED_ONLY = [
  '最近 20 条系统日志的文本副本：只写进你复制的那段文字里，点「确认上报」不会把它们再发一遍（服务器本来就在记录）',
] as const;

/**
 * 确认文案里「不会包含」的一侧：逐条对上 spec:18 的禁止清单。
 * 顺序与清单一致，方便复核时一条条数。
 */
export const REPORT_EXCLUDED = [
  '表单里填的值（客户名、金额、卡号等一律不读）',
  '页面上的文字内容（不抓 DOM 文本）',
  '网址里的 ? 查询参数和 # 片段',
  '金额、客户名、身份证号、卡号、手机号',
  'Cookie 与 Authorization 请求头',
  '用户 ID 与用户名',
  'localStorage 与 sessionStorage',
] as const;

export type ReportInput = {
  /** 用户自己写的现象描述。 */
  description: string;
  /** 当前路径（pathname，已由调用方归一）。 */
  route: string;
  /** 当前构建标识；没有注入时是 undefined。 */
  buildId?: string;
  events: readonly DiagnosticsEvent[];
  /** 组装时刻，ISO 8601。 */
  reportedAt: string;
};

/**
 * 组装可复制的上报文本。
 *
 * 格式刻意做成「一行一条、前缀固定」：用户贴进聊天窗口后，读的人能直接
 * 按行扫，不需要解析嵌套结构；同时也让「有没有夹带别的字段」一眼可查。
 */
export function buildReportText({
  description,
  route,
  buildId,
  events,
  reportedAt,
}: ReportInput): string {
  const lines: string[] = [];
  lines.push('=== 昕科OA 问题报告 ===');
  lines.push(`上报时间：${reportedAt}`);
  lines.push(`页面路径：${route}`);
  lines.push(`构建标识：${buildId ?? '（本次构建未注入 buildId）'}`);
  lines.push('');
  lines.push('现象描述：');
  lines.push(description.trim() || '（未填写）');
  lines.push('');
  lines.push(`最近 ${DIAGNOSTICS_REPORT_EVENT_LIMIT} 条系统日志（最新在上）：`);
  const picked = recentEventsForReport(events);
  if (picked.length === 0) {
    lines.push('（今天还没有日志）');
  } else {
    for (const event of picked) {
      lines.push(`- ${formatLogLine(event)}`);
    }
  }
  return lines.join('\n');
}

/**
 * 单条日志行。只拼白名单字段，不 JSON.stringify 整个对象 —— 前者漏不掉，
 * 后者漏不漏取决于上游。
 */
function formatLogLine(event: DiagnosticsEvent): string {
  const parts: string[] = [];
  const stamp = event.recvAt ?? event.at;
  if (stamp) parts.push(stamp);
  parts.push(eventHeadline(event));
  if (event.route) parts.push(event.route);
  if (event.source) parts.push(event.source);
  if (event.buildId) parts.push(`build=${event.buildId}`);
  const meta = formatMeta(event.meta);
  if (meta) parts.push(meta);
  if (event.stack) parts.push(`stack=${firstStackLine(event.stack)}`);
  return parts.join(' ｜ ');
}

/** meta 只展示这四个键（与前后端白名单同源），值截到 60 字。 */
function formatMeta(meta: DiagnosticsEvent['meta']): string {
  if (!meta) return '';
  const parts: string[] = [];
  for (const key of ['component', 'boundary', 'attempt', 'status'] as const) {
    const value = meta[key];
    if (value === undefined || value === null || value === '') continue;
    const text = String(value);
    parts.push(`${key}=${text.length > 60 ? `${text.slice(0, 60)}…` : text}`);
  }
  return parts.join(' ');
}

function firstStackLine(stack: string): string {
  const line = stack.split('\n')[0] ?? '';
  return line.length > 120 ? `${line.slice(0, 120)}…` : line;
}
