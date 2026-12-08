// 前端遥测的落盘端：`POST /api/telemetry` 把浏览器送上来的事件追加进
// `var/telemetry/YYYY-MM-DD.jsonl`，一行一个 JSON 对象。
//
// 契约见 .scratch/runtime-diagnostics/spec.md 第 12–14、17–22 节：
//   - 落点相对仓库根算（config.mjs 的 projectRoot），不写死绝对路径，
//     也不放发布产物目录 —— 发布脚本对 dist/ 做整目录覆盖；
//   - 文件名用服务端本地日期，不用客户端上报的 at；
//   - 追加写，绝不重写既有文件；
//   - 写失败只记一条错误日志，绝不把遥测失败变成前端请求失败。
//
// 客户端上报的字段一律不可信，本模块做二次校验与二次截断：
// 服务端截断不是冗余 —— 前端的截断可能因为版本不一致而缺席。
import { appendFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { projectRoot } from "./config.mjs";
import { currentRequestContext } from "./logging.mjs";
import { clientAddress, readJsonBody, send, sendUnauthorized } from "./http.mjs";
import { currentSession } from "./session.mjs";

/** 单次请求体上限（spec §21）。 */
const TELEMETRY_MAX_BODY_BYTES = 64 * 1024;
/** 单会话每分钟条数上限（spec §21）。 */
const TELEMETRY_LIMIT_PER_MINUTE = 60;
/** 单页面生命周期上限由前端负责；服务端只在单次请求里兜底一个合理批量。 */
const TELEMETRY_MAX_BATCH = 200;

const TELEMETRY_KINDS = new Set([
  "error",
  "rejection",
  "longtask",
  "slow-request",
  "heartbeat",
  "crash-recovered",
  "user-report",
]);

/** meta 只允许这四个键（spec §20）：其余一律丢弃，不做「看起来无害就留」。 */
const TELEMETRY_META_KEYS = new Set(["component", "boundary", "attempt", "status"]);

const LIMITS = {
  route: 200,
  message: 500,
  stack: 8000,
  stackFrames: 20,
  source: 100,
  metaValue: 200,
};

/**
 * 落盘目录：相对仓库根，与 config.mjs 的 projectRoot 同源。
 * 换成绝对常量会让「换个工作目录启动」把日志写到别处。
 */
function telemetryDirectory() {
  return resolve(projectRoot, "var", "telemetry");
}

/** 服务端本地日期戳，YYYY-MM-DD。刻意不用 toISOString：那是 UTC 日期。 */
function dayStamp(date) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * URL → 只留 pathname。客户端可能传完整 URL，也可能传带 query/hash 的路径，
 * 两种都归一成 pathname；解析不出来时退回 `/`，绝不把原串写进文件。
 */
function pathnameOnly(raw) {
  if (typeof raw !== "string" || raw === "") return "/";
  try {
    const parsed = new URL(raw, "http://telemetry.invalid");
    return parsed.pathname || "/";
  } catch {
    return "/";
  }
}

function clampText(raw, max) {
  if (typeof raw !== "string") return "";
  return raw.length <= max ? raw : raw.slice(0, max);
}

/**
 * 堆栈截断：首行（`Error: message` 之类）整行保留，帧行只留前 N 个。
 * 直接按行数切会把首行算进去，20 帧就只剩 19 帧。
 */
function clampStack(raw) {
  if (typeof raw !== "string" || raw === "") return "";
  const frames = [];
  const headers = [];
  for (const line of raw.split("\n")) {
    const isFrame = /^\s+at\s/.test(line);
    if (!isFrame) {
      headers.push(line);
      continue;
    }
    if (frames.length < LIMITS.stackFrames) frames.push(line);
  }
  const text = [...headers, ...frames].join("\n");
  return text.length <= LIMITS.stack ? text : text.slice(0, LIMITS.stack);
}

function clampMeta(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  /** @type {Record<string, string | number | boolean>} */
  const meta = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!TELEMETRY_META_KEYS.has(key)) continue;
    if (typeof value === "string") meta[key] = clampText(value, LIMITS.metaValue);
    else if (typeof value === "number" && Number.isFinite(value)) meta[key] = value;
    else if (typeof value === "boolean") meta[key] = value;
  }
  return Object.keys(meta).length ? meta : undefined;
}

/**
 * 单条事件的二次校验 + 二次截断。
 * 返回 null 表示这条不合法（kind 不在枚举内），整批按 400 拒绝。
 */
function normalizeEvent(raw, recvAt, reqId) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const kind = raw.kind;
  if (typeof kind !== "string" || !TELEMETRY_KINDS.has(kind)) return null;

  const at = typeof raw.at === "string" && raw.at !== "" ? raw.at : recvAt;
  /** @type {Record<string, unknown>} */
  const record = {
    kind,
    at,
    route: clampText(pathnameOnly(raw.route), LIMITS.route),
    message: clampText(raw.message, LIMITS.message),
    // 服务端时钟：判断「什么时候收到的」不能信客户端。
    recvAt,
    reqId,
  };
  // 构建标识：票 06 引入的一等字段，与 source 同宽（100）。票 09 靠它定位
  // 对应的 sourcemap 目录，所以它必须真的落进磁盘，不能只活在前端。
  const buildId = clampText(raw.buildId, 100);
  if (buildId) record.buildId = buildId;
  const source = clampText(raw.source, LIMITS.source);
  if (source) record.source = source;
  const stack = clampStack(raw.stack);
  if (stack) record.stack = stack;
  if (typeof raw.durationMs === "number" && Number.isFinite(raw.durationMs)) {
    record.durationMs = raw.durationMs;
  }
  const meta = clampMeta(raw.meta);
  if (meta) record.meta = meta;
  return record;
}

/**
 * 追加写。所有写请求串行排队：
 * 同一进程里并发 appendFile 对同一文件不保证顺序，队列让文件里的行序与
 * 请求到达顺序一致，排查时「最后一条就是最新一条」才成立。
 */
function createFileTelemetrySink({ directory = telemetryDirectory(), now = () => new Date() } = {}) {
  let queue = Promise.resolve();

  /**
   * @param {Record<string, unknown>[]} records
   * @param {{ log?: { error: (obj: object, msg: string) => void } }} [options]
   */
  function append(records, { log } = {}) {
    const stamp = dayStamp(now());
    const payload = records.map((record) => `${JSON.stringify(record)}\n`).join("");
    const target = resolve(directory, `${stamp}.jsonl`);
    queue = queue.then(async () => {
      try {
        await mkdir(directory, { recursive: true });
        await appendFile(target, payload, "utf8");
      } catch (error) {
        // 遥测写不进去是运维问题，不是用户问题：只留一行日志，请求照常成功。
        log?.error(
          {
            event: "telemetry_write_failed",
            message: error instanceof Error ? error.message : String(error),
            directory,
          },
          "telemetry write failed",
        );
      }
    });
    return queue;
  }

  return { append, directory };
}

/**
 * 固定窗口限流，按事件条数计（不是按请求数）：
 * 一次请求塞 500 条与 500 次请求各塞 1 条，对磁盘的压力是一回事。
 */
function createTelemetryLimiter({
  limit = TELEMETRY_LIMIT_PER_MINUTE,
  windowMs = 60_000,
  now = () => Date.now(),
} = {}) {
  /** @type {Map<string, { count: number, resetAt: number }>} */
  const buckets = new Map();

  function take(key, count) {
    const current = now();
    const bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= current) {
      if (count > limit) {
        buckets.set(key, { count, resetAt: current + windowMs });
        return false;
      }
      buckets.set(key, { count, resetAt: current + windowMs });
      return true;
    }
    if (bucket.count + count > limit) return false;
    bucket.count += count;
    return true;
  }

  function reset() {
    buckets.clear();
  }

  return { take, reset, limit, windowMs };
}

const defaultLimiter = createTelemetryLimiter();
let defaultSink = null;
function sharedSink() {
  if (!defaultSink) defaultSink = createFileTelemetrySink();
  return defaultSink;
}

function sendEmpty(res, status) {
  res.writeHead(status, { ...res.getHeaders(), "cache-control": "no-store" });
  res.end();
}

/**
 * `POST /api/telemetry`。
 *
 * 响应码口径（spec §8）：
 *   204 收下了；400 载荷不合法；401 未登录；413 超过 64 KB；429 超过每分钟条数。
 * 校验顺序是刻意的：先认人（401），再认大小（413）与形状（400），最后才认量（429）。
 * 反过来会让「没登录的人」拿到 429，等于把限流窗口暴露给匿名请求。
 */
async function handleTelemetry(req, res, deps = {}) {
  const session = currentSession(req, res);
  if (!session) {
    // 排空请求体，避免未读数据把 keep-alive 连接卡住。
    req.resume();
    sendUnauthorized(res);
    return;
  }

  let body;
  try {
    body = await readJsonBody(req, TELEMETRY_MAX_BODY_BYTES);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "";
    send(res, reason === "PAYLOAD_TOO_LARGE" ? 413 : 400, {
      error: reason === "PAYLOAD_TOO_LARGE" ? "payload_too_large" : "invalid_payload",
    });
    return;
  }

  const events = body?.events;
  if (!Array.isArray(events) || events.length === 0 || events.length > TELEMETRY_MAX_BATCH) {
    send(res, 400, { error: "invalid_payload" });
    return;
  }

  const limiter = deps.telemetryLimiter ?? defaultLimiter;
  // 限流键用会话 token：同一个浏览器标签页刷新后仍是同一个人，
  // 按 IP 会把同一个办公室的人算成一个。
  if (!limiter.take(session.token, events.length)) {
    send(res, 429, { error: "too_many_requests" });
    return;
  }

  const context = currentRequestContext();
  const reqId = context?.reqId ?? req.id ?? null;
  const recvAt = new Date().toISOString();
  const records = [];
  for (const event of events) {
    const record = normalizeEvent(event, recvAt, reqId);
    if (!record) {
      // 一条不合法就整批拒绝：静默丢弃会让「前端明明发了」变成悬案。
      send(res, 400, { error: "invalid_payload" });
      return;
    }
    records.push(record);
  }

  const sink = deps.telemetrySink ?? sharedSink();
  await sink.append(records, { log: context?.log });
  sendEmpty(res, 204);
}

export {
  TELEMETRY_MAX_BODY_BYTES,
  TELEMETRY_LIMIT_PER_MINUTE,
  TELEMETRY_KINDS,
  TELEMETRY_META_KEYS,
  TELEMETRY_MAX_BATCH,
  telemetryDirectory,
  dayStamp,
  normalizeEvent,
  createFileTelemetrySink,
  createTelemetryLimiter,
  handleTelemetry,
  clientAddress,
};
