// 结构化日志与进程级兜底：只在装配层（server.mjs）外套日志与错误边界，
// 不改变 server/router.mjs 里任何一条路由的内部逻辑。
//
// 日志契约（票 04，见 .scratch/runtime-diagnostics/spec.md 第 6 节）：
//   - 每行一个 JSON 对象（NDJSON），可直接交给 journalctl 与 jq；
//   - 每条日志至少含 level、time、msg 三个字段；
//   - 请求相关日志额外含 reqId、method、url、statusCode、responseTime；
//   - 任何日志行不得含状态载荷全文，需要大小时只记 payloadBytes。
//
// 事件循环延迟监控与崩溃报告的关系：
//   - 延迟日志每 60 秒一条，字段 p50/p99/max（单位毫秒，取自最近一个窗口）；
//   - 崩溃报告由 Node 的 --report-uncaught-exception 生成（见 deploy/systemd/ 与
//     package.json 的 api 脚本），本模块只保证崩溃前最后一行日志落盘（sync 输出）。
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { monitorEventLoopDelay } from "node:perf_hooks";
import pino from "pino";
import pinoHttp from "pino-http";
import { send } from "./http.mjs";

const LOG_LEVELS = new Set([
  "trace",
  "debug",
  "info",
  "warn",
  "error",
  "fatal",
]);
const SILENT = "silent";

const requestContext = new AsyncLocalStorage();

// socket → 当前请求的超时上下文。
// server 的 'timeout' 事件只给 socket，要写 503 就得找回对应的 res 与 reqId。
// 用 WeakMap 而不是挂在 socket 上：连接关闭后条目随 socket 一起被回收，不需要手工清理。
const timeoutContextBySocket = new WeakMap();

function requestPath(req) {
  const raw = typeof req?.url === "string" ? req.url : "/";
  const queryAt = raw.indexOf("?");
  return queryAt === -1 ? raw : raw.slice(0, queryAt);
}

function toNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * 统计响应体字节数，供完成行上的 payloadBytes 使用。
 *
 * 为什么不用 content-length：它由我们（或 Node）在 writeHead 时算，但
 * res.end() 之前的多次 write 与 chunked 响应都不保证有它；而票面要的
 * payloadBytes 是「这次到底发了多少」，直接在写出口累计才准确。
 *
 * 为什么包装 write/end 而不是监听 'finish'：pino-http 在 res 上注册 finish
 * 监听器，回调执行时响应已经写完；只要字节数在写入时累计，读取时（getter）
 * 拿到的就是最终值，不必与监听器顺序赛跑。
 */
function trackResponseBytes(res) {
  let bytes = 0;
  const { write, end } = res;
  res.write = function trackedWrite(chunk, ...rest) {
    bytes += chunkBytes(chunk);
    return write.call(this, chunk, ...rest);
  };
  res.end = function trackedEnd(chunk, ...rest) {
    // res.end(callback) 时第一个参数是函数，不是数据。
    if (typeof chunk !== "function") bytes += chunkBytes(chunk);
    return end.call(this, chunk, ...rest);
  };
  Object.defineProperty(res, "payloadBytes", {
    configurable: true,
    get: () => bytes,
  });
}

function chunkBytes(chunk) {
  if (typeof chunk === "string") return Buffer.byteLength(chunk);
  if (chunk instanceof Uint8Array) return chunk.byteLength;
  return 0;
}

/** 请求体字节数：只有客户端声明了 content-length 才知道，chunked 请求记 null。 */
function requestBytes(req) {
  const declared = Number(req?.headers?.["content-length"]);
  return Number.isFinite(declared) && declared > 0 ? declared : null;
}

/**
 * 从 res 上读累计的响应字节数。
 *
 * 单独包一层是因为 `res.payloadBytes` 是 trackResponseBytes 挂上去的运行时
 * 属性，Node 的 ServerResponse 类型里没有它；直接写 `res.payloadBytes` 会让
 * `tsc -p tsconfig.server.json`（checkJs）报 TS2339，把 gate 卡住。
 * 类型断言写在这里、只写一次，两个 customObject 回调保持可读。
 *
 * @param {import('node:http').ServerResponse} res
 * @returns {number | null}
 */
function responseBytes(res) {
  const tracked = /** @type {{ payloadBytes?: number }} */ (res).payloadBytes;
  return typeof tracked === "number" ? tracked : null;
}

/**
 * LOG_LEVEL 的读取必须发生在 dotenv 装载之后：
 * server.mjs 在启动链里调用 createLogger()，而 ./server/config.mjs 的
 * loadDotEnv() 在其模块求值时执行，因此这里用函数内读取而不是模块级常量，
 * 避免服务器 import 顺序不同导致 .env 里的 LOG_LEVEL 永远读不到。
 */
export function resolveLogLevel(value = process.env.LOG_LEVEL) {
  if (typeof value !== "string") return "info";
  const normalized = value.trim().toLowerCase();
  if (normalized === SILENT || LOG_LEVELS.has(normalized)) return normalized;
  return "info";
}

/**
 * 创建日志器。
 *
 * @param {{ level?: string, stream?: { write: (chunk: string) => boolean } }} [options]
 *   level 覆盖 LOG_LEVEL；stream 只给测试用（生产写 stdout，交给 systemd/journald）。
 */
export function createLogger({ level, stream } = {}) {
  return pino(
    {
      level: resolveLogLevel(level),
      base: undefined,
      timestamp: pino.stdTimeFunctions.epochTime,
      serializers: { err: pino.stdSerializers.err },
    },
    // 崩溃优先：进程异常退出时最后一行必须已经在磁盘/journald 里，
    // 所以接受同步写的代价（本服务日志量不大）。
    stream ?? pino.destination({ dest: 1, sync: true }),
  );
}

/**
 * 请求日志（pino-http）。字段刻意摊平在顶层，便于
 * `journalctl -o cat | jq 'select(.level >= 50)'` 这种运维查询，
 * 不把 method/url 埋在 req.* 里。
 */
/**
 * 完成行上的错误摘要：只留 type 与 message，不留 stack。
 *
 * 原因有二：
 *   1. 状态码 ≥500 时 pino-http 会自己造一个 `failed with status code 500` 的
 *      Error 传进来，它的 stack 全部指向 pino-http/logger.js 内部（实测如此），
 *      对排障零增量，却把每行日志撑到十几行高。
 *   2. handler 真抛错时，带完整 stack 的那一行已经由 failRequest 写出
 *      （event=request_handler_error）。同一份 stack 记两遍只是刷屏。
 *
 * 需要 stack 时按 reqId 取 request_handler_error 那一行即可。
 *
 * @param {unknown} error
 * @returns {{ type: string, message: string } | null}
 */
function errorSummary(error) {
  if (!error) return null;
  const failure = /** @type {{ name?: string, message?: unknown }} */ (error);
  return {
    type: typeof failure.name === "string" ? failure.name : "Error",
    message: typeof failure.message === "string" ? failure.message : String(failure.message),
  };
}

export function createHttpLogger(logger) {
  const middleware = pinoHttp({
    logger,
    genReqId() {
      return randomUUID();
    },
    // 默认 req 序列化会把整个 headers 写进日志（Authorization/Cookie 会泄露），
    // 这里只保留定位请求需要的三个字段。
    serializers: {
      req: (req) => ({
        id: req.id,
        method: req.method,
        url: requestPath(req),
      }),
    },
    customSuccessObject(req, res, { responseTime }) {
      return {
        reqId: req.id,
        method: req.method,
        url: requestPath(req),
        statusCode: res.statusCode,
        responseTime,
        // 票面点名的三个数字：载荷大小只以字节数出现，正文一律不记。
        // durationMs 与 responseTime 同源，两个名字都给是为了让
        // `jq 'select(.durationMs > 1000)'` 这类查询不必知道 pino-http 的字段名。
        durationMs: responseTime,
        payloadBytes: responseBytes(res),
        requestBytes: requestBytes(req),
      };
    },
    customErrorObject(req, res, error, { responseTime }) {
      return {
        reqId: req.id,
        method: req.method,
        url: requestPath(req),
        statusCode: res.statusCode,
        responseTime,
        durationMs: responseTime,
        payloadBytes: responseBytes(res),
        requestBytes: requestBytes(req),
        error: errorSummary(error),
      };
    },
    customSuccessMessage() {
      return "request completed";
    },
    customErrorMessage() {
      return "request failed";
    },
  });
  // 字节统计挂到 res 上。放在 middleware 之前是防御性的：payloadBytes 是个
  // 惰性 getter，pino-http 的 finish 回调又是异步触发的，所以只要在响应写完
  // 之前挂上都读得到（实测把这两行挪到 middleware 之后，用例同样通过）；
  // 但先挂上不依赖那条时序推理，代价为零。返回的包装函数是同一个
  // (req, res) => void 形态，装配层的调用点不用改。
  return function httpLogger(req, res) {
    trackResponseBytes(res);
    return middleware(req, res);
  };
}

/**
 * 请求级兜底：handler 同步抛错时返回 500 且进程继续工作。
 *
 * 这里必须同时覆盖同步与异步两种失败：
 *   - 同步抛错在装配层 try/catch 里被截住；
 *   - handler 返回 rejected Promise 时（router 内部没有 await，返回值的
 *     catch 落在装配层）。
 * 响应体不包含错误详情或载荷：客户端只拿到 internal_error 与 reqId。
 */
export function createRequestBoundary({ handler, httpLogger, log }) {
  return function requestBoundary(req, res) {
    // 不预置 null：这个变量只在 pino-http 挂上之后才有意义，预置值永远不会被读到
    // （eslint 的 no-useless-assignment 也会指出来）。
    let reqId;
    let loggerStarted = false;
    let requestLog = log;
    try {
      if (httpLogger) {
        httpLogger(req, res);
        loggerStarted = true;
      }
      reqId = req.id ?? null;
      if (reqId) {
        // 请求级 logger：child 绑定一次 reqId/method/url，同一个请求写出的
        // 每一行都带同一组字段（不依赖 AsyncLocalStorage 的隐式注入）。
        requestLog = log.child({
          reqId,
          method: req.method,
          url: requestPath(req),
        });
        // 覆盖 pino-http 默认的 req.log/res.log：它们的 child 绑定里有完整 req 序列化，
        // 业务代码直接用 req.log 时不会把 headers 写进日志。
        req.log = requestLog;
        res.log = requestLog;
        requestLog.info({ event: "request_started" }, "request started");
      }
      // 超时处理要用到「这个 socket 上正在进行哪个请求」：server 的 'timeout'
      // 事件只给 socket，拿不到 req/res。在这里登记是唯一一处已经同时握有
      // reqId、method、url 与请求级 logger 的地方。没有 reqId（未挂 httpLogger）
      // 时同样登记：超时该给的 503 与日志不能因为缺一个 id 就消失。
      const socket = res.socket ?? req.socket;
      if (socket) {
        timeoutContextBySocket.set(socket, {
          res,
          reqId,
          method: req.method,
          url: requestPath(req),
          log: requestLog,
        });
        // 请求正常结束就摘掉：keep-alive 连接会被下一个请求复用，
        // 留着旧条目会让「空闲连接上的 timeout」读到已经结束的请求。
        res.once("close", () => {
          timeoutContextBySocket.delete(socket);
        });
      }
      if (reqId && !res.headersSent) {
        try {
          res.setHeader("x-request-id", reqId);
        } catch {
          // 有些 handler 在读完请求前就写了头；这个头只用于排障，失败不致命。
        }
      }
    } catch (error) {
      failRequest(error, req, res, requestLog, loggerStarted);
      return;
    }

    // 把请求上下文交给 AsyncLocalStorage：handler 内部可以零传参拿到 requestLog。
    const context = {
      reqId,
      method: req.method,
      url: requestPath(req),
      req,
      log: requestLog,
    };
    requestContext.run(context, () => {
      let result;
      try {
        result = handler(req, res);
      } catch (error) {
        failRequest(error, req, res, requestLog, loggerStarted);
        return;
      }
      if (result && typeof result.then === "function") {
        result.catch((error) => failRequest(error, req, res, requestLog, loggerStarted));
      }
    });
  };
}

/**
 * 当前请求的上下文（handler 内零传参可用）：返回 { reqId, method, url, log }。
 */
export function currentRequestContext() {
  return requestContext.getStore() ?? null;
}

/**
 * 请求超时：handler 卡住超过 timeoutMs 时由本进程给出 503，而不是一直挂着。
 *
 * 为什么不是 requestTimeout：Node 的 requestTimeout 只约束「接收请求头与请求体」
 * 的时长，请求体读完就停止计时，**完全不管 handler 跑多久**。实测（Node v22.23.5，
 * 本机）：handler 内慢 3000ms + requestTimeout=1000 → 3011ms 后照常 200；
 * 慢 6000ms + requestTimeout=2000 → 6006ms 后照常 200。真正对 handler 时长
 * 生效的是 server.timeout + 'timeout' 事件：handler 慢 8000ms + timeout=1000
 * → 1010ms 后收到 503。
 *
 * requestTimeout 仍然保留在装配层（它防的是慢速请求体这类攻击，是另一回事），
 * 但它不再被当作「释放卡死 handler」的手段。
 *
 * @param {import('node:http').Server} server
 * @param {object} log pino 日志器（兜底用；请求上下文里的 logger 优先）
 * @param {{ timeoutMs?: number }} [options] 缺省读 REQUEST_TIMEOUT_MS，再缺省 55 秒
 */
export function applyRequestTimeout(server, log, { timeoutMs } = {}) {
  const limit = Number(timeoutMs ?? process.env.REQUEST_TIMEOUT_MS) || 55_000;
  server.timeout = limit;
  // 启动时记一条：装配是否真的生效要能从日志里看出来，而不是只能读源码。
  log.info(
    { event: "request_timeout_configured", timeoutMs: limit },
    "request timeout configured",
  );

  server.on("timeout", (socket) => {
    const context = timeoutContextBySocket.get(socket);
    // 拿不到请求上下文（空闲的 keep-alive 连接、或 socket 尚未进入请求处理）：
    // 没有请求可答复，按 Node 的默认语义直接断开。
    if (!context) {
      log.debug(
        { event: "idle_socket_timeout", timeoutMs: limit },
        "idle connection timed out",
      );
      socket.destroy();
      return;
    }

    const { res, reqId, log: requestLog } = context;
    const headersSent = res.headersSent;
    const writableEnded = res.writableEnded;

    requestLog.warn(
      {
        event: "request_timeout",
        timeoutMs: limit,
        // 头已发出时状态码改不了，只能断开连接。日志里记下来，
        // 让排障时能区分「我们给了 503」与「响应写到一半被掐断」。
        headersSent,
      },
      "request timed out",
    );

    if (headersSent || writableEnded) {
      // handler 已经写了一部分响应：不能再改状态码，唯一正确的做法是掐断连接，
      // 避免客户端把半截响应当成完整响应。
      socket.destroy();
      return;
    }

    try {
      res.statusCode = 503;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.setHeader("cache-control", "no-store");
      // connection: close 让客户端知道这条连接到此为止；
      // destroy 放在 end 的回调里，保证字节先发出去再断，否则可能截断响应体。
      res.setHeader("connection", "close");
      res.end(
        JSON.stringify({ error: "request_timeout", reqId: reqId ?? null }),
        () => socket.destroy(),
      );
    } catch {
      socket.destroy();
    }
  });

  return server;
}

function failRequest(error, req, res, log, loggerStarted) {
  const message = error instanceof Error ? error.message : String(error);
  const reqId = req.id ?? null;
  log.error(
    {
      err: error instanceof Error ? error : undefined,
      event: "request_handler_error",
      message,
    },
    "request handler failed",
  );

  if (!loggerStarted) {
    // pino-http 都没挂上时仍然要保证客户端拿到 500，而不是连接悬挂。
    try {
      res.statusCode = 500;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.setHeader("cache-control", "no-store");
      res.end(JSON.stringify({ error: "internal_error", reqId }));
    } catch {
      // headers 已发出：此时唯一正确的做法是把连接掐断，避免半截响应。
    }
    if (res.headersSent && !res.writableEnded) {
      res.destroy();
    }
    return;
  }

  if (res.headersSent) {
    // handler 已经写了一部分响应：500 只能靠断开连接表达，不能改写状态码。
    res.destroy();
    return;
  }

  try {
    send(res, 500, { error: "internal_error", reqId });
  } catch {
    res.destroy();
  }
}

/**
 * Node 的 server 'error' 与 'clientError' 事件把参数标注成 Error，
 * 运行期实际拿到的是带 code / errno / syscall 的系统错误（EADDRINUSE 之类）。
 * 这个转换只放宽类型，不做任何运行期判断。
 *
 * @param {unknown} error
 * @returns {NodeJS.ErrnoException}
 */
function asErrnoError(error) {
  return /** @type {NodeJS.ErrnoException} */ (error);
}

/**
 * 进程级兜底。uncaughtExceptionMonitor 只记录、不吞：
 * Node 在监控器返回后仍按官方推荐的“不恢复、退出”处理异常，
 * --report-uncaught-exception 的崩溃报告也会照常生成。
 *
 * 刻意不注册 process.on('unhandledRejection')：注册监听会抑制 Node
 * 默认的抛异常行为，反而让崩溃报告与“不恢复”失效；未处理的 rejection
 * 最终会以 uncaughtException（origin=unhandledRejection）到达监控器。
 */
/**
 * @param {import('node:http').Server} server
 * @param {object} log pino 日志器
 * @param {{ port?: number }} [options] port 只用于日志字段，便于按端口检索
 */
export function attachProcessErrorHooks(server, log, { port } = {}) {
  process.on("uncaughtExceptionMonitor", (error, origin) => {
    log.fatal(
      { err: error, origin, event: "uncaught_exception" },
      "uncaught exception, process will not recover",
    );
  });

  server.on("clientError", (error, socket) => {
    const failure = asErrnoError(error);
    log.warn(
      {
        err: error,
        event: "client_connection_error",
        code: failure.code,
      },
      "client connection error",
    );
    if (socket && !socket.destroyed) socket.destroy(error);
  });

  server.on("error", (error) => {
    // 启动期不可自愈的错误：端口被占用、没有绑定权限。这一类在 systemd 下会
    // 变成「进程反复重启但端口始终没占上」，所以必须明确非零退出并留下可检索的行。
    const failure = asErrnoError(error);
    const listenFailure =
      failure.code === "EADDRINUSE" || failure.code === "EACCES";
    log[listenFailure ? "fatal" : "error"](
      {
        // 端口冲突的堆栈只指向 node:net 内部，对排障没有增量信息，
        // 反而把 journalctl 刷满；保留 code/port 与原始 message 就够定位。
        ...(listenFailure ? {} : { err: error }),
        message: failure.message,
        event: listenFailure ? "listen_port_in_use" : "server_error",
        code: failure.code,
        port,
      },
      listenFailure ? "listen failed: port already in use" : "server error",
    );
    // 两类错误都不可自愈：留下日志后退出，交给 systemd 的重启上限兜底。
    process.exit(1);
  });
}

/**
 * 事件循环延迟常驻采样。每 intervalMs 输出一条：
 * p50/p99/max 为最近一个窗口的纳秒值换算成毫秒（保留 3 位小数）。
 * 不用动态开关：232 上实测动态开关读取永远得到 0 或 NaN。
 *
 * resolution 必须是 20ms 而不是默认的 10ms 或更大的 1000ms：
 * libuv 只在采样点落地时记一次「距上次采样过了多久」，resolution 越大，
 * 越容易整段阻塞落在两个采样点之间而完全读不到 —— 本机实测，同样
 * 「每 100ms 阻塞 90ms 连续 2 秒」的负载下，2 秒窗口读数分别是
 * resolution=20 → count=10/p50=270ms、resolution=100 → count=6/p50=270ms、
 * resolution=1000 → count=0/p50=0/max=0（也就是票面要排除的「0 或 NaN」）。
 * 20ms 与 docs/observability-spec.md 的既定取值一致。
 *
 * @param {object} log pino 日志器
 * @param {{ intervalMs?: number, resolution?: number }} [options]
 *   intervalMs 采样窗口（生产默认 60 秒，测试可缩短）；resolution 见上方注释。
 */
export function startEventLoopMonitor(log, { intervalMs, resolution = 20 } = {}) {
  const windowMs = Number(intervalMs ?? process.env.EVENT_LOOP_MONITOR_MS) || 60_000;
  const histogram = monitorEventLoopDelay({ resolution });
  histogram.enable();
  const timer = setInterval(() => {
    const p50 = toNumber(histogram.percentile(50));
    const p99 = toNumber(histogram.percentile(99));
    const max = toNumber(histogram.max);
    log.info(
      {
        event: "event_loop_lag",
        windowMs,
        p50: p50 === null ? null : Number((p50 / 1e6).toFixed(3)),
        p99: p99 === null ? null : Number((p99 / 1e6).toFixed(3)),
        max: max === null ? null : Number((max / 1e6).toFixed(3)),
      },
      "event loop lag sampled",
    );
    histogram.reset();
  }, windowMs);
  timer.unref();
  return {
    stop() {
      clearInterval(timer);
      histogram.disable();
    },
  };
}
