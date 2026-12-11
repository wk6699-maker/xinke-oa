import { existsSync } from "node:fs";
import { send, sendUnauthorized, readJsonBody } from "../http.mjs";
import { currentSession } from "../session.mjs";
import { attachmentPermission } from "../uploads.mjs";
import { STATE_MAX_BYTES } from "../config.mjs";
import { backfillLegacyPayrollPayments } from "../payroll-legacy-backfill.mjs";

function handleFundsRoutes(req, res, pathname, deps) {
  const {
    readState,
    writeState,
    fundsTransfersView,
    fundsLedgerView,
    fundsHistoryView,
    fundsAccountsView,
    reconcileFundsHistory,
    revokeFundsReconciliation,
    rejectCustomerReceipt,
    deleteRejectedCustomerReceipt,
    rejectCostPayment,
    rejectSubmittedPayment,
    deleteRejectedPayment,
    correctFundsTransfer,
    transferFunds,
    saveFundsAccount,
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
      if (pathname === '/api/funds/transfers' && req.method === 'GET') {
        const state = await readState();
        send(res, 200, fundsTransfersView(state.payload, session.userId));
        return;
      }
      if (pathname === '/api/funds/ledger' && req.method === 'GET') {
        const state = await readState();
        const query = Object.fromEntries(new URL(req.url, 'http://localhost').searchParams);
        send(res, 200, fundsLedgerView(state.payload, session.userId, query, query.export === 'true' ? 'export' : 'view'));
        return;
      }
      if (pathname === '/api/funds/history' && req.method === 'GET') {
        const state = await readState();
        // 读路径也要归一化，理由与 /api/payroll 同：待核实清单按笔展开工资付款，
        // 老模型记录没有笔级明细就会整条从清单里消失。纯读页面（资金核实）用户可能
        // 永远不触发工资写命令，只靠命令入口归一化，清单就一直是空的。
        // 只改内存副本，不回写状态——归一化落库仍由命令入口负责。
        send(res, 200, fundsHistoryView(backfillLegacyPayrollPayments(state.payload), session.userId));
        return;
      }
      if (pathname === '/api/funds/accounts' && req.method === 'GET') {
        const state = await readState();
        send(res, 200, fundsAccountsView(state.payload, session.userId));
        return;
      }
      if (pathname === '/api/funds/commands' && req.method === 'POST') {
        const command = await readJsonBody(req, STATE_MAX_BYTES);
        for (let attempt = 0; attempt < 20; attempt++) {
          const state = await readState();
          const executed = command?.type === 'funds.reconcile'
            ? reconcileFundsHistory(state.payload, session.userId, command)
            : command?.type === 'funds.reconcile.revoke'
            ? revokeFundsReconciliation(state.payload, session.userId, command)
            : command?.type === 'funds.receipt.reject'
            ? rejectCustomerReceipt(state.payload, session.userId, command)
            : command?.type === 'funds.receipt.delete'
            ? deleteRejectedCustomerReceipt(state.payload, session.userId, command)
            : command?.type === 'funds.cost.reject'
            ? rejectCostPayment(state.payload, session.userId, command)
            : command?.type === 'funds.payment.reject'
            ? rejectSubmittedPayment(state.payload, session.userId, command)
            : command?.type === 'funds.payment.delete'
            ? deleteRejectedPayment(state.payload, session.userId, command)
            : command?.type === 'funds.transfer.correct'
            ? correctFundsTransfer(state.payload, session.userId, command)
            : command?.type === 'funds.transfer'
            ? transferFunds(state.payload, session.userId, command)
            : saveFundsAccount(state.payload, session.userId, command);
          if (!executed.replay && command.type === 'funds.reconcile') {
            for (const attachment of command.verificationAttachments || []) {
              const pending = pendingUploads.get(attachment.id);
              if (!existsSync(uploadFilePath(attachment.id)) || !((pending?.userId === session.userId && pending.expiresAt > Date.now()) || attachmentPermission(state.payload, session.userId, attachment.id))) throw new Error('核实附件不存在或无权使用，请重新上传');
            }
          }
          if (executed.replay || await writeState(state.version, executed.payload, null)) {
            for (const attachment of command.verificationAttachments || []) pendingUploads.delete(attachment.id);
            send(res, 200, { result: executed.result, replay: executed.replay });
            return;
          }
        }
        send(res, 409, { error: '数据正在更新，请重试' });
        return;
      }
      send(res, 405, { error: 'Method not allowed' });
    } catch (error) {
      send(res, error.status || 400, { error: error.message });
    }
  };
  respond().catch(() => send(res, 503, { error: 'Database unavailable' }));
}

export { handleFundsRoutes };
