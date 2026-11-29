import { send, sendUnauthorized, sendWithHeaders } from "../http.mjs";
import { currentSession, sessions, sessionCookie } from "../session.mjs";
import { permissionSet, publicUser } from "../access.mjs";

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

export { handleLogout, handleMe };
