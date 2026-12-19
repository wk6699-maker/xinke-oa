/**
 * 票 02：日常费用录入与付款、附件解耦。
 *
 * 分三层盯：
 * 1. 弹窗静态渲染——没有付款状态下拉、付款账户与附件上传区，只留费用本身的字段。
 * 2. 载荷映射——新建一律 `payment: null`、不带附件；编辑保住原有付款状态与账户、附件原样带回。
 * 3. 真后端——只有录入权限（无 `dailyExpensePay`）的账号能保存；登记付款仍要 `dailyExpensePay`；
 *    已登记付款的守卫、历史附件保留不变。
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import DailyExpenseModal from '../../src/components/DailyExpenseModal';
import { dailyExpenseSaveData, type DailyExpenseFormDraft } from '../../src/services/dailyExpensePaymentDraft';
import { saveDailyExpenseForReview, payDailyExpense, dailyExpensePaymentView } from '../../server/daily-expense-payments.mjs';
import { requireFundsAccount } from '../../server/funds-accounts.mjs';
import { permits, paymentAttachments } from '../../server/inventory.mjs';
import { dailyExpensePaymentTotals } from '../../shared/payment-status.mjs';

const proof = [{ id: 'upload-aaaa1111bbbb.png', name: 'proof.png', url: '/uploads/upload-aaaa1111bbbb.png' }];

const form = (overrides: Partial<DailyExpenseFormDraft> = {}): DailyExpenseFormDraft => ({
  docId: 'EXP-0001',
  recordDate: '2026-11-20',
  expenseType: '办公费',
  reimburser: 'Admin',
  amount: '100',
  note: '买纸',
  ...overrides,
});

function render({ modal = 'new' as const, draft = form() } = {}) {
  return renderToStaticMarkup(
    <DailyExpenseModal
      dailyExpenseModal={modal}
      formDailyExpense={draft}
      setFormDailyExpense={() => {}}
      dailyExpenseTypes={['办公费']}
      reimbursers={['Admin']}
      dailyExpenseSaving={false}
      onClose={() => {}}
      onSave={() => {}}
    />,
  );
}

function expense(overrides: Record<string, unknown> = {}) {
  return {
    id: 'dexp-1',
    docId: 'EXP-0001',
    recordDate: '2026-11-20',
    expenseType: '办公费',
    reimburser: 'Admin',
    amount: 100,
    note: '买纸',
    attachments: proof,
    accountId: 'cash',
    method: '现金',
    operatorId: 'admin',
    operatorName: 'Admin',
    createdAt: '2026-11-20 10:00:00',
    ...overrides,
  } as any;
}

describe('日常费用弹窗只剩费用本身', () => {
  it('新建弹窗没有付款状态、付款账户与附件上传', () => {
    const html = render();
    expect(html).toContain('添加日常费用');
    expect(html).not.toContain('付款状态');
    expect(html).not.toContain('日常费用付款状态');
    expect(html).not.toContain('日常费用付款账户');
    expect(html).not.toContain('付款账户');
    expect(html).not.toContain('type="file"');
    expect(html).not.toContain('费用凭证');
  });

  it('编辑弹窗同样没有付款与附件控件，只留费用字段', () => {
    const html = render({ modal: { ...expense(), paymentRecords: [] } as any });
    expect(html).toContain('编辑日常费用');
    expect(html).not.toContain('付款状态');
    expect(html).not.toContain('付款账户');
    expect(html).not.toContain('type="file"');
    expect(html).toContain('保存日常费用');
  });

  it('编辑被驳回的费用仍显示驳回原因', () => {
    const html = render({ modal: expense({ paymentRecords: [{ id: 'p1', status: 'rejected', rejectionReason: '账户不对' }] }) as any });
    expect(html).toContain('驳回原因：账户不对');
  });
});

describe('保存载荷：新建不付款，编辑保住原状态与原附件', () => {
  it('新建一律 payment: null，不带账户与方式，附件为空数组', () => {
    const data = dailyExpenseSaveData({ form: form(), existing: null });
    expect(data.payment).toBeNull();
    expect(data.attachments).toEqual([]);
    expect('accountId' in data).toBe(false);
    expect('method' in data).toBe(false);
    expect(data).toMatchObject({ recordDate: '2026-11-20', expenseType: '办公费', reimburser: 'Admin', amount: '100', note: '买纸' });
  });

  it('同一份表单翻出的载荷是确定的，幂等键不会因为重算而漂移', () => {
    const once = JSON.stringify(dailyExpenseSaveData({ form: form(), existing: null }));
    const twice = JSON.stringify(dailyExpenseSaveData({ form: form(), existing: null }));
    expect(once).toBe(twice);
  });

  it('编辑没有付款明细的费用时显式不付款，附件原样带回', () => {
    const existing = expense();
    const data = dailyExpenseSaveData({ form: form(), existing });
    expect(data.payment).toBeNull();
    expect(data.attachments).toEqual(proof);
    expect(data.id).toBe('dexp-1');
    expect('revision' in data).toBe(true);
  });

  it('编辑带付款明细的费用时不传 payment，带原账户与方式，附件原样', () => {
    const existing = expense({ paymentRecords: [{ id: 'p1', amount: 100, date: '2026-11-20', method: '现金', accountId: 'cash', fundsSubmitted: true, status: 'rejected', version: 2 }] });
    const data = dailyExpenseSaveData({ form: form(), existing });
    expect('payment' in data).toBe(false);
    expect(data.accountId).toBe('cash');
    expect(data.method).toBe('现金');
    expect(data.attachments).toEqual(proof);
  });

  it('历史没有附件字段的旧费用编辑时不带附件', () => {
    const existing = expense({ attachments: undefined });
    const data = dailyExpenseSaveData({ form: form(), existing });
    expect(data.attachments).toEqual([]);
  });
});

describe('真后端：保存只认录入权限，登记付款仍要付款权限', () => {
  const base = () => ({
    users: [
      { id: 'admin', name: 'Admin', role: '管理员', status: '正常' },
      { id: 'clerk', name: '录入员', role: '操作员', status: '正常', permissionGroupId: 'entry' },
    ],
    permissionGroups: [{ id: 'entry', name: '录入员', permissions: ['dailyExpenses', 'dailyExpenseCreate', 'dailyExpenseEdit'] }],
    dailyExpenses: [],
    inventory: { financeWorkflow: { enabled: true } },
    funds: {
      schemaVersion: 1, version: 1, entries: [], audit: [], operations: {},
      accounts: [{ id: 'cash', name: '备用金', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 100000, grants: [] }],
    },
  });

  const save = (payload: any, data: any, operationId = 'save-1', userId = 'admin') =>
    saveDailyExpenseForReview(payload, userId, { type: 'dailyExpense.save', operationId, data }, {
      permits, paymentAttachments, requireFundsAccount,
    });

  it('没有 dailyExpensePay 的账号可以新建日常费用，保存后未付款、无附件', () => {
    const payload = base();
    const outcome = save(payload, dailyExpenseSaveData({ form: form(), existing: null }), 'clerk-new', 'clerk');
    const saved = outcome.payload.dailyExpenses[0];
    expect(saved).toMatchObject({ amount: 100, expenseType: '办公费', reimburser: 'Admin', operatorId: 'clerk' });
    expect(saved.paymentRecords).toEqual([]);
    expect(saved.attachments).toEqual([]);
    expect(saved.accountId).toBeUndefined();
    expect(saved.method).toBeUndefined();
    expect(dailyExpensePaymentTotals(saved).status).toBe('unpaid');
  });

  it('没有 dailyExpensePay 的账号可以编辑自己权限内的日常费用，原付款状态与历史附件保留', () => {
    const payload = base();
    payload.dailyExpenses.push(expense() as never);
    const outcome = save(payload, dailyExpenseSaveData({ form: form({ note: '改个备注' }), existing: payload.dailyExpenses[0] as any }), 'clerk-edit', 'clerk');
    const saved = outcome.payload.dailyExpenses[0];
    expect(saved.note).toBe('改个备注');
    expect(saved.attachments).toEqual(proof);
    expect(saved.paymentRecords).toEqual([]);
  });

  it('没有 dailyExpensePay 的账号不能登记日常费用付款', () => {
    const payload = base();
    const saved = save(payload, dailyExpenseSaveData({ form: form(), existing: null }), 'clerk-new', 'clerk').payload;
    const before = structuredClone(saved);
    const command = {
      type: 'dailyExpense.pay', operationId: 'clerk-pay',
      data: { id: saved.dailyExpenses[0].id, fingerprint: dailyExpensePaymentView(saved, 'admin', saved.dailyExpenses[0].id).fingerprint,
        amount: '60', date: '2026-11-20', method: '现金', attachments: proof },
    };
    expect(() => payDailyExpense(saved, 'clerk', command, { permits, paymentAttachments })).toThrow('FORBIDDEN');
    expect(saved).toEqual(before);
  });

  it('没有任何日常费用权限的账号仍被拒绝保存', () => {
    const payload = base();
    payload.users.push({ id: 'nobody', name: '无权限', role: '操作员', status: '正常', permissionGroupId: 'empty' } as never);
    payload.permissionGroups.push({ id: 'empty', name: '无权限', permissions: ['inventory'] } as never);
    expect(() => save(payload, dailyExpenseSaveData({ form: form(), existing: null }), 'nobody-save', 'nobody')).toThrow('FORBIDDEN');
    expect(payload.dailyExpenses).toHaveLength(0);
  });

  it('已登记付款的费用仍被守卫拒绝直接修改', () => {
    const payload = base();
    payload.dailyExpenses.push(expense({ paymentRecords: [{ id: 'p1', amount: 100, date: '2026-11-20', method: '现金', accountId: 'cash', fundsSubmitted: true, status: 'pending', version: 1 }] }) as never);
    expect(() => save(payload, dailyExpenseSaveData({ form: form({ note: '改个备注' }), existing: payload.dailyExpenses[0] as any }), 'blocked', 'admin')).toThrow('已登记付款的日常费用不可直接修改');
    expect(payload.dailyExpenses[0].note).toBe('买纸');
  });

  it('老调用方仍可传付款与附件：保存后带一笔已入账的首笔付款', () => {
    const payload = base();
    const data = { recordDate: '2026-11-20', expenseType: '办公费', reimburser: 'Admin', amount: '100', note: '买纸', attachments: proof,
      payment: { amount: '100', date: '2026-11-20', accountId: 'cash', method: '现金' } };
    const outcome = save(payload, data, 'legacy');
    const saved = outcome.payload.dailyExpenses[0];
    expect(saved.paymentRecords).toHaveLength(1);
    // 票 04：首笔付款登记即入账，明细直接是已入账形状。
    expect(saved.paymentRecords[0]).toMatchObject({ amount: 100, accountId: 'cash', method: '现金', status: 'verified', version: 1 });
    expect(saved.attachments).toEqual(proof);
  });

  it('同一幂等键重放不重复建费用', () => {
    let payload = base();
    const data = dailyExpenseSaveData({ form: form(), existing: null });
    payload = save(payload, data, 'save-9').payload;
    const replay = save(payload, data, 'save-9');
    expect(replay.replay).toBe(true);
    expect(replay.payload.dailyExpenses).toHaveLength(1);
  });
});
