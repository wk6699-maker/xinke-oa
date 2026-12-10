import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PayrollPaymentForm, payrollPaymentIssue, payrollPaymentMissing, payrollPaymentSubmitIssue, type PayrollPaymentDraft } from '../../src/components/PayrollPaymentDialog';

const record = { id: 'record-1', employeeName: '王科', month: '2026-11', recordNumber: 'GZ-202611-00001' };
const context = { id: 'record-1', docId: 'GZ-202611-00001', amountMinor: 800000, paidMinor: 300000, remainingMinor: 500000 };

const draft = (extra: Partial<PayrollPaymentDraft> = {}): PayrollPaymentDraft => ({
  amount: '5000.00', date: '2026-11-20', method: '银行转账', accountId: 'account-bank', note: '', attachments: [], ...extra,
});

function render(extra: Partial<Parameters<typeof PayrollPaymentForm>[0]> = {}) {
  return renderToStaticMarkup(<PayrollPaymentForm
    record={record} context={context} draft={draft()} busy={false} error="" canSubmit
    onChange={() => {}} onUpload={() => {}} onRemoveAttachment={() => {}} onClose={() => {}} onSubmit={() => {}}
    {...extra}
  />);
}

it('shows the salary total, what is already registered and what is left', () => {
  const html = render();
  expect(html).toContain('应发');
  expect(html).toContain('8,000.00');
  expect(html).toContain('已登记');
  expect(html).toContain('3,000.00');
  expect(html).toContain('未登记');
  expect(html).toContain('5,000.00');
  expect(html).toContain('王科');
  expect(html).toContain('2026-11');
});

it('offers the six registration fields and nothing about editing salary amounts', () => {
  const html = render();
  expect(html).toContain('付款金额');
  expect(html).toContain('付款日期');
  expect(html).toContain('付款方式');
  expect(html).toContain('付款凭证');
  expect(html).toContain('付款备注');
  expect(html).toContain('aria-label="工资付款方式"');
  // 工资九项属于编辑弹窗，登记付款弹窗里不该出现。
  expect(html).not.toContain('基本工资');
  expect(html).not.toContain('个人所得税');
});

// 一进表单账户、日期、凭证都是空的，这时不该先报错——用户还没开始填。
it('keeps 还没填完 out of the inline issue so a fresh form shows no red text', () => {
  const fresh = draft({ date: '', accountId: '', attachments: [] });
  expect(payrollPaymentIssue(fresh, context)).toBe('');
  expect(payrollPaymentMissing(fresh)).toBe('请选择付款账户');
  // 缺项按「账户 → 日期 → 凭证」的顺序只报第一条，提交时一次说一件事。
  expect(payrollPaymentMissing(draft({ date: '', attachments: [] }))).toBe('请选择付款日期');
  expect(payrollPaymentMissing(draft({ attachments: [] }))).toBe('请上传付款凭证');
  expect(payrollPaymentMissing(draft({ attachments: [{ id: 'a1', name: '凭证.txt', url: '/u/a1', mime: 'text/plain', size: 5 }] }))).toBe('');
  // 提交前的完整校验把两类问题合起来：先报填错的，再报没填完的。
  expect(payrollPaymentSubmitIssue(fresh, context)).toBe('请选择付款账户');
  expect(payrollPaymentSubmitIssue(draft({ amount: '6000.00' }), context)).toBe('付款金额不得超过未登记金额 5,000.00');
});

it('still reports a wrong amount immediately so the submit button stays honest', () => {
  expect(payrollPaymentIssue(draft({ amount: '6000.00' }), context)).toBe('付款金额不得超过未登记金额 5,000.00');
  expect(payrollPaymentIssue(draft({ amount: '0' }), context)).toBe('付款金额须大于零');
  expect(payrollPaymentIssue(draft({ amount: '1.234' }), context)).toBe('付款金额须为最多两位小数的金额');
  expect(payrollPaymentIssue(draft(), context)).toBe('');
});

// 空金额是「还没填完」，不是「填错了」：一进表单金额就是空的，报格式错等于一进就红字。
it('treats an empty amount as not-yet-filled instead of a format error', () => {
  expect(payrollPaymentIssue(draft({ amount: '' }), context)).toBe('');
  expect(payrollPaymentIssue(draft({ amount: '   ' }), context)).toBe('');
  // 留空按实发登记（与 placeholder 一致），所以其余字段齐全时提交校验不该因金额为空而拦下。
  expect(payrollPaymentSubmitIssue(draft({ amount: '', attachments: [{ id: 'a1', name: '凭证.txt', url: '/u/a1', mime: 'text/plain', size: 5 }] }), context)).toBe('');
});
