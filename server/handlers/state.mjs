import { send, sendUnauthorized } from "../http.mjs";
import { currentSession, sessions } from "../session.mjs";
import { permissionSet, publicPayload } from "../access.mjs";

// 版本端点的用户有效性缓存：键为 userId，值为「该用户在哪个版本上验证过」。
// 版本未变时用户资料（角色 / 停用状态）不可能变化，可以直接复用上次结论，
// 不必为了校验用户再把整包 JSON 解析一遍；版本一变就重新读全量校验。
const versionAuthCache = new Map();

function handleStateGet(req, res, deps) {
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  // 纯读入口：走按 version 缓存的读取器。命中拿到的是共享引用，
  // 这里只读（permissionSet / publicPayload 都已实测零副作用），不改它。
  // 既有单测只注入 readState 时回落到它，行为不变。
  const readState = deps.readStateCached || deps.readState;
  readState()
    .then((state) => {
      if (!permissionSet(state.payload, session.userId).user) {
        sessions.delete(session.token);
        sendUnauthorized(res);
        return;
      }
      send(res, 200, { ...state, payload: publicPayload(state.payload, session.userId) });
    })
    .catch((error) => {
      console.error("MySQL read failed:", error.message);
      send(res, 503, { error: "Database unavailable" });
    });
}

function handleStateVersionGet(req, res, deps) {
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  deps.readStateVersion()
    .then(async (meta) => {
      const cached = versionAuthCache.get(session.userId);
      if (cached && cached.version === meta.version) {
        if (!cached.valid) {
          sessions.delete(session.token);
          sendUnauthorized(res);
          return;
        }
        send(res, 200, { version: meta.version, updatedAt: meta.updatedAt });
        return;
      }
      const state = await (deps.readStateCached || deps.readState)();
      const valid = Boolean(permissionSet(state.payload, session.userId).user);
      versionAuthCache.set(session.userId, { version: state.version, valid });
      if (!valid) {
        sessions.delete(session.token);
        sendUnauthorized(res);
        return;
      }
      send(res, 200, { version: state.version, updatedAt: state.updatedAt });
    })
    .catch((error) => {
      console.error("MySQL read failed:", error.message);
      send(res, 503, { error: "Database unavailable" });
    });
}

export { handleStateGet, handleStateVersionGet };
