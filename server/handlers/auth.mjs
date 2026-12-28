import { randomUUID } from "node:crypto";
import {
  send,
  sendUnauthorized,
  sendWithHeaders,
  readJsonBody,
  clientAddress,
} from "../http.mjs";
import { currentSession, sessions, sessionCookie } from "../session.mjs";
import { permissionSet, publicUser, requireAnyPermission } from "../access.mjs";
import {
  checkLoginAllowed,
  clearLoginFailures,
  createLoginLimiter,
  recordLoginFailure,
} from "../login-rate-limit.mjs";

// 进程内默认限流器。生产只有一个进程、一个实例，行为与放在 server.mjs 里等价；
// 放这里是为了让 handler 不依赖装配方记得传参——漏传就会静默失去限流，而这是
// 一个「没配也没报错」的失败模式。测试要隔离时通过 deps.loginLimiter 注入。
const defaultLoginLimiter = createLoginLimiter();

// 账号不存在时用来「陪跑」一次 scrypt 的固定凭据。
//
// 为什么需要它：verifyPassword 对空凭据第一行就 return false（server/passwords.mjs:11），
// 不跑 scrypt。而真实账号要跑一次 scryptSync。实测（2026-12-08，20 次取平均）：
//   账号不存在   平均 0.001ms
//   账号存在     平均 17.653ms
// 差 4 个数量级，任何网络抖动都掩盖不住。攻击者不用猜密码，测响应时间就能枚举
// 出哪些账号存在——这违背票面第 5 条「不区分用户不存在与密码错误」的意图：
// 响应体一致但响应时间不一致，等于没做。
//
// 这个 hash 是随机生成的、对应一个谁也不用的口令，因此任何输入都不会匹配成功。
// 它的唯一作用是让「账号不存在」这条路径也付出一次等量 scrypt 的代价。
// 不要把它换成一个真实的账号凭据，也不要删——删了时序侧信道就回来了。
const TIMING_EQUALIZER_HASH =
  "scrypt$d90e42c9-a5da-4d14-b1d6-7737a2f2da9f$fe79729ea8619d894b437deaa55c74b1c67a69cf517c846db25bb0a879aff38c6718e33d5fcd8eaadd3b6cd5d21729f5b2d94afe772b9b3f26eac7029ca0cf19";

function handleLogout(req, res) {
  const session = currentSession(req);
  if (session) sessions.delete(session.token);
  // 清 cookie 的 Set-Cookie 必须与下发时属性一致（除 Max-Age），否则浏览器认为
  // 是两个不同的 cookie，旧的那个删不掉。所以这里同样要按协议带上 Secure。
  sendWithHeaders(res, 204, null, { "set-cookie": sessionCookie("", 0, req) });
}

function handleMe(req, res, deps) {
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  // 纯读入口：走按 version 缓存的读取器。命中拿到的是共享引用，
  // 这里只读（permissionSet / publicUser 不改 payload），绝不写它。
  // 注意 handleLogin / handleChangePassword / handleResetPassword 一律继续用
  // deps.readState：它们要拿「自己刚读到的那份」做 CAS 写回，缓存引用不能交给它们。
  const readState = deps.readStateCached || deps.readState;
  readState()
    .then((state) => {
      const { user } = permissionSet(state.payload, session.userId);
      if (!user || user.status === "停用") {
        sessions.delete(session.token);
        sendUnauthorized(res);
        return;
      }
      send(res, 200, { user: publicUser(user) });
    })
    .catch(() => send(res, 503, { error: "Database unavailable" }));
}

function handleLogin(req, res, deps) {
  const { readState, writeState, verifyPassword, passwordHash } = deps;
  const limiters = deps.loginLimiter || defaultLoginLimiter;
  readJsonBody(req)
    .then(async (body) => {
      try {
        const identifier = String(body.identifier || "")
          .trim()
          .toLowerCase()
          .replace(/\s+/g, "");
        const address = clientAddress(req);
        // 限流判定放在读库与校验密码之前。被锁时不该再跑一次 scrypt：那是同步
        // 阻塞调用，单次约 17.8ms，攻击者靠并发就能把事件循环占满——这比撞库
        // 成功更直接的后果是全站拒绝服务。限流挡的是暴破速率，这一行挡的是
        // 「被锁之后还继续付 scrypt 的钱」。
        const verdict = checkLoginAllowed(limiters, {
          address,
          account: identifier,
        });
        if (!verdict.allowed) {
          // 429 与 401 的语义要分清：429 是「你已被限流，等一会儿再来」，
          // 不是「凭据错误」。响应体带秒数，Retry-After 供客户端/代理自动退避。
          sendWithHeaders(
            res,
            429,
            {
              error: `登录尝试过于频繁，请在 ${verdict.retryAfterSeconds} 秒后重试`,
              retryAfterSeconds: verdict.retryAfterSeconds,
            },
            { "retry-after": String(verdict.retryAfterSeconds) },
          );
          return;
        }
        const state = await readState();
        const password = String(body.password || "");
        const user = (state.payload?.users || []).find((item) =>
          [item.username, item.email, item.phone].some(
            (value) =>
              String(value || "")
                .trim()
                .toLowerCase()
                .replace(/\s+/g, "") === identifier,
          ),
        );
        const credential = user?.passwordHash || user?.password || "";
        // verifyPassword 必须无条件执行一次：不能写成
        //   if (!user || ... || !verifyPassword(password, credential))
        // 那样 !user 为真时短路求值会跳过校验，账号不存在就走「不跑 scrypt」的快路径，
        // 响应时间泄露账号是否存在（见上方 TIMING_EQUALIZER_HASH 的实测数据）。
        // credential 为空时用陪跑 hash，让两条路径都付一次 scrypt 的代价。
        const passwordMatches = verifyPassword(
          password,
          credential || TIMING_EQUALIZER_HASH,
        );
        if (!user || user.status === "停用" || !passwordMatches) {
          // 失败一律计数，且不区分「用户不存在」「密码错误」「账号停用」——
          // 对不存在的账号也记，否则响应差异会泄露账号是否存在，攻击者还能
          // 用不存在的账号无限试探而不受限。
          recordLoginFailure(limiters, { address, account: identifier });
          send(res, 401, { error: "Invalid credentials" });
          return;
        }
        // 成功即清零该地址与该账号。共用出口 IP 的内网里，只要有一人登录成功，
        // 这个 IP 的失败计数就归零，不会因隔壁同事手滑五次而全员被锁。
        clearLoginFailures(limiters, { address, account: identifier });
        if (!user.passwordHash) {
          const payload = {
            ...state.payload,
            users: state.payload.users.map((item) =>
              item.id === user.id
                ? {
                    ...item,
                    passwordHash: passwordHash(password),
                    password: undefined,
                  }
                : item,
            ),
          };
          const saved = await writeState(state.version, payload);
          if (saved)
            Object.assign(
              user,
              saved.payload.users.find((item) => item.id === user.id),
            );
        }
        const token = randomUUID();
        sessions.set(token, { userId: user.id, lastActivity: Date.now() });
        sendWithHeaders(
          res,
          200,
          { user: publicUser(user) },
          { "set-cookie": sessionCookie(token, undefined, req) },
        );
      } catch (error) {
        console.error("Login failed:", error?.message || error);
        send(res, 500, { error: "Login unavailable" });
      }
    })
    .catch(() => send(res, 400, { error: "Invalid login payload" }));
}

function handleChangePassword(req, res, deps) {
  const { readState, writeState, passwordHash, validPassword } = deps;
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  readJsonBody(req)
    .then(async (body) => {
      try {
        const password = String(body.password || "");
        if (!validPassword(password)) {
          send(res, 400, { error: "INVALID_PASSWORD" });
          return;
        }
        const state = await readState();
        const { user } = permissionSet(state.payload, session.userId);
        if (!user) {
          sendUnauthorized(res);
          return;
        }
        const payload = {
          ...state.payload,
          users: state.payload.users.map((item) =>
            item.id === user.id
              ? {
                  ...item,
                  passwordHash: passwordHash(password),
                  password: undefined,
                  mustChangePassword: false,
                }
              : item,
          ),
        };
        const saved = await writeState(state.version, payload);
        if (!saved) {
          send(res, 409, { error: "State conflict" });
          return;
        }
        send(res, 200, {
          user: publicUser(
            saved.payload.users.find((item) => item.id === user.id),
          ),
        });
      } catch (error) {
        send(res, error?.message === "FORBIDDEN" ? 403 : 400, {
          error: "Password update failed",
        });
      }
    })
    .catch(() => send(res, 400, { error: "Invalid password payload" }));
}

function handleResetPassword(req, res, userId, deps) {
  const { readState, writeState, passwordHash, validPassword } = deps;
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  readJsonBody(req)
    .then(async (body) => {
      try {
        const password = String(body.password || "");
        if (!validPassword(password)) {
          send(res, 400, { error: "INVALID_PASSWORD" });
          return;
        }
        const state = await readState();
        requireAnyPermission(state.payload, session.userId, ["users"]);
        if (!state.payload.users.some((item) => item.id === userId)) {
          send(res, 404, { error: "User not found" });
          return;
        }
        const payload = {
          ...state.payload,
          users: state.payload.users.map((item) =>
            item.id === userId
              ? {
                  ...item,
                  passwordHash: passwordHash(password),
                  password: undefined,
                  mustChangePassword: true,
                }
              : item,
          ),
        };
        const saved = await writeState(state.version, payload);
        if (!saved) {
          send(res, 409, { error: "State conflict" });
          return;
        }
        send(res, 200, {
          user: publicUser(
            saved.payload.users.find((item) => item.id === userId),
          ),
        });
      } catch (error) {
        send(res, error?.message === "FORBIDDEN" ? 403 : 400, {
          error: "Password reset failed",
        });
      }
    })
    .catch(() => send(res, 400, { error: "Invalid password payload" }));
}

export {
  handleLogout,
  handleMe,
  handleLogin,
  handleChangePassword,
  handleResetPassword,
  TIMING_EQUALIZER_HASH,
};
