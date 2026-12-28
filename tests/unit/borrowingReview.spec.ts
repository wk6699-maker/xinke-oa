// 票 04：借款登记保存即入账，不再有待核实、已核实、已驳回与核实/驳回/撤销核实动作。
import { expect, it } from 'vitest';
import { saveBorrowingRecord } from '../../server/borrowing.mjs';
import { previewFundsHistory, protectReconciledFundsHistory } from '../../server/funds-history.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';

function fixture() {
  return {
    users: [
      { id: 'admin', role: '管理员', status: '正常' },
      { id: 'editor', role: '仓管', status: '正常', permissionGroupId: 'editor' },
      { id: 'viewer', role: '文员', status: '正常', permissionGroupId: 'viewer' },
    ],
    permissionGroups: [
      { id: 'editor', permissions: ['borrowingView', 'borrowingEdit', 'borrowingDelete', 'fundsView', 'fundsPost'] },
      { id: 'viewer', permissions: ['borrowingView'] },
    ],
    funds: {
      schemaVersion: 1,
      version: 3,
      accounts: [{ id: 'a1', name: '基本户', kind: 'bank', currency: 'CNY', enabled: true, version: 1, grants: [], openingDate: '2026-01-01', openingBalanceMinor: 1000000 }],
      events: [],
      entries: [],
      borrowers: [{ id: 'b1', name: '张三', phone: '', cardNumber: '6789', status: '启用', version: 1 }],
      borrowingRecords: [],
      operations: {},
      audit: [],
    },
  };
}

function command(payload: ReturnType<typeof fixture>, overrides: Record<string, unknown> = {}) {
  return {
    type: 'borrowing.record.save',
    operationId: 'borrow-1',
    version: payload.funds.version,
    data: {
      type: '借出', borrowerId: 'b1', amountMinor: 380000, accountId: 'a1', occurredOn: '2026-11-20',
      externalDocNumber: 'JD-1', note: '临时周转',
      attachments: [{ id: 'att1', name: '借条', url: '/uploads/att1' }],
      ...overrides,
    },
  };
}

it('posts a borrowing record on save as an outflow with balance change', () => {
  const payload = fixture();
  const executed = saveBorrowingRecord(payload, 'editor', command(payload));
  const next = executed.payload;
  expect(executed.result.record).toMatchObject({ status: 'verified', amountMinor: 380000 });
  expect(next.funds.events).toHaveLength(1);
  expect(next.funds.events[0]).toMatchObject({ sourceType: 'borrowing', sourceId: `borrowing:${executed.result.record.id}`, direction: 'out', amountMinor: 380000, method: '银行转账', historical: false });
  expect(next.funds.entries).toHaveLength(1);
  expect(next.funds.entries[0]).toMatchObject({ accountId: 'a1', occurredOn: '2026-11-20', amountMinor: -380000, kind: 'expense' });
  expect(fundsBalanceMinor(next, 'a1')).toBe(1000000 - 380000);
  // 已入账借款的证据完整（previewFundsHistory 的待核实预览里不再出现它）。
  expect(previewFundsHistory(next).pending).toEqual([]);
});

it('posts inflow directions as income and rejects insufficient balance', () => {
  const payload = fixture();
  const received = saveBorrowingRecord(payload, 'editor', command(payload, { type: '收回', amountMinor: 100000 }));
  expect(received.payload.funds.events[0]).toMatchObject({ direction: 'in', amountMinor: 100000 });
  expect(fundsBalanceMinor(received.payload, 'a1')).toBe(1000000 + 100000);
  const borrowed = saveBorrowingRecord(payload, 'editor', command(payload, { type: '借入', amountMinor: 50000 }));
  expect(borrowed.payload.funds.events[0]).toMatchObject({ direction: 'in' });
  const returned = saveBorrowingRecord(payload, 'editor', command(payload, { type: '归还', amountMinor: 50000 }));
  expect(returned.payload.funds.events[0]).toMatchObject({ direction: 'out' });
  // 余额不足：不落记录、不落分录。
  expect(() => saveBorrowingRecord(payload, 'editor', command(payload, { amountMinor: 1000001 }))).toThrow('账户余额不足');
  expect(payload.funds.events).toEqual([]);
});

it('rejects missing proof and missing permissions without touching the payload', () => {
  const payload = fixture();
  expect(() => saveBorrowingRecord(payload, 'editor', command(payload, { attachments: [] }))).toThrow('请至少上传一份凭证');
  expect(() => saveBorrowingRecord(payload, 'viewer', command(payload))).toThrow(/FORBIDDEN|权限/);
  // 有借款编辑权限但没有资金账户过账权限：不能入账。
  const noPost = fixture();
  noPost.permissionGroups[0].permissions = ['borrowingView', 'borrowingEdit', 'fundsView'];
  expect(() => saveBorrowingRecord(noPost, 'editor', command(noPost))).toThrow('无此资金账户操作权限');
  expect(payload.funds.events).toEqual([]);
});

it('voids the old event and posts the new value when a posted borrowing record is edited', () => {
  const payload = fixture();
  const executed = saveBorrowingRecord(payload, 'editor', command(payload));
  const next = executed.payload;
  const record = next.funds.borrowingRecords[0];
  const edited = saveBorrowingRecord(next, 'editor', { ...command(next, { id: record.id, version: record.version, amountMinor: 1 }), operationId: 'borrow-2' });
  const events = edited.payload.funds.events;
  expect(events).toHaveLength(2);
  expect(events[0].voided).toBe(true);
  expect(events[1]).toMatchObject({ amountMinor: 1 });
  expect(events[1].voided).not.toBe(true);
  expect(fundsBalanceMinor(edited.payload, 'a1')).toBe(1000000 - 1);
  // 绕过受控命令直接篡改已入账记录仍被整包写保护拒绝。
  expect(() => protectReconciledFundsHistory(next, { ...next, funds: { ...next.funds, borrowingRecords: [{ ...record, amountMinor: 400000 }] } })).toThrow(/不可直接修改/);
  // 同一 operationId 重放返回原结果，不重复入账。
  const replay = saveBorrowingRecord(next, 'editor', command(payload));
  expect(replay.replay).toBe(true);
  expect(replay.payload.funds.events).toHaveLength(1);
});
