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
      { id: 'none', role: '访客', status: '正常', permissionGroupId: 'none' },
    ],
    permissionGroups: [
      { id: 'viewer', permissions: ['borrowingView'] },
      { id: 'editor', permissions: ['borrowingView', 'borrowingEdit'] },
      { id: 'none', permissions: [] },
    ],
    funds: {
      schemaVersion: 1,
      version: 1,
      accounts: [{ id: 'a1', name: '现金账户', enabled: true, openingDate: '2026-01-01', version: 1 }],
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

it('deletes only rejected records and keeps verified records locked', () => {
  const payload = fixture();
  payload.funds.borrowingRecords = [record('rejected')];
  const deleted = removeBorrowingRecord(payload, 'editor', { type: 'borrowing.record.delete', operationId: 'd1', version: 1, recordId: 'r1', recordVersion: 1 });
  expect(deleted.result).toMatchObject({ recordId: 'r1', version: 2 });
  expect(deleted.payload.funds.borrowingRecords).toHaveLength(0);

  const pending = fixture();
  pending.funds.borrowingRecords = [record('pending')];
  expect(() => removeBorrowingRecord(pending, 'editor', { type: 'borrowing.record.delete', operationId: 'd2', version: 1, recordId: 'r1', recordVersion: 1 })).toThrow('只有已驳回');

  const verified = fixture();
  verified.funds.borrowingRecords = [record('verified')];
  expect(() => removeBorrowingRecord(verified, 'editor', { type: 'borrowing.record.delete', operationId: 'd3', version: 1, recordId: 'r1', recordVersion: 1 })).toThrow('已核实');
  expect(() => saveBorrowingRecord(verified, 'editor', {
    type: 'borrowing.record.save',
    operationId: 'd4',
    version: 1,
    data: { id: 'r1', version: 1, type: '借出', borrowerId: 'b1', amountMinor: 200000, accountId: 'a1', occurredOn: '2026-11-30', attachments: [{ id: 'u1', url: '/uploads/u1.jpg' }] },
  })).toThrow('已核实');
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
  expect(admin?.permissions).toEqual(expect.arrayContaining(['borrowingView', 'borrowingEdit']));
});
