import { send, sendUnauthorized, readJsonBody } from "../http.mjs";
import { currentSession } from "../session.mjs";
import { STATE_MAX_BYTES } from "../config.mjs";
import { backfillLegacyPayrollPayments } from "../payroll-legacy-backfill.mjs";

function handlePayroll(req, res, pathname, deps) {
  const { readState, writeState, payrollView, payrollPaymentView, payrollFundsCommand } = deps;
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  // GET 分支走按 version 缓存的读取器；POST /commands 继续用 readState
  // （payrollFundsCommand 里有 `let next = payload` 原地修改分支）。
  const readCached = deps.readStateCached || deps.readState;
  const respond = async () => {
    try {
      if (pathname === '/api/payroll' && req.method === 'GET') {
        const state = await readCached();
        // 读路径也要归一化：费用统计页是纯读页面，用户可能永远不进入工资编辑页，
        // 写命令就永远不执行，老模型记录会一直以老形状（没有 paymentRecords）发出去，
        // 前端一碰 paymentRecords 就崩。放在 handler 层而不是 payrollView，
        // 因为 payroll-legacy-backfill 已经 import 了 payroll.mjs 的 payrollRecordStatus，
        // 反向 import 会成环；这里与 payrollPaymentView 的做法同构。
        // 只改内存副本，不回写状态——归一化落库仍由命令入口负责。
        send(res, 200, payrollView(backfillLegacyPayrollPayments(state.payload), session.userId));
        return;
      }
      if (pathname === '/api/payroll/payment' && req.method === 'GET') {
        // 只读上下文：未付金额与指纹都由服务端算，前端只负责展示与回传。
        const state = await readCached();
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
