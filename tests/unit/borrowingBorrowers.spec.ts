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

let operationSeq = 0;
function save(payload: ReturnType<typeof fixture>, userId: string, data: Record<string, unknown>, version = payload.funds.version, operationId = `op-test-${++operationSeq}`) {
  return saveBorrower(payload, userId, { type: 'borrowing.borrower.save', operationId, version, data });
}

it('separates browsing from editing and rejects non-editors', () => {
  const payload = fixture();
  expect(borrowersView(payload, 'viewer')).toEqual({ borrowers: [], version: 1 });
  expect(() => save(payload, 'viewer', { name: '张三', status: '启用' })).toThrow(/FORBIDDEN|权限/);
  expect(save(payload, 'editor', { name: '张三', status: '启用' }).result.borrower).toMatchObject({
    name: '张三',
    phone: '',
    cardNumber: '',
    status: '启用',
    version: 1,
  });
});

it('records the full card number, allows empty phone and card, and rejects duplicate identities', () => {
  const payload = fixture();
  const first = save(payload, 'editor', { name: '王五', phone: '13800000000', cardNumber: '6222021234567890123', status: '启用' });
  const saved = Object.assign(payload, first.payload);
  expect(saved.funds.borrowers[0]).toMatchObject({ name: '王五', phone: '13800000000', cardNumber: '6222021234567890123' });
  expect(() => savePayload(saved, { name: '王五', cardNumber: '6222021234567890123', status: '启用' })).toThrow('已存在');
  const optional = save(payload, 'editor', { name: '空卡号', status: '启用' });
  expect(optional.result.borrower).toMatchObject({ name: '空卡号', phone: '', cardNumber: '' });
  expect(() => save(payload, 'editor', { name: '错电话', phone: 'abc', status: '启用' })).toThrow('电话格式不正确');
});

function savePayload(payload: ReturnType<typeof fixture>, data: Record<string, unknown>, version = payload.funds.version) {
  return saveBorrower(payload, 'editor', { type: 'borrowing.borrower.save', operationId: `op-payload-${version}`, version, data });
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
