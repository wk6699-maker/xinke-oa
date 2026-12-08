const sessions = new Map();
const pendingUploads = new Map();
const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

// 请求是否经 HTTPS 送达。Secure 标记按它条件化，不读环境变量：
// 读 NODE_ENV 之类的开关在生产漏配时会静默降级成「HTTPS 下也不加 Secure」，
// 而按协议判断是「拿不到 https 就真的不加」，漏配在生产立刻表现为登录异常，
// 暴露得早。
//
// 优先看 X-Forwarded-Proto：本仓生产在反向代理之后（nginx 用
// proxy_set_header X-Forwarded-Proto $scheme）。直连客户端可以自己伪造这个头，
// 但那只会让它自己收到的 cookie 被标上 Secure，随后它在 HTTP 下反而用不了这个
// cookie——是自伤，不是提权。所以这里信任该头。不要看到「可伪造」就改成只看
// socket：那会让反代之后的真实 HTTPS 请求被误判成 HTTP，Secure 标记被丢掉。
//
// 多级代理时该头可能写成 "https, http"，最左项是离客户端最近的一跳写入的原始
// 协议，取它。无该头时回落到套接字是否加密（直连 HTTPS 的场景）。
//
// 纯判断函数，对 undefined 保持宽容（被误用时不崩）；决定下发内容的是下面的
// sessionCookie，它在漏传 req 时抛错，严格在那里。
function isSecureRequest(req) {
  const raw = req?.headers?.["x-forwarded-proto"];
  const text = Array.isArray(raw) ? raw.join(",") : raw;
  if (typeof text === "string" && text.trim()) {
    return text.split(",")[0].trim().toLowerCase() === "https";
  }
  return Boolean(req?.socket?.encrypted);
}

// 会话 Cookie。Secure 按请求协议条件化加，不能写死：
// HTTP 下带 Secure 的 cookie 会被浏览器直接丢弃（127.0.0.1 不在豁免之列），
// 登录会变成「返回 200 但 cookie 没落地」，本地开发与 E2E 全部失效。
// 判断依据见上面的 isSecureRequest。
//
// 三个调用点都必须把 req 传进来，一处都不能漏：登录时加了 Secure、续期时不加，
// 浏览器会收到两个属性不同的同名 cookie，行为不可预期。登出时尤其要注意——
// 清 cookie 的 Set-Cookie 必须与下发时属性一致（除 Max-Age），否则旧 cookie 删不掉。
function sessionCookie(
  token,
  maxAge = Math.floor(SESSION_IDLE_TIMEOUT_MS / 1000),
  req,
) {
  // 漏传 req 会让 isSecureRequest 返回 false，静默降级为「HTTPS 下也不加 Secure」，
  // 而 npm run gate 不跑 HTTPS，这个降级在门禁里看不出来。这里显式抛错，让漏传
  // 当场暴露，而不是等到生产环境上有人发现 cookie 少了 Secure。
  // 判断函数（isSecureRequest）对 undefined 保持宽容，使用函数（本函数）严格——
  // 纯判断函数被误用时不该崩，但真正决定下发内容的地方不能有静默兜底。
  if (!req || typeof req !== "object") {
    throw new TypeError(
      "sessionCookie 需要 req 参数：Secure 标记按请求协议决定，漏传会静默丢失",
    );
  }
  const secure = isSecureRequest(req) ? "; Secure" : "";
  return `xinke_session=${token}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

function cleanExpiredSecurityState() {
  const now = Date.now();
  for (const [token, session] of sessions)
    if (session.lastActivity + SESSION_IDLE_TIMEOUT_MS <= now)
      sessions.delete(token);
  for (const [id, upload] of pendingUploads)
    if (upload.expiresAt <= now) pendingUploads.delete(id);
}

function currentSession(req, res) {
  cleanExpiredSecurityState();
  const bearer = String(req.headers.authorization || "").replace(
    /^Bearer\s+/i,
    "",
  );
  const cookieToken =
    String(req.headers.cookie || "")
      .split(/;\s*/)
      .find((value) => value.startsWith("xinke_session="))
      ?.slice("xinke_session=".length) || "";
  const token = bearer || cookieToken;
  const session = token ? sessions.get(token) : undefined;
  if (!session) return null;
  session.lastActivity = Date.now();
  if (res && !res.headersSent)
    res.setHeader("set-cookie", sessionCookie(token, undefined, req));
  return { token, ...session };
}

export {
  sessions,
  pendingUploads,
  SESSION_IDLE_TIMEOUT_MS,
  sessionCookie,
  isSecureRequest,
  cleanExpiredSecurityState,
  currentSession,
};
