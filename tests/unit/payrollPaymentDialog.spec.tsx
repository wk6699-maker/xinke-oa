import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PayrollPaymentForm, payrollPaymentIssue, payrollPaymentMissing, payrollPaymentSubmitIssue, type PayrollPaymentDraft, type PayrollPaymentHistoryRow } from '../../src/components/PayrollPaymentDialog';

const record = { id: 'record-1', employeeName: '王科', month: '2026-11', recordNumber: 'GZ-202611-00001', note: '工资记录备注' };
const context = { id: 'record-1', docId: 'GZ-202611-00001', amountMinor: 800000, paidMinor: 300000, remainingMinor: 500000 };

const draft = (extra: Partial<PayrollPaymentDraft> = {}): PayrollPaymentDraft => ({
  amount: '5000.00', date: '2026-11-20', method: '银行转账', accountId: 'account-bank', note: '', attachments: [], ...extra,
});

const historyRow = (extra: Partial<PayrollPaymentHistoryRow> = {}): PayrollPaymentHistoryRow => ({
  id: 'payment-1', date: '2026-11-20', amount: 3000, method: '银行转账', note: '第一期',
  accountId: 'account-bank', accountName: '工商银行基本户',
  attachments: [], operatorId: 'admin', operatorName: 'Admin', status: 'pending', ...extra,
});

function render(extra: Partial<Parameters<typeof PayrollPaymentForm>[0]> = {}) {
  return renderToStaticMarkup(<PayrollPaymentForm
    record={record} context={context} loaded history={[historyRow()]} draft={draft()} busy={false} error="" canSubmit
    formOpen onChange={() => {}} onUpload={() => {}} onRemoveAttachment={() => {}} onOpenForm={() => {}}
    onCancelForm={() => {}} onClose={() => {}} onSubmit={() => {}}
    {...extra}
  />);
}

// 弹窗与日常费用付款弹窗同形：汇总 → 明细表 → 内嵌登记表单，表单默认收起。
function renderClosed(extra: Partial<Parameters<typeof PayrollPaymentForm>[0]> = {}) {
  return render({ formOpen: false, ...extra });
}

it('shows the salary total, what is already registered and what is left', () => {
  const html = renderClosed();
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

// 付款凭证按钮必须是 label：span 不会把点击转给里面的隐藏 file input，点了没反应。
it('opens the file picker from 付款凭证 by wrapping the input in a label', () => {
  const html = render();
  expect(html).toContain('<label class="secondary-btn attachment-upload-btn">');
  expect(html).toContain('付款凭证<input hidden="" type="file"');
  expect(html).not.toContain('<span class="secondary-btn');
});

// 没有附件时不渲染 .record-attachments：它自带边框与底色，空着就是付款凭证后面那个空方块。
it('renders no empty attachment box before any voucher is uploaded', () => {
  expect(render({ history: [] })).not.toContain('record-attachments');
  const withFile = render({ draft: draft({ attachments: [{ id: 'a1', name: '凭证.txt', url: '/u/a1', mime: 'text/plain', size: 5 }] }) });
  expect(withFile).toContain('record-attachments');
  expect(withFile).toContain('凭证.txt');
});

// 票 04：工资记录页签上的付款弹窗要与日常费用付款弹窗同形——汇总、明细表、内嵌表单三段。
it('lays out the three sections of the daily-expense payment dialog: summary, history, embedded form', () => {
  const closed = renderClosed();
  expect(closed).toContain('aria-label="工资付款明细表"');
  for (const label of ['付款日期', '金额', '方式', '备注', '附件', '经办人', '状态']) {
    expect(closed).toContain(label);
  }
  expect(closed).toContain('2026-11-20');
  expect(closed).toContain('3000.00');
  expect(closed).toContain('待补录');
  // 表单收起时只剩「登记付款」入口，付款字段一概不渲染。
  expect(closed).toContain('登记付款');
  expect(closed).not.toContain('付款金额');
  // 展开后表单在明细表之下，明细表仍在。
  const opened = render();
  expect(opened).toContain('aria-label="工资付款明细表"');
  expect(opened.indexOf('工资付款明细表')).toBeLessThan(opened.indexOf('付款金额'));
});

it('marks a rejected installment and keeps the empty-state row when nothing is registered', () => {
  expect(renderClosed({ history: [historyRow({ status: 'rejected' })] })).toContain('funds-rejected-status');
  expect(renderClosed({ history: [historyRow({ status: 'verified' })] })).toContain('已入账');
  expect(renderClosed({ history: [] })).toContain('暂无付款记录');
});

it('hides the 登记付款 entry once the whole wage is registered', () => {
  const settled = { amountMinor: 800000, paidMinor: 800000, remainingMinor: 0 };
  const html = renderClosed({ context: settled });
  expect(html).not.toContain('登记付款</button>');
});

// 上下文没回来时按钮必须已经在，否则点它的用例与用户都会点空；用禁用代替消失。
it('renders the 登记付款 entry disabled while the payment context is still loading', () => {
  const html = renderClosed({ loaded: false, context: { amountMinor: 0, paidMinor: 0, remainingMinor: 0 } });
  expect(html).toContain('payroll-payment-add');
  expect(html).toMatch(/class="secondary-btn payroll-payment-add" disabled/);
});


// 票 26：明细表「方式」列直接显示真实账户名（不再显示「银行转账」这类方式文字或占位「—」），
// 「备注」列显示工资记录自己的备注；弹窗宽度独立于工资编辑弹窗。
it('shows the real account name in the 方式 column instead of the payment method', () => {
  const html = renderClosed();
  expect(html).toContain('工商银行基本户');
  expect(html).not.toContain('银行转账');
  // 没有账户名时退回账户 id，再没有才显示占位。
  expect(renderClosed({ history: [historyRow({ accountName: '', accountId: 'account-9' })] })).toContain('account-9');
  expect(renderClosed({ history: [historyRow({ accountName: '', accountId: '' })] })).toContain('<td>-</td>');
});

it('shows the payroll record note in the 备注 column, not the payment note', () => {
  const html = renderClosed();
  expect(html).toContain('工资记录备注');
  expect(html).not.toContain('第一期');
  // 工资记录没有备注时显示占位。
  expect(renderClosed({ record: { ...record, note: '   ' } })).toContain('<td>-</td>');
});

it('marks the payment dialog with its own class so its width can be widened without touching the salary editor', () => {
  expect(renderClosed()).toContain('class="modal payroll-modal payroll-editor payroll-payment-dialog"');
});
