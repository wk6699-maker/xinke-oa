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
    financeApprovalView,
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
  const respond = async () => {
    try {
      if (pathname === '/api/daily-expense-payment' && req.method === 'GET') {
        const state = await readState();
        send(res, 200, dailyExpensePaymentView(state.payload, session.userId, new URL(req.url, 'http://localhost').searchParams.get('id'), permits));
        return;
      }
      if (pathname === '/api/finance-approvals' && req.method === 'GET') {
        const state = await readState();
        send(res, 200, financeApprovalView(state.payload, session.userId, permits));
        return;
      }
      if (pathname === '/api/customer-refunds' && req.method === 'GET') {
        const state = await readState();
        send(res, 200, customerRefundView(state.payload, session.userId));
        return;
      }
      if (pathname === "/api/inventory" && req.method === "GET") {
        const state = await readState();
        send(res, 200, inventoryView(state.payload, session.userId));
        return;
      }
      if (pathname.endsWith("/commands") && req.method === "POST") {
        const command = await readJsonBody(req, STATE_MAX_BYTES);
        let saved = false;
        for (let attempt = 0; attempt < 20; attempt++) {
          const state = await readState();
          const executed = inventoryFundsCommand(state.payload, session.userId, command);
          const paymentAttachments = ['invoice.allocate', 'invoice.updateAllocated'].includes(command.type) ? executed.result.invoice.attachments || [] : command.type === 'invoice.add' ? executed.result.attachments || [] : executed.result.history && executed.result.type
            ? (command.type === 'approval.pay' ? executed.result.payment?.attachments : executed.result.data?.attachments) || []
            : ['supplierPayment.add', 'supplierPayment.attach'].includes(command.type)
              ? executed.result.supplierPayments?.find(payment => payment.id === (command.type === 'supplierPayment.add' ? command.operationId : command.data.paymentId))?.attachments || [] : ['supplierRefund.save', 'refund.save', 'refund.edit', 'dailyExpense.pay', 'dailyExpense.save'].includes(command.type) ? executed.result.attachments || [] : [];
          if (paymentAttachments.length && !executed.replay) {
            for (const attachment of paymentAttachments) {
              const pending = pendingUploads.get(attachment.id);
              if (!existsSync(uploadFilePath(attachment.id)) || !((pending?.userId === session.userId && pending.expiresAt > Date.now()) || attachmentPermission(state.payload, session.userId, attachment.id))) throw new Error('附件不存在或无权使用，请重新上传');
            }
          }
          if (executed.replay || await writeState(state.version, executed.payload)) {
            for (const attachment of paymentAttachments) pendingUploads.delete(attachment.id);
            send(res, 200, { result: redactInventory(executed.result, executed.payload, session.userId), replay: Boolean(executed.replay), approvalRequested: executed.result.type && ['supplierPayment.add', 'refund.save', 'dailyExpense.pay'].includes(command.type) && Boolean(executed.payload.inventory?.financeWorkflow?.enabled) });
            saved = true;
            break;
          }
        }
        if (!saved) send(res, 409, { error: "数据繁忙，请重试" });
        return;
      }
      send(res, 405, { error: "Method not allowed" });
    } catch (error) {
      send(res, error.message === "FORBIDDEN" ? 403 : 400, { error: error.message });
    }
  };
  respond().catch(() => send(res, 503, { error: 'Database unavailable' }));
}

export { handleInventoryRoutes };
