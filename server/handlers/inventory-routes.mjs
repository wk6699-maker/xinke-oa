import { existsSync } from "node:fs";
import { send, sendUnauthorized, readJsonBody } from "../http.mjs";
import { currentSession } from "../session.mjs";
import { attachmentPermission } from "../uploads.mjs";
import { STATE_MAX_BYTES } from "../config.mjs";

function handleInventoryRoutes(req, res, pathname, deps) {
  const {
    readState,
    writeState,
    inventoryView,
    dailyExpensePaymentView,
    customerRefundView,
    inventoryFundsCommand,
    redactInventory,
    permits,
    pendingUploads,
    uploadFilePath,
  } = deps;
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  // GET 分支走按 version 缓存的读取器（命中即共享引用，视图函数实测零副作用）；
  // POST /commands 必须继续用 readState：命令函数里有 `let base = payload` 这类
  // 原地修改分支，拿到缓存引用就会把缓存改脏。
  const readCached = deps.readStateCached || deps.readState;
  const attachmentsOf = (command, executed) => {
    const result = executed.result;
    if (['invoice.allocate', 'invoice.updateAllocated'].includes(command.type)) return result.invoice.attachments || [];
    if (command.type === 'invoice.add') return result.attachments || [];
    if (result.history && result.type) return result.data?.attachments || [];
    if (['supplierPayment.add', 'supplierPayment.attach', 'supplierPayment.edit'].includes(command.type)) {
      const paymentId = command.type === 'supplierPayment.edit' ? command.data.paymentId : command.operationId;
      return result.supplierPayments?.find(payment => payment.id === paymentId)?.attachments || [];
    }
    if (command.type === 'dailyExpense.payment.edit') return command.data?.attachments || [];
    if (['supplierRefund.save', 'supplierRefund.edit', 'refund.save', 'refund.edit', 'dailyExpense.pay', 'dailyExpense.save'].includes(command.type)) {
      if (command.type === 'supplierRefund.edit') return command.data.attachments || [];
      return result.attachments || [];
    }
    return [];
  };
  const respond = async () => {
    try {
      if (pathname === '/api/daily-expense-payment' && req.method === 'GET') {
        const state = await readCached();
        send(res, 200, dailyExpensePaymentView(state.payload, session.userId, new URL(req.url, 'http://localhost').searchParams.get('id'), permits));
        return;
      }
      if (pathname === '/api/customer-refunds' && req.method === 'GET') {
        const state = await readCached();
        send(res, 200, customerRefundView(state.payload, session.userId));
        return;
      }
      if (pathname === "/api/inventory" && req.method === "GET") {
        const state = await readCached();
        send(res, 200, inventoryView(state.payload, session.userId));
        return;
      }
      if (pathname.endsWith("/commands") && req.method === "POST") {
        const command = await readJsonBody(req, STATE_MAX_BYTES);
        let saved = false;
        for (let attempt = 0; attempt < 20; attempt++) {
          const state = await readState();
          const executed = inventoryFundsCommand(state.payload, session.userId, command);
          const paymentAttachments = attachmentsOf(command, executed);
          if (paymentAttachments.length && !executed.replay) {
            for (const attachment of paymentAttachments) {
              const pending = pendingUploads.get(attachment.id);
              if (!existsSync(uploadFilePath(attachment.id)) || !((pending?.userId === session.userId && pending.expiresAt > Date.now()) || attachmentPermission(state.payload, session.userId, attachment.id))) throw new Error('附件不存在或无权使用，请重新上传');
            }
          }
          if (executed.replay || await writeState(state.version, executed.payload)) {
            for (const attachment of paymentAttachments) pendingUploads.delete(attachment.id);
            send(res, 200, { result: redactInventory(executed.result, executed.payload, session.userId), replay: Boolean(executed.replay) });
            saved = true;
            break;
          }
        }
        if (!saved) send(res, 409, { error: "数据繁忙，请重试" });
        return;
      }
      send(res, 405, { error: "Method not allowed" });
    } catch (error) {
      send(res, error.message === "FORBIDDEN" ? 403 : error.status || 400, { error: error.message });
    }
  };
  respond().catch(() => send(res, 503, { error: 'Database unavailable' }));
}

export { handleInventoryRoutes };
