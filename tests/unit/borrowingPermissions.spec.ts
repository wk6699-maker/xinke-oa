// #05：借款还款的权限分离、已核实锁定与旧权限组回补。
import { expect, it } from 'vitest';
import {
  borrowersView,
  borrowingOptionsView,
  borrowingRecordsView,
  removeBorrower,
  removeBorrowingRecord,
  saveBorrower,
  saveBorrowingRecord,
} from '../../server/borrowing.mjs';
import { migratePermissionGroup, seedPermissionGroups } from '../../src/services/appBootstrap';

function fixture() {
  return {
    users: [
      { id: 'admin', role: '管理员', status: '正常' },
      { id: 'viewer', role: '文员', status: '正常', permissionGroupId: 'viewer' },
      { id: 'editor', role: '仓管', status: '正常', permissionGroupId: 'editor' },
      { id: 'deleter', role: '文员', status: '正常', permissionGroupId: 'deleter' },
      { id: 'none', role: '访客', status: '正常', permissionGroupId: 'none' },
    ],
    permissionGroups: [
      { id: 'viewer', permissions: ['borrowingView'] },
      { id: 'editor', permissions: ['borrowingView', 'borrowingEdit', 'fundsView', 'fundsPost'] },
      { id: 'deleter', permissions: ['borrowingView', 'borrowingDelete', 'fundsView', 'fundsPost'] },
      { id: 'none', permissions: [] },
    ],
    funds: {
      schemaVersion: 1,
      version: 1,
      accounts: [{ id: 'a1', name: '现金账户', kind: 'cash', enabled: true, openingDate: '2026-01-01', openingBalanceMinor: 1000000, grants: [], version: 1 }],
      entries: [],
      events: [],
      audit: [],
      operations: {},
      borrowers: [{ id: 'b1', name: '张三', phone: '', cardNumber: '', status: '启用', version: 1, createdAt: '', updatedAt: '' }],
      borrowingRecords: [],
    },
  };
}

function record(status: 'pending' | 'verified' | 'rejected' = 'rejected') {
  return {
    id: 'r1',
    recordNumber: 'JK-20261130-00001',
    type: '借出',
    borrowerId: 'b1',
    amountMinor: 100000,
    accountId: 'a1',
    occurredOn: '2026-11-30',
    externalDocNumber: '',
    note: '',
    attachments: [{ id: 'u1', name: '借条.jpg', url: '/uploads/u1.jpg' }],
    status,
    version: 1,
    reviewVersion: 0,
    createdBy: 'editor',
    createdAt: '2026-11-30T00:00:00.000Z',
    updatedBy: 'editor',
    updatedAt: '2026-11-30T00:00:00.000Z',
  };
}

it('separates browsing from editing across every borrowing command', () => {
  const payload = fixture();
  expect(borrowersView(payload, 'viewer')).toHaveProperty('borrowers');
  expect(borrowingRecordsView(payload, 'viewer')).toHaveProperty('records');
  expect(borrowingOptionsView(payload, 'viewer')).toHaveProperty('accounts');
  expect(() => saveBorrower(payload, 'viewer', { type: 'borrowing.borrower.save', operationId: 'v1', version: 1, data: { name: '李四', status: '启用' } })).toThrow(/FORBIDDEN|权限/);
  expect(() => saveBorrowingRecord(payload, 'viewer', { type: 'borrowing.record.save', operationId: 'v2', version: 1, data: { type: '借出', borrowerId: 'b1', amountMinor: 1000, accountId: 'a1', occurredOn: '2026-11-30', attachments: [{ id: 'u1' }] } })).toThrow(/FORBIDDEN|权限/);
  expect(() => borrowersView(payload, 'none')).toThrow(/无权查看/);
  expect(() => borrowingRecordsView(payload, 'none')).toThrow(/无权查看/);
  expect(() => borrowingOptionsView(payload, 'none')).toThrow(/无权查看/);
});

it('deletes records regardless of status, and a viewer or no-permission account is still refused', () => {
  const payload = fixture();
  payload.funds.borrowingRecords = [record('rejected')];
  const deleted = removeBorrowingRecord(payload, 'deleter', { type: 'borrowing.record.delete', operationId: 'd1', version: 1, recordId: 'r1', recordVersion: 1 });
  expect(deleted.result).toMatchObject({ recordId: 'r1', version: 2 });
  expect(deleted.payload.funds.borrowingRecords).toHaveLength(0);

  // 票 07：已入账 / 待补录的借款记录同样可以删除。
  const pending = fixture();
  pending.funds.borrowingRecords = [record('pending')];
  expect(removeBorrowingRecord(pending, 'deleter', { type: 'borrowing.record.delete', operationId: 'd2', version: 1, recordId: 'r1', recordVersion: 1 }).payload.funds.borrowingRecords).toHaveLength(0);

  const verified = fixture();
  verified.funds.borrowingRecords = [record('verified')];
  expect(removeBorrowingRecord(verified, 'deleter', { type: 'borrowing.record.delete', operationId: 'd3', version: 1, recordId: 'r1', recordVersion: 1 }).payload.funds.borrowingRecords).toHaveLength(0);
  const edited = saveBorrowingRecord(verified, 'editor', {
    type: 'borrowing.record.save',
    operationId: 'd4',
    version: 1,
    data: { id: 'r1', version: 1, type: '借出', borrowerId: 'b1', amountMinor: 200000, accountId: 'a1', occurredOn: '2026-11-30', attachments: [{ id: 'u1', url: '/uploads/u1.jpg' }] },
  });
  expect(edited.result.record).toMatchObject({ id: 'r1', amountMinor: 200000 });
  // 缺权限仍被拒：查看者没有 borrowingEdit，不能改也不能删。
  expect(() => removeBorrowingRecord(verified, 'viewer', { type: 'borrowing.record.delete', operationId: 'd5', version: 1, recordId: 'r1', recordVersion: 1 })).toThrow(/FORBIDDEN|权限/);
  expect(() => saveBorrowingRecord(verified, 'viewer', {
    type: 'borrowing.record.save', operationId: 'd6', version: 1,
    data: { id: 'r1', version: 1, type: '借出', borrowerId: 'b1', amountMinor: 200000, accountId: 'a1', occurredOn: '2026-11-30', attachments: [{ id: 'u1', url: '/uploads/u1.jpg' }] },
  })).toThrow(/FORBIDDEN|权限/);
  // 票 59：borrowingDelete 是独立删除权限，不能借它修改；只有 borrowingEdit 也不能删除。
  expect(() => saveBorrowingRecord(verified, 'deleter', {
    type: 'borrowing.record.save', operationId: 'd7', version: 1,
    data: { id: 'r1', version: 1, type: '借出', borrowerId: 'b1', amountMinor: 200000, accountId: 'a1', occurredOn: '2026-11-30', attachments: [{ id: 'u1', url: '/uploads/u1.jpg' }] },
  })).toThrow(/FORBIDDEN|权限/);
  expect(() => removeBorrowingRecord(verified, 'editor', { type: 'borrowing.record.delete', operationId: 'd8', version: 1, recordId: 'r1', recordVersion: 1 })).toThrow(/FORBIDDEN|权限/);
  expect(removeBorrowingRecord(verified, 'deleter', { type: 'borrowing.record.delete', operationId: 'd9', version: 1, recordId: 'r1', recordVersion: 1 }).payload.funds.borrowingRecords).toHaveLength(0);
});

it('keeps borrower removal semantics: referenced borrowers are disabled, unreferenced deleted', () => {
  const payload = fixture();
  payload.funds.borrowingRecords = [record('rejected')];
  expect(removeBorrower(payload, 'editor', { type: 'borrowing.borrower.remove', operationId: 'b1', version: 1, borrowerId: 'b1', borrowerVersion: 1 }).result.action).toBe('disabled');
  const free = fixture();
  expect(removeBorrower(free, 'editor', { type: 'borrowing.borrower.remove', operationId: 'b2', version: 1, borrowerId: 'b1', borrowerVersion: 1 }).result.action).toBe('deleted');
});

it('backfills borrowing permissions for legacy groups and seeds them for new groups', () => {
  const legacyFinance = migratePermissionGroup({ id: 'x', name: '旧财务组', permissions: ['fundsReconcile', 'fundsHistoryView', 'fundsView'] });
  expect(legacyFinance.permissions).toEqual(expect.arrayContaining(['borrowingView', 'borrowingEdit']));
  const legacyViewer = migratePermissionGroup({ id: 'y', name: '旧只读组', permissions: ['fundsHistoryView'] });
  expect(legacyViewer.permissions).toContain('borrowingView');
  expect(legacyViewer.permissions).not.toContain('borrowingEdit');
  const none = migratePermissionGroup({ id: 'z', name: '无关组', permissions: ['clients'] });
  expect(none.permissions).not.toContain('borrowingView');
  const admin = seedPermissionGroups.find(group => group.id === 'pg1');
  expect(admin?.permissions).toEqual(expect.arrayContaining(['borrowingView', 'borrowingEdit', 'borrowingDelete']));
  // 票 59：老角色原先凭 borrowingEdit 即可删除，迁移后补齐 borrowingDelete 保持原有权能。
  const legacyEditor = migratePermissionGroup({ id: 'w', name: '旧借还款组', permissions: ['borrowingView', 'borrowingEdit'] });
  expect(legacyEditor.permissions).toEqual(expect.arrayContaining(['borrowingView', 'borrowingEdit', 'borrowingDelete']));
});
