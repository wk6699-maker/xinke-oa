import { existsSync } from "node:fs";
import { send, sendUnauthorized, readJsonBody } from "../http.mjs";
import { currentSession } from "../session.mjs";
import { attachmentPermission } from "../uploads.mjs";
import { STATE_MAX_BYTES } from "../config.mjs";

function handleCostPayments(req, res, deps) {
  const {
    readState,
    writeState,
    savePaidCostWithFunds,
    payCustomerCostsWithFunds,
    requireAnyPermission,
    normalizeIncomingPayload,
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
        // 票 03：成本付款登记即入账；cost 请求是新成本连同首笔付款一次事务保存。
        const executed = command.cost
          ? savePaidCostWithFunds(state.payload, session.userId, command, requireAnyPermission, normalizeIncomingPayload)
          : payCustomerCostsWithFunds(state.payload, session.userId, command, requireAnyPermission);
        if (!executed.replay) {
          for (const attachment of command.attachments || []) {
            const pending = pendingUploads.get(attachment.id);
            if (!existsSync(uploadFilePath(attachment.id)) || !((pending?.userId === session.userId && pending.expiresAt > Date.now()) || attachmentPermission(state.payload, session.userId, attachment.id))) throw new Error('附件不存在或无权使用，请重新上传');
          }
        }
        if (executed.replay || await writeState(state.version, executed.payload)) {
          for (const attachment of command.attachments || []) pendingUploads.delete(attachment.id);
          send(res, 200, { version: state.version + (executed.replay ? 0 : 1), payload: publicPayload(executed.payload, session.userId), costs: executed.costs, replay: Boolean(executed.replay) });
          return;
        }
      }
      send(res, 409, { error: '数据正在更新，请重试' });
    } catch (error) {
      send(res, error.message === 'FORBIDDEN' ? 403 : error.status || 400, { error: error.message === 'FORBIDDEN' ? '没有对应的成本付款操作权限' : error.message });
    }
  };
  respond().catch(() => send(res, 400, { error: 'Invalid JSON' }));
}

export { handleCostPayments };
