import { randomUUID } from "node:crypto";
import { send, sendUnauthorized } from "../http.mjs";
import { currentSession } from "../session.mjs";
import { requireAnyPermission } from "../access.mjs";

function handleCompanyInfoPassword(req, res, entryId, deps) {
  const { readState, writeState, decryptCompanyInfoPassword } = deps;
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  readState()
    .then(async (state) => {
      try {
        requireAnyPermission(state.payload, session.userId, ["companyInfoViewPassword"]);
        const entry = (state.payload?.companyInfoEntries || []).find((item) => String(item.id) === entryId);
        if (!entry) {
          send(res, 404, { error: "Company information not found" });
          return;
        }
        const auditLogs = [{ id: `log-${Date.now()}-${randomUUID().slice(0, 6)}`, userId: session.userId, username: session.username || session.name, action: "security", entity: "公司信息密码", entityId: entry.id, summary: `查看公司信息密码：${entry.name}`, createdAt: new Date().toISOString() }, ...(state.payload.auditLogs || [])].slice(0, 1000);
        const saved = await writeState(state.version, { ...state.payload, auditLogs });
        if (!saved) {
          send(res, 409, { error: "State conflict" });
          return;
        }
        send(res, 200, { password: decryptCompanyInfoPassword(entry.password) });
      } catch (error) {
        send(res, error?.message === "FORBIDDEN" ? 403 : 400, {
          error: error?.message === "FORBIDDEN" ? "Forbidden" : "Unable to reveal password",
        });
      }
    })
    .catch(() => send(res, 503, { error: "Database unavailable" }));
}

export { handleCompanyInfoPassword };
