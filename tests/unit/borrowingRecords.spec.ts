import { expect, it } from 'vitest';
import { borrowingOptionsView, borrowingRecordsView, saveBorrowingRecord } from '../../server/borrowing.mjs';
import { assignRecordNumbers } from '../../server/record-numbering.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';
import { recordNumber } from '../../src/services/recordNumber';

const ATTACHMENTS = [{ id: 'upload-1', name: '借条.png', url: '/uploads/upload-1.png' }];

function fixture() {
  return {
    users: [
      { id: 'viewer', role: '文员', status: '正常', permissionGroupId: 'viewer' },
      { id: 'editor', role: '仓管', status: '正常', permissionGroupId: 'editor' },
    ],
    permissionGroups: [
      { id: 'viewer', permissions: ['borrowingView'] },
      { id: 'editor', permissions: ['borrowingView', 'borrowingEdit', 'borrowingDelete', 'fundsView', 'fundsPost'] },
    ],
    funds: {
      schemaVersion: 1,
      version: 1,
      accounts: [
        { id: 'a1', name: '现金', kind: 'cash', currency: 'CNY', version: 1, grants: [], enabled: true, openingDate: '2026-01-01', openingBalanceMinor: 1000000 },
        { id: 'a2', name: '工行', kind: 'bank', currency: 'CNY', version: 1, grants: [], enabled: false, openingDate: '2026-01-01', openingBalanceMinor: 1000000 },
        { id: 'a3', name: '新账', kind: 'bank', currency: 'CNY', version: 1, grants: [], enabled: true, openingDate: '2026-11-01', openingBalanceMinor: 1000000 },
      ],
      entries: [],
      events: [],
      audit: [],
      operations: {},
      borrowers: [
        { id: 'b1', name: '张三', phone: '', cardNumber: '', status: '启用', version: 1 },
        { id: 'b2', name: '李四', phone: '', cardNumber: '', status: '停用', version: 1 },
      ],
      borrowingRecords: [],
    },
  };
}

function save(
  payload: ReturnType<typeof fixture>,
  data: Record<string, unknown>,
  options: { version?: number; operationId?: string; userId?: string } = {},
) {
  return saveBorrowingRecord(payload, options.userId ?? 'editor', {
    type: 'borrowing.record.save',
    operationId: options.operationId ?? `op-${Math.random()}`,
    version: options.version ?? payload.funds.version,
    data,
  });
}

function base(overrides: Record<string, unknown> = {}) {
  return {
    type: '借出',
    borrowerId: 'b1',
    amountMinor: 120000,
    accountId: 'a1',
    occurredOn: '2026-11-20',
    attachments: ATTACHMENTS,
    ...overrides,
  };
}

function tomorrow() {
  const date = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

it('saves all four directions as posted records and numbers them JK/HS by type', () => {
  const stored = fixture();
  const now = new Date('2026-11-30T02:00:00Z');
  for (const type of ['借出', '收回', '借入', '归还']) {
    const executed = save({ ...stored, funds: { ...stored.funds } }, base({ type }), { version: stored.funds.version });
    Object.assign(stored, executed.payload);
    stored.funds.version = executed.result.version;
  }
  const current = { ...stored, funds: { ...stored.funds, borrowingRecords: [] } };
  const numbered = assignRecordNumbers(current, { ...stored, funds: { ...stored.funds, borrowingRecords: [...stored.funds.borrowingRecords] } }, now);
  const numbers = numbered.funds.borrowingRecords.map(recordNumber);
  expect(numbers).toEqual(['JK-20261120-00001', 'HS-20261120-00001', 'JK-20261120-00002', 'HS-20261120-00002']);
  // 票 04：借款保存即入账，四条记录都是已入账状态。
  expect(numbered.funds.borrowingRecords.map(row => row.status)).toEqual(['verified', 'verified', 'verified', 'verified']);
});

it('rejects invalid amounts, dates, accounts, borrowers and missing attachments', () => {
  const payload = fixture();
  expect(() => save(payload, base({ amountMinor: 0 }))).toThrow('金额须为正数');
  expect(() => save(payload, base({ amountMinor: 12.5 }))).toThrow('金额须为正数');
  expect(() => save(payload, base({ occurredOn: tomorrow() }))).toThrow('不能晚于今天');
  expect(() => save(payload, base({ occurredOn: '2025-12-31', accountId: 'a1' }))).toThrow('不能早于资金账户期初日期');
  expect(() => save(payload, base({ accountId: 'a2' }))).toThrow('已停用');
  expect(() => save(payload, base({ borrowerId: 'b2' }))).toThrow('借还人已停用');
  expect(() => save(payload, base({ borrowerId: 'missing' }))).toThrow('借还人不存在');
  expect(() => save(payload, base({ attachments: [] }))).toThrow('请至少上传一份凭证');
  expect(() => save(payload, base({ occurredOn: '2026-11-31' }))).toThrow('发生日期不正确');
});

it('keeps the record number when a legacy rejected record is resubmitted and bumps the record version', () => {
  const stored = fixture();
  const now = new Date('2026-11-30T02:00:00Z');
  const first = save(stored, base());
  Object.assign(stored, first.payload);
  stored.funds.version = first.result.version;
  const numbered = assignRecordNumbers(stored, { ...stored, funds: { ...stored.funds, borrowingRecords: [...stored.funds.borrowingRecords] } }, now);
  Object.assign(stored, numbered);
  const created = numbered.funds.borrowingRecords[0];
  // 票 04：新记录保存即入账，不能再直接编辑；只有历史驳回的记录可重新提交，重提后保持单号并直接入账。
  stored.funds.borrowingRecords = [{ ...created, status: 'rejected', version: 2 }];
  stored.funds.entries = [];
  stored.funds.events = [];
  // 模拟历史驳回记录：从未产生过资金操作与入账事件。
  delete stored.funds.operations[`borrowing:${created.id}`];
  const edited = save(stored, base({ id: created.id, version: 2, amountMinor: 99000 }), { version: stored.funds.version });
  expect(edited.result.record).toMatchObject({ id: created.id, version: 3, amountMinor: 99000, status: 'verified' });
  const renumbered = assignRecordNumbers(stored, edited.payload, now);
  expect(renumbered.funds.borrowingRecords[0].recordNumber).toBe(created.recordNumber);
});

it('modifies a posted record by voiding its old event and posting the new value, and lets rejected rows be resubmitted as posted', () => {
  const stored = fixture();
  const first = save(stored, base());
  Object.assign(stored, first.payload);
  stored.funds.version = first.result.version;
  const created = stored.funds.borrowingRecords[0];
  // 票 07：已入账记录可改——原事件作废留痕，按新值补记一条，余额按新值变化。
  const beforeBalance = fundsBalanceMinor(stored, 'a1');
  const edited = save(stored, base({ id: created.id, version: created.version, amountMinor: 99000 }), { version: stored.funds.version });
  const events = edited.payload.funds.events;
  expect(events).toHaveLength(2);
  expect(events[0].voided).toBe(true);
  expect(events[1].voided).toBeUndefined();
  expect(events[1]).toMatchObject({ amountMinor: 99000, sourceType: 'borrowing' });
  expect(fundsBalanceMinor(edited.payload, 'a1')).toBe(beforeBalance + 120000 - 99000);
  expect(edited.result.record).toMatchObject({ id: created.id, amountMinor: 99000, status: 'verified' });
  Object.assign(stored, edited.payload);
  stored.funds.version = edited.result.version;
  stored.funds.borrowingRecords = [{ ...created, status: 'rejected' }];
  stored.funds.entries = [];
  stored.funds.events = [];
  delete stored.funds.operations[`borrowing:${created.id}`];
  const again = save(stored, base({ id: created.id, version: created.version }), { version: stored.funds.version });
  expect(again.result.record.status).toBe('verified');
  expect(again.payload.funds.events).toHaveLength(1);
});

it('replays the same operation and rejects a stale funds version', () => {
  const stored = fixture();
  const command = { type: 'borrowing.record.save', operationId: 'same-op', version: 1, data: base() };
  const first = saveBorrowingRecord(stored, 'editor', command);
  Object.assign(stored, first.payload);
  const replay = saveBorrowingRecord(stored, 'editor', command);
  expect(replay.replay).toBe(true);
  expect(replay.result.record.id).toBe(first.result.record.id);
  expect(() => save(stored, base(), { version: 0 })).toThrow('资金数据版本已变化');
});

it('exposes option lists and record ordering under the view permission', () => {
  const stored = fixture();
  const options = borrowingOptionsView(stored, 'viewer');
  expect(options.accounts.map(account => account.id)).toEqual(['a1', 'a2', 'a3']);
  expect(options.borrowers.map(borrower => borrower.id)).toEqual(['b1', 'b2']);
  expect(() => borrowingOptionsView(stored, 'nobody')).toThrow(/无权/);
  const view = borrowingRecordsView(stored, 'viewer');
  expect(view.records).toEqual([]);
  expect(() => borrowingRecordsView(stored, 'nobody')).toThrow(/无权/);
});
