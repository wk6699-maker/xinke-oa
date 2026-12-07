import { send, sendUnauthorized } from "../http.mjs";
import { currentSession, sessions } from "../session.mjs";
import { permissionSet, publicPayload } from "../access.mjs";

function handleStateGet(req, res, deps) {
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  deps.readState()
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

export { handleStateGet };
