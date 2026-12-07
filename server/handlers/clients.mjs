import { send, sendUnauthorized, readJsonBody } from "../http.mjs";
import { currentSession } from "../session.mjs";
import { requireAnyPermission, publicPayload } from "../access.mjs";
import { STATE_MAX_BYTES } from "../config.mjs";

function handleDeleteClient(req, res, clientId, deps) {
  const { readState, writeState, deleteCustomer, cleanCustomerFiles, customerCleanupPending } = deps;
  if (req.method !== "POST") {
    send(res, 405, { error: "Method not allowed" });
    return;
  }
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  readJsonBody(req, STATE_MAX_BYTES)
    .then(async (command) => {
      try {
        const state = await readState();
        const executed = deleteCustomer(state, session.userId, clientId, command, requireAnyPermission);
        const saved = executed.replay ? state : await writeState(state.version, executed.payload);
        if (!saved) {
          send(res, 409, { error: "数据已更新，请刷新后重试" });
          return;
        }
        await cleanCustomerFiles();
        const latest = await readState();
        send(res, 200, { ...latest, payload: publicPayload(latest.payload, session.userId), replay: Boolean(executed.replay), result: { ...executed.result, cleanupPending: customerCleanupPending(latest.payload, command.operationId) } });
      } catch (error) {
        if (error.message === "INVALID_JSON" || error instanceof URIError) {
          send(res, 400, { error: "删除请求无效" });
          return;
        }
        if (error.message === "PAYLOAD_TOO_LARGE") {
          send(res, 413, { error: "删除请求过大" });
          return;
        }
        send(res, error.message === "FORBIDDEN" ? 403 : error.status || 503, { error: error.message === "FORBIDDEN" ? "没有删除客户及关联记录的权限" : error.status ? error.message : "客户删除保存失败，请重试" });
      }
    })
    .catch(() => send(res, 400, { error: "删除请求无效" }));
}

export { handleDeleteClient };
