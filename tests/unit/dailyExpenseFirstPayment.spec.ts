import { describe, expect, it } from 'vitest';
import { saveDailyExpenseForReview, dailyExpensePaymentView, payDailyExpense } from '../../server/daily-expense-payments.mjs';
import { requireFundsAccount } from '../../server/funds-accounts.mjs';
import { permits, paymentAttachments } from '../../server/inventory.mjs';
import { dailyExpensePaymentTotals } from '../../shared/payment-status.mjs';

// 票 01 的第一条：保存费用时一并登记首笔付款，两者要么一起成功、要么一起不成功。
// 这里盯的是「原子性」——付款校验不过时费用不落库，不会留下「费用已存、付款动作丢了」的中间态。
const proof = [{ id: 'upload-aaaa1111bbbb.png', name: 'proof.png', url: '/uploads/upload-aaaa1111bbbb.png' }];
const dependencies = { permits, paymentAttachments, requireFundsAccount };

const base = () => ({
  users: [
    { id: 'admin', name: 'Admin', role: '管理员', status: '正常' },
    { id: 'operator', name: '仓管', role: '操作员', status: '正常', permissionGroupId: 'warehouse' },
  ],
  permissionGroups: [{ id: 'warehouse', name: '仓管', permissions: ['inventory', 'inventoryDrafts'] }],
  dailyExpenses: [],
  inventory: { financeWorkflow: { enabled: true } },
  funds: {
    schemaVersion: 1, version: 1, entries: [], audit: [], operations: {},
    accounts: [{ id: 'cash', name: '备用金', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 100000, grants: [] }],
  },
});

const save = (payload: any, data: any, operationId = 'save-1', userId = 'admin') => saveDailyExpenseForReview(payload, userId, {
  type: 'dailyExpense.save', operationId,
  data: { recordDate: '2026-11-20', expenseType: '办公费', reimburser: 'Admin', note: '买纸', attachments: proof, ...data },
}, dependencies);

describe('registering the first payment together with a new daily expense', () => {
  it('writes the expense and its first payment in one go, already marked as posted', () => {
    const payload = base();
    const { payload: next, result, replay } = save(payload, { amount: '100', payment: { amount: '60', date: '2026-11-20', accountId: 'cash', method: '现金' } });
    expect(replay).toBe(false);
    expect(result).toMatchObject({ amount: 100, accountId: 'cash', method: '现金' });
    expect(result.paymentRecords).toMatchObject([{ amount: 60, accountId: 'cash', method: '现金', status: 'verified', version: 1 }]);
    // 票 04：保存即入账——明细已经写成已入账形状；资金分录由命令入口（inventoryFundsCommand）在同一事务里写入，
    // 这个函数本身只负责业务对象，所以 funds.entries 在这里仍为空。
    expect(next.funds.entries).toHaveLength(0);
    expect(dailyExpensePaymentTotals(next.dailyExpenses[0])).toMatchObject({ paidMinor: 6000, remainingMinor: 4000, status: 'partial' });
    expect(dailyExpensePaymentView(next, 'admin', result.id)).toMatchObject({ amountMinor: 10000, paidMinor: 6000, remainingMinor: 4000, status: 'partial' });
    // 视图必须带指纹：登记命令拿它防止「读到的是旧明细、却按新明细写」。
    const view = dailyExpensePaymentView(next, 'admin', result.id);
    expect(typeof view.fingerprint).toBe('string');
    expect(view.fingerprint.length).toBeGreaterThan(0);
    // 明细一变指纹就变，这是「费用或付款明细已变化，请刷新后重新登记」的依据。
    const afterPay = payDailyExpense(next, 'admin', {
      type: 'dailyExpense.pay', operationId: 'pay-second',
      data: { id: result.id, fingerprint: view.fingerprint, amount: '40', date: '2026-11-21', method: '现金', attachments: proof },
    }, { permits, paymentAttachments }).payload;
    expect(dailyExpensePaymentView(afterPay, 'admin', result.id).fingerprint).not.toBe(view.fingerprint);
    // 两笔都已是已入账形状：金额凑齐，记录就是已付款。
    expect(dailyExpensePaymentView(afterPay, 'admin', result.id)).toMatchObject({ paidMinor: 10000, remainingMinor: 0, status: 'paid' });
  });

  it('leaves no half-written expense behind when the payment itself is invalid', () => {
    const invalid = [
      [{ amount: '0', date: '2026-11-20', accountId: 'cash', method: '现金' }, '付款金额须大于零'],
      [{ amount: '100.01', date: '2026-11-20', accountId: 'cash', method: '现金' }, '不能超过费用金额'],
      [{ amount: '60', date: '2026-11-20', accountId: 'missing', method: '现金' }, '资金账户不存在'],
      [{ amount: '60', date: '2026-11-20', accountId: 'cash', method: '银行转账' }, '付款账户与付款方式不一致'],
      [{ amount: '60', date: '2026-10-31', accountId: 'cash', method: '现金' }, '期初日期'],
      [{ amount: '60', date: '2026-02-30', accountId: 'cash', method: '现金' }, '付款日期不正确'],
    ];
    for (const [payment, message] of invalid as [any, string][]) {
      const payload = base();
      const before = structuredClone(payload);
      expect(() => save(payload, { amount: '100', payment }), message).toThrow(message);
      // 费用、付款明细、幂等记录一处都不许留下。
      expect(payload).toEqual(before);
    }
  });

  it('keeps the whole expense unpaid when the payment is explicitly null', () => {
    const payload = base();
    const { result } = save(payload, { amount: '100', payment: null });
    expect(result.paymentRecords).toEqual([]);
    expect(result.accountId).toBeUndefined();
    expect(result.method).toBeUndefined();
    expect(dailyExpensePaymentTotals(result)).toMatchObject({ paidMinor: 0, status: 'unpaid' });
  });

  it('replays the same operation id without writing a second expense', () => {
    const payload = base();
    const data = { amount: '100', payment: { amount: '60', date: '2026-11-20', accountId: 'cash', method: '现金' } };
    const first = save(payload, data, 'same-id');
    const replay = save(first.payload, data, 'same-id');
    expect(replay.replay).toBe(true);
    expect(replay.result).toEqual(first.result);
    expect(replay.payload.dailyExpenses).toHaveLength(1);
    expect(() => save(first.payload, { ...data, note: '改了备注' }, 'same-id')).toThrow('操作ID已用于不同请求');
  });

  it('refuses the save for an account without the daily expense permissions', () => {
    const payload = base();
    expect(() => save(payload, { amount: '100', payment: { amount: '100', date: '2026-11-20', accountId: 'cash', method: '现金' } }, 'no-perm', 'operator')).toThrow('FORBIDDEN');
    expect(payload.dailyExpenses).toHaveLength(0);
  });

  it('refuses the register command for an account without the daily expense permissions', () => {
    // 两条命令各守一次门：保存时登记首笔与事后登记下一笔，权限不足都拒绝，且状态不变。
    const { payload, result } = save(base(), { amount: '100', payment: null });
    const before = structuredClone(payload);
    const command = {
      type: 'dailyExpense.pay', operationId: 'pay-denied',
      data: { id: result.id, fingerprint: dailyExpensePaymentView(payload, 'admin', result.id).fingerprint,
        amount: '60', date: '2026-11-20', method: '现金', attachments: proof },
    };
    expect(() => payDailyExpense(payload, 'operator', command, { permits, paymentAttachments })).toThrow('FORBIDDEN');
    expect(payload).toEqual(before);
  });

  it('keeps the legacy shape when no payment object is given at all', () => {
    // 不传 payment 沿用旧行为：按费用全额登记一笔付款，老调用方不用改。
    const { result } = save(base(), { amount: '100', accountId: 'cash', method: '现金' });
    expect(result.paymentRecords).toMatchObject([{ amount: 100, status: 'verified' }]);
    // 票 04：登记即入账，全额登记就是已付款。
    expect(dailyExpensePaymentTotals(result)).toMatchObject({ paidMinor: 10000, status: 'paid' });
  });
});
