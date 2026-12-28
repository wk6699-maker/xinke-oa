import { send, sendUnauthorized, readJsonBody } from "../http.mjs";
import { currentSession } from "../session.mjs";
import { STATE_MAX_BYTES } from "../config.mjs";

function handleFundsRoutes(req, res, pathname, deps) {
  const {
    readState,
    writeState,
    fundsTransfersView,
    fundsLedgerView,
    fundsAccountsView,
    correctFundsTransfer,
    transferFunds,
    saveFundsAccount,
  } = deps;
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  // GET 分支走按 version 缓存的读取器；POST /commands 继续用 readState
  // （命令要基于「自己刚读到的那份」写回，绝不能拿缓存里的共享引用）。
  const readCached = deps.readStateCached || deps.readState;
  const respond = async () => {
    try {
      if (pathname === '/api/funds/transfers' && req.method === 'GET') {
        const state = await readCached();
        send(res, 200, fundsTransfersView(state.payload, session.userId));
        return;
      }
      if (pathname === '/api/funds/ledger' && req.method === 'GET') {
        const state = await readCached();
        const query = Object.fromEntries(new URL(req.url, 'http://localhost').searchParams);
        send(res, 200, fundsLedgerView(state.payload, session.userId, query, query.export === 'true' ? 'export' : 'view'));
        return;
      }
      if (pathname === '/api/funds/accounts' && req.method === 'GET') {
        const state = await readCached();
        send(res, 200, fundsAccountsView(state.payload, session.userId));
        return;
      }
      if (pathname === '/api/funds/commands' && req.method === 'POST') {
        const command = await readJsonBody(req, STATE_MAX_BYTES);
        for (let attempt = 0; attempt < 20; attempt++) {
          const state = await readState();
          // 票 05：核实、驳回、撤销核实入口全部下线，旧的核实类命令编号一律拒绝。
          if (command?.type === 'funds.reconcile' || command?.type === 'funds.reconcile.revoke' || command?.type === 'funds.payment.reject' || command?.type === 'funds.payment.delete' || ['funds.receipt.reject', 'funds.receipt.delete', 'funds.cost.reject'].includes(command?.type)) {
            throw Object.assign(new Error('资金核实已下线，收付款登记后直接入账'), { status: 400 });
          }
          const executed = command?.type === 'funds.transfer.correct'
            ? correctFundsTransfer(state.payload, session.userId, command)
            : command?.type === 'funds.transfer'
            ? transferFunds(state.payload, session.userId, command)
            : saveFundsAccount(state.payload, session.userId, command);
          if (executed.replay || await writeState(state.version, executed.payload, null)) {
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
