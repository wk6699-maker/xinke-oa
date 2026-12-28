import { readJsonBody, send, sendUnauthorized } from '../http.mjs';
import { currentSession } from '../session.mjs';
import { STATE_MAX_BYTES } from '../config.mjs';

function handleBorrowingRoutes(req, res, pathname, deps) {
  const { readState, writeState, borrowersView, borrowingRecordsView, borrowingOptionsView, saveBorrower, removeBorrower, saveBorrowingRecord, removeBorrowingRecord } = deps;
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  // GET 分支走按 version 缓存的读取器；POST /commands 继续用 readState。
  const readCached = deps.readStateCached || deps.readState;
  const respond = async () => {
    try {
      if (pathname === '/api/borrowing/borrowers' && req.method === 'GET') {
        const state = await readCached();
        send(res, 200, borrowersView(state.payload, session.userId));
        return;
      }
      if (pathname === '/api/borrowing/records' && req.method === 'GET') {
        const state = await readCached();
        send(res, 200, borrowingRecordsView(state.payload, session.userId));
        return;
      }
      if (pathname === '/api/borrowing/options' && req.method === 'GET') {
        const state = await readCached();
        send(res, 200, borrowingOptionsView(state.payload, session.userId));
        return;
      }
      if (pathname === '/api/borrowing/commands' && req.method === 'POST') {
        const command = await readJsonBody(req, STATE_MAX_BYTES);
        for (let attempt = 0; attempt < 20; attempt++) {
          const state = await readState();
          const executed = command?.type === 'borrowing.borrower.save'
            ? saveBorrower(state.payload, session.userId, command)
            : command?.type === 'borrowing.borrower.remove'
              ? removeBorrower(state.payload, session.userId, command)
              : command?.type === 'borrowing.record.save'
                ? saveBorrowingRecord(state.payload, session.userId, command)
                : command?.type === 'borrowing.record.delete'
                  ? removeBorrowingRecord(state.payload, session.userId, command)
                  : null;
          if (!executed) {
            send(res, 400, { error: '借款命令不正确' });
            return;
          }
          if (executed.replay || await writeState(state.version, executed.payload)) {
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

export { handleBorrowingRoutes };
