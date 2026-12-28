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
import { appendFile, mkdir, open } from "node:fs/promises";
import { resolve } from "node:path";
import { projectRoot } from "./config.mjs";
import { currentRequestContext } from "./logging.mjs";
import { readJsonBody, send, sendUnauthorized } from "./http.mjs";
import { currentSession, sessions } from "./session.mjs";
import { permissionSet } from "./access.mjs";

/** 单次请求体上限（spec §21）。 */
const TELEMETRY_MAX_BODY_BYTES = 64 * 1024;
/** 单会话每分钟条数上限（spec §21）。 */
const TELEMETRY_LIMIT_PER_MINUTE = 60;
/** 单页面生命周期上限由前端负责；服务端只在单次请求里兜底一个合理批量。 */
const TELEMETRY_MAX_BATCH = 200;
/** `GET /api/telemetry/recent` 的条数口径（spec §10）。 */
const TELEMETRY_RECENT_DEFAULT_LIMIT = 50;
const TELEMETRY_RECENT_MAX_LIMIT = 200;
/**
 * 读尾部时的内存上限。查询端点只服务诊断面板，不该为了看一眼最近 50 条
 * 把 20 MB 的当天文件整个读进堆里。
 */
const TELEMETRY_RECENT_MAX_BYTES = 512 * 1024;
const TELEMETRY_TAIL_CHUNK_BYTES = 64 * 1024;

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
 * 从文件尾部往回读，只取最后 maxLines 条完整行。
 *
 * 为什么不用 readFile：当天的 JSONL 在出事的浏览器上能长到 20 MB 量级，
 * 而诊断面板只想要最近几十条。整读一遍等于「看一眼日志」就要吃掉几十兆堆，
 * 还会把事件循环卡住 —— 恰恰在系统已经不正常的时候。
 *
 * 从尾部按块往回读，读到够数、读到文件头、或撞上内存预算就停。最前面那段
 * 可能是半行（切点落在行中间），直接丢弃：半行 JSON 解析不了，留着只会变成
 * 一条假错误。
 *
 * @param {string} file
 * @param {{ maxLines?: number, maxBytes?: number, chunkBytes?: number }} [options]
 * @returns {Promise<{ lines: string[], lineCount: number, bytesRead: number, truncated: boolean }>}
 */
async function readTailLines(
  file,
  {
    maxLines = TELEMETRY_RECENT_DEFAULT_LIMIT,
    maxBytes = TELEMETRY_RECENT_MAX_BYTES,
    chunkBytes = TELEMETRY_TAIL_CHUNK_BYTES,
  } = {},
) {
  let handle;
  try {
    handle = await open(file, "r");
  } catch {
    // 当天还没有任何事件是常态，不是错误。
    return { lines: [], lineCount: 0, bytesRead: 0, truncated: false };
  }
  try {
    const { size } = await handle.stat();
    if (size === 0) return { lines: [], lineCount: 0, bytesRead: 0, truncated: false };

    let text = "";
    let position = size;
    let bytesRead = 0;
    /** @type {string[]} */
    let lines = [];
    for (;;) {
      if (position === 0) break;
      if (lines.length >= maxLines) break;
      const readSize = Math.min(chunkBytes, position, maxBytes - bytesRead);
      if (readSize <= 0) break;
      position -= readSize;
      const buffer = Buffer.allocUnsafe(readSize);
      const { bytesRead: got } = await handle.read(buffer, 0, readSize, position);
      bytesRead += got;
      // 新读到的块在更靠前的位置，所以拼在前面。
      text = buffer.subarray(0, got).toString("utf8") + text;
      lines = splitTailLines(text, position > 0);
    }

    const lineCount = lines.length;
    const truncated = position > 0 || lineCount > maxLines;
    return {
      lines: lines.slice(-maxLines),
      lineCount,
      bytesRead,
      truncated,
    };
  } finally {
    await handle.close();
  }
}

/**
 * 把尾部读到的文本切成行。文件末尾的换行不算一行；`startsMidFile` 为真时
 * 最前面那段是切点造成的残片，同样丢掉。
 */
function splitTailLines(text, startsMidFile) {
  const parts = text.split("\n");
  if (parts.length && parts[parts.length - 1] === "") parts.pop();
  if (startsMidFile && parts.length) parts.shift();
  return parts;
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

/** 查询响应里每条事件允许出现的键（spec §18 的禁止清单在这里落到代码上）。 */
const TELEMETRY_RECENT_EVENT_KEYS = [
  "kind",
  "at",
  "recvAt",
  "route",
  "message",
  "source",
  "stack",
  "durationMs",
  "meta",
  "reqId",
  // 写入侧 `normalizeEvent` 明确落盘 buildId（票 06 的一等字段）。白名单漏了
  // 它就等于把它挡在查询端点外面：诊断面板的 `build=…` 恒为 undefined，
  // 票 09 靠 buildId 定位 sourcemap 目录的那条路直接断掉。
  "buildId",
];

/**
 * 磁盘上的一行 → 响应里的一条事件。
 *
 * 即便写入端已经过一遍白名单，这里仍然重建对象：查询端点的读的是文件，
 * 而文件可能被旧版本、被手工追加、被别的东西写过。返回给浏览器的每个字段
 * 都必须是本模块主动选出来的，不能是「解析出来什么就给什么」。
 */
function recentEvent(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (typeof raw.kind !== "string" || !TELEMETRY_KINDS.has(raw.kind)) return null;
  /** @type {Record<string, unknown>} */
  const event = {};
  for (const key of TELEMETRY_RECENT_EVENT_KEYS) {
    const value = raw[key];
    if (value === undefined || value === null || value === "") continue;
    if (key === "meta") {
      const meta = clampMeta(value);
      if (meta) event.meta = meta;
      continue;
    }
    if (key === "durationMs") {
      if (typeof value === "number" && Number.isFinite(value)) event.durationMs = value;
      continue;
    }
    if (typeof value === "string") event[key] = value;
  }
  return event;
}

/** `limit` 是给面板用的，不是给调用方做分页的：非法值退回默认，不报错。 */
function recentLimit(raw) {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1) return TELEMETRY_RECENT_DEFAULT_LIMIT;
  return Math.min(Math.floor(parsed), TELEMETRY_RECENT_MAX_LIMIT);
}

/**
 * `GET /api/telemetry/recent?limit=50`（spec §10）。
 *
 * 响应码：200 正常；401 未登录或账号已停用；403 登录了但权限集合不含 `*`；
 * 503 读不到状态（与 /api/state 同口径，不能把「读失败」伪装成「没有事件」）。
 *
 * 只读当天文件：跨天的边界是「现在」这一侧的，昨天的记录该由保留期策略处理
 * （spec §22），不由面板顺手捞回来。
 */
async function handleTelemetryRecent(req, res, deps = {}) {
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }

  let payload;
  try {
    // 纯读入口：走按 version 缓存的读取器（命中拿到共享引用，这里只读不改）。
    // 只注入 readState 的既有单测回落到它，行为不变。
    const state = await (deps.readStateCached || deps.readState)();
    payload = state?.payload;
  } catch (error) {
    const context = currentRequestContext();
    context?.log?.error(
      {
        event: "telemetry_recent_state_failed",
        message: error instanceof Error ? error.message : String(error),
      },
      "telemetry recent: readState failed",
    );
    send(res, 503, { error: "state_unavailable" });
    return;
  }

  const current = permissionSet(payload, session.userId);
  if (!current.user) {
    // 与 handlers/state.mjs 一致：账号没了或被停用，会话不该继续活着。
    sessions.delete(session.token);
    sendUnauthorized(res);
    return;
  }
  // spec §10：只有权限集合含 `*` 的管理员能看。刻意不看具体权限名 ——
  // 遥测里含全站的路径与堆栈，给「某几个业务权限」等于开后门。
  if (!current.permissions.has("*")) {
    send(res, 403, { error: "forbidden" });
    return;
  }

  const limit = recentLimit(new URL(req.url ?? "/", "http://telemetry.invalid").searchParams.get("limit"));
  const directory = deps.telemetryDirectory ?? telemetryDirectory();
  const file = resolve(directory, `${dayStamp(new Date())}.jsonl`);

  let tail;
  try {
    tail = await readTailLines(file, { maxLines: limit });
  } catch (error) {
    const context = currentRequestContext();
    context?.log?.error(
      {
        event: "telemetry_recent_read_failed",
        message: error instanceof Error ? error.message : String(error),
        file,
      },
      "telemetry recent: read failed",
    );
    send(res, 503, { error: "telemetry_unavailable" });
    return;
  }

  /** @type {Record<string, unknown>[]} */
  const events = [];
  for (const line of tail.lines) {
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      // 写到一半的行、被手工改过的行：跳过，别让一条坏行挡住整块面板。
      continue;
    }
    const event = recentEvent(parsed);
    if (event) events.push(event);
  }
  // 文件里是追加序（旧→新），面板要最新在上。
  events.reverse();

  send(res, 200, {
    events,
    serverTime: new Date().toISOString(),
    truncated: tail.truncated,
  });
}

export {
  TELEMETRY_MAX_BODY_BYTES,
  TELEMETRY_LIMIT_PER_MINUTE,
  TELEMETRY_KINDS,
  TELEMETRY_META_KEYS,
  TELEMETRY_MAX_BATCH,
  TELEMETRY_RECENT_DEFAULT_LIMIT,
  TELEMETRY_RECENT_MAX_LIMIT,
  TELEMETRY_RECENT_MAX_BYTES,
  telemetryDirectory,
  readTailLines,
  dayStamp,
  normalizeEvent,
  createFileTelemetrySink,
  createTelemetryLimiter,
  handleTelemetry,
  handleTelemetryRecent,
};
