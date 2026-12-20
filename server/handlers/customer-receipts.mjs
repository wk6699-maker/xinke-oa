import { existsSync } from "node:fs";
import { send, sendUnauthorized, readJsonBody } from "../http.mjs";
import { currentSession } from "../session.mjs";
import { attachmentPermission } from "../uploads.mjs";
import { STATE_MAX_BYTES } from "../config.mjs";

function handleCustomerReceipts(req, res, deps) {
  const {
    readState,
    writeState,
    receiveCustomerPaymentWithFunds,
    requireAnyPermission,
    publicPayload,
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
      const command = await readJsonBody(req, STATE_MAX_BYTES);
      for (let attempt = 0; attempt < 20; attempt++) {
        const state = await readState();
        // 票 03：客户回款登记即入账，业务记录与资金分录在同一个 CAS 提交。
        // 历史遗留的待核实/已驳回记录由 receiveCustomerPaymentWithFunds 拒绝，等历史迁移处理。
        const executed = receiveCustomerPaymentWithFunds(state.payload, session.userId, command, requireAnyPermission);
        const attachments = command?.action === 'delete' ? [] : command.payment.attachments;
        if (!executed.replay) {
          for (const attachment of attachments) {
            const pending = pendingUploads.get(attachment.id);
            if (!existsSync(uploadFilePath(attachment.id)) || !((pending?.userId === session.userId && pending.expiresAt > Date.now()) || attachmentPermission(state.payload, session.userId, attachment.id))) throw new Error('附件不存在或无权使用，请重新上传');
          }
        }
        if (executed.replay || await writeState(state.version, executed.payload)) {
          for (const attachment of attachments) pendingUploads.delete(attachment.id);
          send(res, 200, { version: state.version + (executed.replay ? 0 : 1), payload: publicPayload(executed.payload, session.userId), payment: executed.payment, replay: Boolean(executed.replay) });
          return;
        }
      }
      send(res, 409, { error: '数据正在更新，请重试' });
    } catch (error) {
      send(res, error.message === 'FORBIDDEN' ? 403 : error.status || 400, { error: error.message === 'FORBIDDEN' ? '没有登记回款权限' : error.message });
    }
  };
  respond().catch(() => send(res, 400, { error: 'Invalid JSON' }));
}

export { handleCustomerReceipts };
