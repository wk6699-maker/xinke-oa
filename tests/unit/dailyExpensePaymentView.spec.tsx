/**
 * 票 03：日常费用列表付款进度与「登记付款」弹窗。
 *
 * 三层盯：
 * 1. 弹窗静态结构——汇总行、明细表、内嵌表单自上而下；没有待付金额时不出现表单整块。
 * 2. 明细如实展示——驳回明细标出「已驳回」，凭证给链接，字段顺序与票面一致。
 * 3. 校验与幂等——金额边界、必填项，以及网络失败重试复用同一个 operationId。
 */
import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  DailyExpensePaymentView,
  type DailyExpensePaymentSummary,
} from '../../src/components/DailyExpensePayment';
import { dailyExpensePaymentOperation, dailyExpensePaymentSubmitIssue, type DailyExpensePaymentDraft } from '../../src/services/dailyExpensePayment';
import type { Attachment } from '../../src/types/domain';

const proof: Attachment = { id: 'upload-aaaa1111bbbb.png', name: 'proof.png', url: '/uploads/upload-aaaa1111bbbb.png', mime: 'image/png', size: 128 };
const payment = { id: 'payment', amount: 50, date: '2026-11-26', method: '现金', accountId: 'acct-cash', accountName: '现金备用金', note: '报销', attachments: [proof], operatorId: 'admin', operatorName: 'Admin' };

const draft = (overrides: Partial<DailyExpensePaymentDraft> = {}): DailyExpensePaymentDraft => ({
  amount: '50', date: '2026-11-26', method: '现金', note: '', attachments: [proof], accountId: '', ...overrides,
});

function render({
  summary = { amountMinor: 10000, paidMinor: 5000, remainingMinor: 5000, status: 'partial' } as DailyExpensePaymentSummary | undefined,
  history = [{ ...payment, status: 'pending' as const }],
  formOpen = false,
  formDraft = draft(),
  error = '',
  busy = false,
  accountId = '',
} = {}) {
  return renderToStaticMarkup(<DailyExpensePaymentView
    docId="2026112600001" expenseType="办公费" reimburser="Alice"
    summary={summary} history={history} error={error} busy={busy} formOpen={formOpen}
    draft={formDraft} accountId={accountId}
    onClose={() => {}} onOpenForm={() => {}} onCancelForm={() => {}}
    onDraftChange={() => {}} onAccountChange={() => {}} onUpload={() => {}} onRemoveAttachment={() => {}} onSubmit={() => {}}
  />);
}

it('lays the summary, the payment history and the form out from top to bottom', () => {
  const html = render({ formOpen: true });
  const context = html.indexOf('2026112600001 · 办公费 · Alice');
  const summary = html.indexOf('费用金额');
  const table = html.indexOf('aria-label="日常费用付款明细表"');
  const form = html.indexOf('daily-expense-payment-form');
  expect(context).toBeGreaterThan(-1);
  expect(summary).toBeGreaterThan(context);
  expect(table).toBeGreaterThan(summary);
  expect(form).toBeGreaterThan(table);
  for (const label of ['费用金额', '已付金额', '待付金额', '付款状态']) expect(html).toContain(label);
  expect(html).toContain('¥100.00');
  expect(html).toContain('¥50.00');
  expect(html).toContain('未付清');
});

it('lists each payment with its own date, amount, method, vouchers and reject verdict', () => {
  const html = render();
  for (const label of ['付款日期', '金额', '方式', '备注', '附件', '经办人', '状态']) expect(html).toContain(label);
  expect(html).toContain('2026-11-26');
  expect(html).toContain('50.00');
  // 票 36：明细的「方式」列显示真实资金账户名，不再显示方式文字。
  expect(html).toContain('现金备用金');
  expect(html).not.toContain('<td>现金</td>');
  expect(html).toContain('报销');
  expect(html).toContain('href="/uploads/upload-aaaa1111bbbb.png"');
  expect(html).toContain('Admin');
  expect(html).toContain('待补录');
  const rejected = render({ history: [{ ...payment, status: 'rejected' as const }] });
  expect(rejected).toContain('已驳回');
  expect(rejected).toContain('funds-rejected-status');
});

it('offers the form and its fields only while a balance remains', () => {
  const noBalance = render({ summary: { amountMinor: 5000, paidMinor: 5000, remainingMinor: 0, status: 'paid' } });
  expect(noBalance).not.toContain('daily-expense-payment-form');
  expect(noBalance).not.toContain('aria-label="登记付款"');
  const button = render();
  expect(button).toContain('登记付款');
  expect(button).not.toContain('daily-expense-payment-form');
  const form = render({ formOpen: true });
  for (const label of ['付款金额', '付款日期', '付款方式', '付款备注', '付款凭证']) expect(form).toContain(label);
  expect(form).toContain('type="file"');
  expect(form).toContain('保存付款');
  // 登记只落待核实明细，钱在核实环节才出账：按钮不再分「申请/保存」两种文案。
  expect(form).not.toContain('提交付款申请');
  expect(render({ error: '费用或付款明细已变化，请刷新后重试' })).toContain('费用或付款明细已变化，请刷新后重试');
});

it('blocks invalid amounts and missing required fields before submitting', () => {
  expect(dailyExpensePaymentSubmitIssue(draft({ amount: '' }), 5000)).toBe('付款金额须为最多两位小数的金额');
  expect(dailyExpensePaymentSubmitIssue(draft({ amount: '0' }), 5000)).toBe('付款金额须大于零');
  expect(dailyExpensePaymentSubmitIssue(draft({ amount: '50.001' }), 5000)).toBe('付款金额须为最多两位小数的金额');
  expect(dailyExpensePaymentSubmitIssue(draft({ amount: '60' }), 5000)).toContain('付款金额不得超过待付金额 50.00');
  expect(dailyExpensePaymentSubmitIssue(draft({ date: '' }), 5000)).toBe('请选择付款日期');
  expect(dailyExpensePaymentSubmitIssue(draft({ method: '' }), 5000)).toBe('请选择付款方式');
  expect(dailyExpensePaymentSubmitIssue(draft({ attachments: [] }), 5000)).toBe('请上传付款凭证');
  expect(dailyExpensePaymentSubmitIssue(draft(), 5000)).toBe('');
});

it('reuses one operation id for an identical retry and switches it only when the payload changes', () => {
  let sequence = 0;
  const next = () => `operation-${++sequence}`;
  const context = { id: 'expense', fingerprint: 'fingerprint-a' };
  const first = dailyExpensePaymentOperation(draft(), context, undefined, next);
  const retry = dailyExpensePaymentOperation(draft(), context, { signature: first.signature, operationId: first.operationId }, next);
  expect(retry.operationId).toBe(first.operationId);
  const changedAmount = dailyExpensePaymentOperation(draft({ amount: '40' }), context, { signature: first.signature, operationId: first.operationId }, next);
  expect(changedAmount.operationId).not.toBe(first.operationId);
  const changedFingerprint = dailyExpensePaymentOperation(draft(), { id: 'expense', fingerprint: 'fingerprint-b' }, undefined, next);
  expect(changedFingerprint.operationId).not.toBe(changedAmount.operationId);
  // 审批流路径没有资金请求注入账户，所选账户必须随载荷提交，否则后端只能退回费用上那个可能为空的账户。
  const withAccount = dailyExpensePaymentOperation(draft({ accountId: 'bank-1' }), context, undefined, next);
  expect(withAccount.data.accountId).toBe('bank-1');
});
