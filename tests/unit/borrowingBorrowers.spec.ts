import { expect, it } from 'vitest';
import { borrowersView, removeBorrower, saveBorrower } from '../../server/borrowing.mjs';

function fixture() {
  return {
    users: [
      { id: 'admin', role: '管理员', status: '正常' },
      { id: 'viewer', role: '文员', status: '正常', permissionGroupId: 'viewer' },
      { id: 'editor', role: '仓管', status: '正常', permissionGroupId: 'editor' },
    ],
    permissionGroups: [
      { id: 'viewer', permissions: ['borrowingView'] },
      { id: 'editor', permissions: ['borrowingView', 'borrowingEdit'] },
    ],
    funds: {
      schemaVersion: 1,
      version: 1,
      accounts: [],
      entries: [],
      events: [],
      audit: [],
      operations: {},
      borrowers: [],
      borrowingRecords: [],
    },
  };
}

function save(payload: ReturnType<typeof fixture>, userId: string, data: Record<string, unknown>, version = 1, operationId = 'op-save') {
  return saveBorrower(payload, userId, { type: 'borrowing.borrower.save', operationId, version, data });
}

it('separates browsing from editing and rejects non-editors', () => {
  const payload = fixture();
  expect(borrowersView(payload, 'viewer')).toEqual({ borrowers: [], version: 1 });
  expect(() => save(payload, 'viewer', { name: '张三', status: '启用' })).toThrow(/FORBIDDEN|权限/);
  expect(save(payload, 'editor', { name: '张三', status: '启用' }).result.borrower).toMatchObject({
    name: '张三',
    cardLast4: '',
    bank: '',
    status: '启用',
    version: 1,
  });
});

it('keeps only the last four digits and rejects malformed or duplicate identities', () => {
  const payload = fixture();
  expect(() => save(payload, 'editor', { name: '李四', cardLast4: '12345', status: '启用' })).toThrow('末四位');
  const first = save(payload, 'editor', { name: '王五', cardLast4: '6789', bank: '工商银行', status: '启用' });
  const saved = Object.assign(payload, first.payload);
  expect(saved.funds.borrowers[0]).toMatchObject({ name: '王五', cardLast4: '6789', bank: '工商银行' });
  expect(() => savePayload(saved, { name: '王五', cardLast4: '6789', status: '启用' }, 2)).toThrow('已存在');
});

function savePayload(payload: ReturnType<typeof fixture>, data: Record<string, unknown>, version: number) {
  return saveBorrower(payload, 'editor', { type: 'borrowing.borrower.save', operationId: `op-${version}`, version, data });
}

it('disables a referenced borrower and deletes an unreferenced one', () => {
  const payload = fixture();
  Object.assign(payload, save(payload, 'editor', { name: '赵六', status: '启用' }).payload);
  const borrower = payload.funds.borrowers[0];
  payload.funds.borrowingRecords.push({ id: 'r1', borrowerId: borrower.id, status: 'pending' });
  const disabled = removeBorrower(payload, 'editor', { type: 'borrowing.borrower.remove', operationId: 'op-disable', version: 2, borrowerId: borrower.id, borrowerVersion: 1 });
  expect(disabled.result.action).toBe('disabled');
  expect(disabled.result.borrower.status).toBe('停用');
  const fresh = fixture();
  Object.assign(fresh, save(fresh, 'editor', { name: '钱七', status: '启用' }).payload);
  const removed = removeBorrower(fresh, 'editor', { type: 'borrowing.borrower.remove', operationId: 'op-delete', version: 2, borrowerId: fresh.funds.borrowers[0].id, borrowerVersion: 1 });
  expect(removed.result.action).toBe('deleted');
  expect(removed.payload.funds.borrowers).toHaveLength(0);
});

it('replays the same operation id and rejects stale funds versions', () => {
  const payload = fixture();
  const input = { name: '孙八', status: '启用' as const };
  const first = save(payload, 'editor', input, 1, 'op-replay');
  Object.assign(payload, first.payload);
  const replay = saveBorrower(payload, 'editor', { type: 'borrowing.borrower.save', operationId: 'op-replay', version: 1, data: input });
  expect(first.replay).toBe(false);
  expect(replay.replay).toBe(true);
  expect(replay.payload).toEqual(payload);
  expect(() => save(payload, 'editor', { name: '周九' }, 1, 'op-other')).toThrow('资金数据版本已变化');
});
