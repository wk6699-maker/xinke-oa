import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';
import { protectReconciledFundsHistory } from '../../server/funds-history.mjs';

it('posts a borrowing on save with CAS, replay and duplicate-operation rejection', async () => {
  // 票 04：借款登记保存即入账，不再走核实；这里验证同一组 CAS / 重放 / 重复操作 / 已入账保护行为。
  const api = await inventoryFixture(19386);
  try {
    const data = { name: 'History account', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 100000, enabled: true, grants: [] };
    const created = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'history-account', version: 1, data });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    const accountId = created.body.result.account.id;
    const proof = await api.request('/api/uploads', { name: 'proof.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,dGVzdA==' });
    expect(proof.status).toBe(201);
    const saved = await api.request("/api/borrowing/commands", { type: "borrowing.borrower.save", operationId: "borrower-save", version: created.body.result.version, data: { id: "", name: "张三", phone: "", cardNumber: "", status: "启用" } });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const borrowerId = saved.body.result.borrower.id;
    const command = { type: 'borrowing.record.save', operationId: 'borrow-history', version: saved.body.result.version, data: { type: '借入', borrowerId, amountMinor: 1200, accountId, occurredOn: '2026-11-02', externalDocNumber: '', note: '临时周转', attachments: [proof.body.attachment] } };
    await api.withWriteFailure(async () => {
      expect((await api.request('/api/borrowing/commands', command)).status).not.toBe(200);
      expect((await api.request('/api/borrowing/records')).body.records).toEqual([]);
      expect(fundsBalanceMinor(await api.readPersistedPayload(), accountId)).toBe(100000);
    });
    const result = await api.request('/api/borrowing/commands', command);
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(result.body.result.record).toMatchObject({ status: 'verified', amountMinor: 1200 });
    // 重放同一 operationId：返回原结果，不重复入账。
    expect((await api.request('/api/borrowing/commands', command)).body.replay).toBe(true);
    // 同一 operationId 换参数重放必须被拒。
    expect((await api.request('/api/borrowing/commands', { ...command, data: { ...command.data, amountMinor: 999 } })).status).toBe(400);
    // 旧版本命令被 CAS 拒绝。
    expect((await api.request('/api/borrowing/commands', { ...command, operationId: 'borrow-stale', version: command.version })).status).toBe(400);
    const payload = await api.readPersistedPayload();
    expect(payload.funds.entries).toHaveLength(1);
    expect(payload.funds.entries[0]).toMatchObject({ accountId, amountMinor: 1200 });
    expect(payload.funds.events).toHaveLength(1);
    expect(payload.funds.events[0]).toMatchObject({ sourceType: 'borrowing', direction: 'in', amountMinor: 1200 });
    expect(fundsBalanceMinor(payload, accountId)).toBe(101200);
    // 已入账借款受保护：整包候选把借款记录删掉/改金额必须被拒（资金域不在公共 state 里，直接验保护函数）。
    expect(() => protectReconciledFundsHistory(payload, { ...payload, funds: { ...payload.funds, borrowingRecords: [] } })).toThrow('直接修改或删除');
    expect(() => protectReconciledFundsHistory(payload, { ...payload, funds: { ...payload.funds, borrowingRecords: [{ ...payload.funds.borrowingRecords[0], amountMinor: 999 }] } })).toThrow('直接修改或删除');
    // 不再提供核实/驳回/撤销核实：借款不出现在资金核实清单里。
    const history = await api.request('/api/funds/history');
    expect(history.status).toBe(200);
    expect(history.body.pending.filter((value: any) => value.sourceType === 'borrowing')).toEqual([]);
    expect(history.body.verified.filter((value: any) => value.sourceType === 'borrowing')).toEqual([]);
    const login = await api.request('/api/auth/login', { identifier: 'operator', password: api.password });
    const cookie = login.response.headers.get('set-cookie')!.split(';')[0];
    expect((await api.request('/api/funds/history', undefined, 'GET', { cookie })).status).toBe(403);
    const denied = await api.request('/api/borrowing/commands', { ...command, operationId: 'borrow-operator' }, 'POST', { cookie });
    expect([400, 403]).toContain(denied.status);
    expect((await api.request('/api/borrowing/records')).body.records).toHaveLength(1);
    expect((await api.request('/api/funds/history', undefined, 'GET', { cookie: '' })).status).toBe(401);
  } finally { await api.close(); }
}, 30000);

it('persists accounts atomically, hides private state and rejects generic sync bypasses', async () => {
  const api = await inventoryFixture(18966);
  try {
    expect((await api.request('/api/funds/accounts')).body.accounts).toEqual([]);
    const command = { type: 'funds.account.save', operationId: 'account-create', version: 1, data: {
      name: 'Account fixture', kind: 'bank', ownership: 'corporate', custodian: 'Company', institution: 'Bank', last4: '1234',
      currency: 'CNY', openingDate: '2026-11-22', openingBalanceMinor: 10000, enabled: true, grants: [],
    } };
    const created = await api.request('/api/funds/commands', command);
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    const snapshot = (await api.request('/api/state')).body;
    expect(snapshot.payload).not.toHaveProperty('funds');
    const replay = await api.request('/api/funds/commands', command);
    expect(replay.body).toEqual({ ...created.body, replay: true });
    expect((await api.request('/api/state')).body.version).toBe(snapshot.version);
    const sync = await api.request('/api/state', { payload: { ...snapshot.payload, funds: { accounts: [] } } }, 'PUT', { 'if-match': String(snapshot.version) });
    expect(sync.status, JSON.stringify(sync.body)).toBe(200);
    expect(sync.body.payload).not.toHaveProperty('funds');
    expect((await api.request('/api/funds/accounts')).body.accounts).toEqual([{ ...created.body.result.account, effectiveRights: ['view', 'post', 'reconcile', 'export', 'correct', 'transfer'] }]);
    const concurrent = await Promise.all(['a', 'b'].map(operationId => api.request('/api/funds/commands', {
      ...command, operationId, version: 2, data: { ...command.data, id: created.body.result.account.id, version: 1, name: `Account ${operationId}`, reason: 'Concurrent edit' },
    })));
    expect(concurrent.filter(result => result.status === 200)).toHaveLength(1);
    expect(concurrent.filter(result => result.status === 400)).toHaveLength(1);
    const persisted = (await api.request('/api/funds/accounts')).body;
    expect(persisted.version).toBe(3);
    expect(persisted.accounts).toHaveLength(1);
    expect(persisted.accounts[0].version).toBe(2);
    expect(persisted.audit).toHaveLength(2);
    const login = await api.request('/api/auth/login', { identifier: 'operator', password: api.password });
    const cookie = login.response.headers.get('set-cookie')!.split(';')[0];
    expect((await api.request('/api/funds/accounts', undefined, 'GET', { cookie })).status).toBe(403);
    expect((await api.request('/api/funds/commands', command, 'POST', { cookie })).status).toBe(403);
    expect((await api.request('/api/state', undefined, 'GET', { cookie })).body.payload).not.toHaveProperty('funds');
    expect((await api.request('/api/funds/accounts', undefined, 'GET', { cookie: '' })).status).toBe(401);
  } finally { await api.close(); }
}, 30000);

it('commits both transfer sides and fee once, rejecting unsafe or client-supplied posting', async () => {
  const api = await inventoryFixture(19384);
  try {
    const data = { name: 'Transfer A', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 10000, enabled: true, grants: [] };
    const first = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'a', version: 1, data });
    const second = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'b', version: 2, data: { ...data, name: 'Transfer B', openingBalanceMinor: 0 } });
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const command = { type: 'funds.transfer', operationId: 'move', version: 3, data: { fromAccountId: first.body.result.account.id, toAccountId: second.body.result.account.id, amountMinor: 2000, feeMinor: 25, occurredOn: '2026-11-22', note: 'Fixture transfer' } };
    await api.withWriteFailure(async () => {
      expect((await api.request('/api/funds/commands', command)).status).not.toBe(200);
      expect((await api.request('/api/funds/accounts')).body.version).toBe(3);
    });
    const moved = await api.request('/api/funds/commands', command);
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const version = (await api.request('/api/state')).body.version;
    expect((await api.request('/api/funds/commands', command)).body).toEqual({ ...moved.body, replay: true });
    expect((await api.request('/api/state')).body.version).toBe(version);
    const rejected = await api.request('/api/funds/commands', { ...command, operationId: 'too-much', version: 4, data: { ...command.data, amountMinor: 10000 } });
    expect(rejected.status).toBe(400);
    expect(rejected.body.error).toContain('余额不足');
    expect((await api.request('/api/funds/commands', { type: 'funds.post', operationId: 'untrusted', version: 4, source: {} })).status).toBe(400);
    expect((await api.request('/api/funds/accounts')).body.version).toBe(4);
    expect((await api.request('/api/state')).body.version).toBe(version);
    const fromReport = await api.request(`/api/funds/ledger?accountId=${command.data.fromAccountId}&from=2026-11-22&to=2026-11-22`);
    expect(fromReport.status, JSON.stringify(fromReport.body)).toBe(200);
    expect(fromReport.body).toMatchObject({ openingMinor: 10000, incomeMinor: 0, expenseMinor: 25, transferOutMinor: 2000, closingMinor: 7975 });
    expect(fromReport.body.entries).toHaveLength(2);
    const toReport = await api.request(`/api/funds/ledger?accountId=${command.data.toAccountId}`);
    expect(toReport.body).toMatchObject({ openingMinor: 0, incomeMinor: 0, transferInMinor: 2000, closingMinor: 2000 });
    expect((await api.request(`/api/funds/ledger?accountId=${command.data.fromAccountId}&export=true`)).status).toBe(200);
    const transfers = await api.request('/api/funds/transfers');
    expect(transfers.status).toBe(200);
    expect(transfers.body.transfers).toHaveLength(1);
    expect(transfers.body.transfers[0]).toMatchObject({ id: moved.body.result.eventIds[0], corrected: false, canCorrect: true });
    {
      const payload = await api.readPersistedPayload();
      expect(payload.funds.entries).toHaveLength(3);
      expect(fundsBalanceMinor(payload, command.data.fromAccountId)).toBe(7975);
      expect(fundsBalanceMinor(payload, command.data.toAccountId)).toBe(2000);
    }
    const correction = { type: 'funds.transfer.correct', operationId: 'correct-move', version: 4, eventId: moved.body.result.eventIds[0], eventVersion: 1, reason: 'Correct fixture amount', replacement: { ...command.data, amountMinor: 1000, feeMinor: 0 } };
    await api.withWriteFailure(async () => {
      expect((await api.request('/api/funds/commands', correction)).status).not.toBe(200);
      expect((await api.request('/api/funds/accounts')).body.version).toBe(4);
    });
    const corrected = await api.request('/api/funds/commands', correction);
    expect(corrected.status, JSON.stringify(corrected.body)).toBe(200);
    const correctedVersion = (await api.request('/api/state')).body.version;
    const correctedTransfers = (await api.request('/api/funds/transfers')).body.transfers;
    expect(correctedTransfers).toHaveLength(2);
    expect(correctedTransfers.find((item: { id: string }) => item.id === moved.body.result.eventIds[0])).toMatchObject({ corrected: true, canCorrect: false, correctionReason: 'Correct fixture amount' });
    expect((await api.request('/api/funds/commands', correction)).body).toEqual({ ...corrected.body, replay: true });
    expect((await api.request('/api/state')).body.version).toBe(correctedVersion);
    {
      const payload = await api.readPersistedPayload();
      expect(payload.funds.entries).toHaveLength(8);
      expect(payload.funds.events).toHaveLength(3);
      expect(payload.funds.audit).toHaveLength(4);
      expect(fundsBalanceMinor(payload, command.data.fromAccountId)).toBe(9000);
      expect(fundsBalanceMinor(payload, command.data.toAccountId)).toBe(1000);
    }
  } finally { await api.close(); }
}, 30000);

it('scopes account reads and audit snapshots after granting and revoking view permission', async () => {
  const api = await inventoryFixture(19385);
  try {
    const snapshot = (await api.request('/api/state')).body;
    const permissions = snapshot.payload.permissionGroups.map((group: { id: string; permissions: string[] }) => group.id === 'warehouse' ? { ...group, permissions: [...group.permissions, 'fundsView'] } : group);
    expect((await api.request('/api/state', { payload: { ...snapshot.payload, permissionGroups: permissions } }, 'PUT', { 'if-match': String(snapshot.version) })).status).toBe(200);
    const data = { name: 'Visible account', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 100, enabled: true, grants: [{ userId: 'operator', rights: ['view'] }] };
    expect((await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'visible', version: 1, data })).status).toBe(200);
    expect((await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'hidden', version: 2, data: { ...data, name: 'Hidden account', grants: [] } })).status).toBe(200);
    const login = await api.request('/api/auth/login', { identifier: 'operator', password: api.password });
    const cookie = login.response.headers.get('set-cookie')!.split(';')[0];
    const view = await api.request('/api/funds/accounts', undefined, 'GET', { cookie });
    expect(view.status).toBe(200);
    expect(view.body.accounts.map((account: { name: string }) => account.name)).toEqual(['Visible account', 'Hidden account']);
    expect(view.body.accounts[0]).not.toHaveProperty('grants');
    expect(view.body.accounts[0].effectiveRights).toEqual(['view']);
    expect(view.body.audit).toEqual([]);
    const visibleId = view.body.accounts[0].id;
    const all = (await api.request('/api/funds/accounts')).body.accounts;
    const hiddenId = all.find((account: { name: string }) => account.name === 'Hidden account').id;
    expect((await api.request(`/api/funds/ledger?accountId=${visibleId}`, undefined, 'GET', { cookie })).status).toBe(200);
    expect((await api.request(`/api/funds/ledger?accountId=${visibleId}&export=true`, undefined, 'GET', { cookie })).status).toBe(403);
    expect((await api.request(`/api/funds/ledger?accountId=${hiddenId}`, undefined, 'GET', { cookie })).status).toBe(200);
    expect((await api.request('/api/funds/transfers', undefined, 'GET', { cookie })).body.transfers).toEqual([]);
    const latest = (await api.request('/api/state')).body;
    expect((await api.request('/api/state', { payload: { ...latest.payload, permissionGroups: snapshot.payload.permissionGroups } }, 'PUT', { 'if-match': String(latest.version) })).status).toBe(200);
    expect((await api.request('/api/funds/accounts', undefined, 'GET', { cookie })).status).toBe(403);
    expect((await api.request(`/api/funds/ledger?accountId=${visibleId}`, undefined, 'GET', { cookie })).status).toBe(403);
    expect((await api.request('/api/funds/transfers', undefined, 'GET', { cookie })).status).toBe(403);
  } finally { await api.close(); }
}, 30000);
