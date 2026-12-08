import { send, sendUnauthorized, readJsonBody } from "../http.mjs";
import { currentSession } from "../session.mjs";
import { STATE_MAX_BYTES } from "../config.mjs";

function handlePayroll(req, res, pathname, deps) {
  const { readState, writeState, payrollView, payrollPaymentView, payrollFundsCommand } = deps;
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  const respond = async () => {
    try {
      if (pathname === '/api/payroll' && req.method === 'GET') {
        const state = await readState();
        send(res, 200, payrollView(state.payload, session.userId));
        return;
      }
      if (pathname === '/api/payroll/payment' && req.method === 'GET') {
        // 只读上下文：未付金额与指纹都由服务端算，前端只负责展示与回传。
        const state = await readState();
        send(res, 200, payrollPaymentView(state.payload, session.userId, new URL(req.url, 'http://localhost').searchParams.get('id')));
        return;
      }
      if (pathname === '/api/payroll/commands' && req.method === 'POST') {
        const command = await readJsonBody(req, STATE_MAX_BYTES);
        let saved = false;
        for (let attempt = 0; attempt < 20; attempt++) {
          const state = await readState();
          const executed = payrollFundsCommand(state.payload, session.userId, command);
          if (await writeState(state.version, executed.payload)) {
            send(res, 200, { result: executed.result, ...(executed.replay ? { replay: true } : {}) });
            saved = true;
            break;
          }
        }
        if (!saved) send(res, 409, { error: '数据繁忙，请重试' });
        return;
      }
      send(res, 405, { error: 'Method not allowed' });
    } catch (error) {
      send(res, error.status || 400, { error: error.message === 'FORBIDDEN' ? '没有工资操作权限' : error.message });
    }
  };
  respond().catch(() => send(res, 503, { error: 'Database unavailable' }));
}

export { handlePayroll };
