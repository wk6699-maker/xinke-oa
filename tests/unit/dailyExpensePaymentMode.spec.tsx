/**
 * 票 02：添加日常费用时说清付没付。
 *
 * 分三层盯：
 * 1. 弹窗静态渲染——选未付款时付款账户整块不渲染，选已付款才展开；无付款权限时「已付款」不可选。
 * 2. 载荷映射——付款状态翻成后端 `payment` 字段；编辑态绝不凭空生出付款明细。
 * 3. 真后端——把弹窗产出的载荷原样喂给 `saveDailyExpenseForReview`，看落库后的付款明细与状态。
 */
import { describe, expect, it } from 'vitest';
import { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import DailyExpenseModal from '../../src/components/DailyExpenseModal';
import { dailyExpenseSaveData, type DailyExpenseFormDraft } from '../../src/services/dailyExpensePaymentDraft';
import { saveDailyExpenseForReview } from '../../server/daily-expense-payments.mjs';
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
  accountId: 'cash',
  method: '现金',
  payMode: 'unpaid',
  ...overrides,
});

function render({ modal = 'new' as const, draft = form(), canPay = true } = {}) {
  return renderToStaticMarkup(
    <DailyExpenseModal
      dailyExpenseModal={modal}
      formDailyExpense={draft}
      setFormDailyExpense={() => {}}
      dailyExpenseTypes={['办公费']}
      reimbursers={['Admin']}
      dailyExpenseAttachmentInput={createRef<HTMLInputElement>()}
      savedDailyExpenseAttachments={proof}
      pendingDailyExpenseAttachments={[]}
      onAttachmentsChange={() => {}}
      onRemoveSavedAttachment={() => {}}
      onRemovePendingAttachment={() => {}}
      dailyExpenseSaving={false}
      canPay={canPay}
      onClose={() => {}}
      onSave={() => {}}
    />,
  );
}

describe('添加日常费用时的付款状态', () => {
  it('把未付款与已付款排成一个下拉，默认未付款', () => {
    const html = render();
    expect(html).toContain('付款状态');
    expect(html).toContain('未付款');
    expect(html).toContain('已付款');
    expect(html).toContain('aria-label="日常费用付款状态"');
    expect(html).not.toContain('type="radio"');
  });

  it('选未付款时付款账户与付款凭证输入都不渲染', () => {
    const html = render();
    expect(html).not.toContain('日常费用付款账户');
    expect(html).not.toContain('付款凭证');
    // 费用凭证是另一回事，始终在。
    expect(html).toContain('费用凭证必填，选中后立即上传');
  });

  it('选已付款才展开付款账户，并说明费用凭证同时作为付款凭证', () => {
    const html = render({ draft: form({ payMode: 'paid' }) });
    expect(html).toContain('日常费用付款账户');
    expect(html).toContain('费用凭证同时作为付款凭证，必填，选中后立即上传');
  });

  it('没有登记付款权限时「已付款」不可选，并给出提示', () => {
    const html = render({ canPay: false });
    expect(html).toContain('无登记日常费用付款权限');
    expect(html).toMatch(/<option value="paid" disabled/);
  });

  it('有权限时「已付款」可选', () => {
    expect(render()).not.toMatch(/<option value="paid" disabled/);
  });

  it('编辑已有费用时没有付款状态下拉，也就不可能改付款状态', () => {
    const html = render({ modal: { ...expense(), paymentRecords: [] } as any });
    expect(html).not.toContain('付款状态');
    expect(html).not.toContain('aria-label="日常费用付款状态"');
  });
});

describe('付款状态翻成保存载荷', () => {
  it('新建选未付款时显式声明不付款，连表单里残留的账户也不带出去', () => {
    const data = dailyExpenseSaveData({
      form: form({ payMode: 'unpaid', accountId: 'cash', method: '现金' }),
      attachments: proof,
      existing: null,
    });
    expect(data.payment).toBeNull();
    expect('accountId' in data).toBe(false);
    expect('method' in data).toBe(false);
  });

  it('新建选已付款时带一笔与费用同额的付款，账户与方式一路带到后端', () => {
    const data = dailyExpenseSaveData({ form: form({ payMode: 'paid' }), attachments: proof, existing: null });
    expect(data.payment).toEqual({ amount: '100', date: '2026-11-20', method: '现金', accountId: 'cash' });
    expect(data.accountId).toBe('cash');
    expect(data.method).toBe('现金');
  });

  it('同一份表单翻出的载荷是确定的，幂等键不会因为重算而漂移', () => {
    const once = JSON.stringify(dailyExpenseSaveData({ form: form({ payMode: 'paid' }), attachments: proof, existing: null }));
    const twice = JSON.stringify(dailyExpenseSaveData({ form: form({ payMode: 'paid' }), attachments: proof, existing: null }));
    expect(once).toBe(twice);
  });

  it('编辑一条没有付款明细的费用时显式不付款，改备注不会顺手生出付款', () => {
    const data = dailyExpenseSaveData({ form: form({ payMode: 'paid' }), attachments: proof, existing: expense() });
    expect(data.payment).toBeNull();
    expect(data.id).toBe('dexp-1');
    expect('revision' in data).toBe(true);
  });

  it('编辑一条带付款明细的费用时不传 payment，付款状态由后端守卫与撤销流程决定', () => {
    const existing = expense({ paymentRecords: [{ id: 'p1', amount: 100, date: '2026-11-20', method: '现金', accountId: 'cash', fundsSubmitted: true, status: 'rejected', version: 2 }] } as any);
    const data = dailyExpenseSaveData({ form: form({ payMode: 'unpaid' }), attachments: proof, existing });
    expect('payment' in data).toBe(false);
    expect(data.accountId).toBe('cash');
    expect(data.method).toBe('现金');
  });

  it('表单翻过付款状态也翻不出 accountId——未付款就是未付款', () => {
    // 弹窗外壳在切回未付款时不清账户，载荷这里必须自己兜住。
    const data = dailyExpenseSaveData({ form: form({ payMode: 'unpaid', accountId: 'bank-1', method: '银行转账' }), attachments: proof, existing: null });
    expect(JSON.stringify(data)).not.toContain('bank-1');
  });
});

describe('保存后落库的付款明细', () => {
  const base = () => ({
    users: [
      { id: 'admin', name: 'Admin', role: '管理员', status: '正常' },
    ],
    permissionGroups: [],
    dailyExpenses: [],
    inventory: { financeWorkflow: { enabled: true } },
    funds: {
      schemaVersion: 1, version: 1, entries: [], audit: [], operations: {},
      accounts: [{ id: 'cash', name: '备用金', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 100000, grants: [] }],
    },
  });

  const save = (payload: any, data: any, operationId = 'save-1') =>
    saveDailyExpenseForReview(payload, 'admin', { type: 'dailyExpense.save', operationId, data }, {
      permits, paymentAttachments, requireFundsAccount,
    });

  it('选未付款保存后不带任何付款明细，状态是未付款', () => {
    const payload = base();
    const data = dailyExpenseSaveData({ form: form({ payMode: 'unpaid' }), attachments: proof, existing: null });
    const outcome = save(payload, data);
    const saved = outcome.payload.dailyExpenses[0];
    expect(saved.paymentRecords).toEqual([]);
    expect(dailyExpensePaymentTotals(saved).status).toBe('unpaid');
  });

  it('选已付款保存后带一笔与费用同额、待核实的付款明细', () => {
    const payload = base();
    const data = dailyExpenseSaveData({ form: form({ payMode: 'paid' }), attachments: proof, existing: null });
    const outcome = save(payload, data);
    const saved = outcome.payload.dailyExpenses[0];
    expect(saved.paymentRecords).toHaveLength(1);
    expect(saved.paymentRecords[0]).toMatchObject({
      amount: 100, date: '2026-11-20', method: '现金', accountId: 'cash',
      fundsSubmitted: true, status: 'pending', version: 1,
    });
    // 已付与待付按明细算：这一笔全额已登记、还没核实，所以票 02 第 4 条要的「未付清」成立。
    const totals = dailyExpensePaymentTotals(saved);
    expect(totals).toMatchObject({ amountMinor: 10000, paidMinor: 10000, remainingMinor: 0, status: 'partial' });
  });

  it('付款账户不存在时整条不落库：费用与付款都没留下', () => {
    const payload = base();
    expect(() => save(payload, dailyExpenseSaveData({ form: form({ payMode: 'paid', accountId: 'ghost' }), attachments: proof, existing: null })))
      .toThrow('资金账户不存在');
    expect(payload.dailyExpenses).toHaveLength(0);
  });

  it('同一幂等键重放不重复建费用', () => {
    let payload = base();
    const data = dailyExpenseSaveData({ form: form({ payMode: 'paid' }), attachments: proof, existing: null });
    payload = save(payload, data, 'save-9').payload;
    const replay = save(payload, data, 'save-9');
    expect(replay.replay).toBe(true);
    expect(replay.payload.dailyExpenses).toHaveLength(1);
  });
});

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
