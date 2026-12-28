import { send, sendUnauthorized } from "../http.mjs";
import { currentSession } from "../session.mjs";
import { requireAnyPermission } from "../access.mjs";

function handleCustomerInvoiceSuppliers(req, res, deps) {
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  if (req.method !== 'GET') {
    send(res, 405, { error: 'Method not allowed' });
    return;
  }
  // 纯读入口：走按 version 缓存的读取器，命中拿到共享引用，这里只读不改。
  // 只注入 readState 的既有单测回落到它，行为不变。
  const readState = deps.readStateCached || deps.readState;
  readState()
    .then((state) => {
      try {
        requireAnyPermission(state.payload, session.userId, ['clients']);
        requireAnyPermission(state.payload, session.userId, ['cost']);
        send(res, 200, (state.payload.supplierEntities || []).map(item => ({ id: item.id, name: item.name, archived: Boolean(item.archived) })));
      } catch (error) {
        send(res, error.message === 'FORBIDDEN' ? 403 : 400, { error: error.message });
      }
    })
    .catch(() => send(res, 503, { error: 'Database unavailable' }));
}

export { handleCustomerInvoiceSuppliers };
