import { randomUUID } from "node:crypto";
import { send, sendUnauthorized, sendWithHeaders, readJsonBody } from "../http.mjs";
import { currentSession, sessions, sessionCookie } from "../session.mjs";
import { permissionSet, publicUser, requireAnyPermission } from "../access.mjs";

function handleLogout(req, res) {
  const session = currentSession(req);
  if (session) sessions.delete(session.token);
  sendWithHeaders(res, 204, null, { "set-cookie": sessionCookie("", 0) });
}

function handleMe(req, res, deps) {
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  deps.readState()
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
  readJsonBody(req)
    .then(async (body) => {
      try {
        const state = await readState();
        const identifier = String(body.identifier || "")
          .trim()
          .toLowerCase()
          .replace(/\s+/g, "");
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
        if (
          !user ||
          user.status === "停用" ||
          !verifyPassword(password, credential)
        ) {
          send(res, 401, { error: "Invalid credentials" });
          return;
        }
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
          { "set-cookie": sessionCookie(token) },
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

export { handleLogout, handleMe, handleLogin, handleChangePassword, handleResetPassword };
