/**
 * 登记工资弹窗的款项状态二选一：选未付款只存工资数据，选已付款同屏展开付款字段。
 * 静态渲染没有交互，所以由 initialForm 注入弹窗打开后的状态。
 */
import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PayrollPanel, type PayrollEditorForm } from '../../src/components/PayrollPanel';
import { emptyPayrollPaymentDraft } from '../../src/components/PayrollPaymentDialog';
import type { PermissionKey } from '../../src/types/domain';

type ApiFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const apiFetch = (async () => new Response('{}')) as unknown as ApiFetch;

// 面板默认按当月筛选，夹具月份跟当月对齐。
const currentMonth = new Date().toLocaleDateString('sv-SE').slice(0, 7);

const form = (overrides: Partial<PayrollEditorForm> = {}): PayrollEditorForm => ({
  base: 8000, performance: 0, allowance: 0, bonus: 0, other: 0,
  absence: 0, insurance: 0, housingFund: 0, tax: 0,
  employeeId: 'u1', month: currentMonth, note: '', ...overrides,
});

function render(permissions: PermissionKey[], initialForm?: PayrollEditorForm) {
  return renderToStaticMarkup(<PayrollPanel apiFetch={apiFetch} userId="u1"
    canAccess={(key: PermissionKey) => permissions.includes(key)}
    initialData={{ records: [], employees: [{ id: 'u1', name: '王科', username: 'wangke' }] }}
    initialForm={initialForm} />);
}

const editor = ['payroll', 'payrollEdit', 'payrollPay'] as PermissionKey[];

it('offers 未付款 and 已付款 as a dropdown on a new record and starts on 未付款', () => {
  const html = render(editor, form());
  expect(html).toContain('款项状态');
  expect(html).toContain('未付款');
  expect(html).toContain('已付款');
  // 款项状态是下拉，不是并排单选。
  expect(html).toContain('aria-label="工资款项状态"');
  expect(html).not.toContain('type="radio"');
  // 默认未付款：付款字段一个都不该出现，登记弹窗与改造前一致。
  // 用 aria-label 定位而不是文案——列表表头里本来就有「发放日期」四个字。
  expect(html).not.toContain('付款信息');
  expect(html).not.toContain('工资付款金额');
  expect(html).not.toContain('工资发放日期');
  expect(html).not.toContain('上传工资付款凭证');
});

it('puts 款项状态 on the same row as 工资月份 and 员工', () => {
  const html = render(editor, form());
  // 三者在同一个表单网格里，且是登记态的 3 列布局。
  expect(html).toContain('payroll-form-basic');
  const basic = html.slice(html.indexOf('基本信息'), html.indexOf('收入项目'));
  expect(basic).toContain('工资月份');
  expect(basic).toContain('款项状态');
  expect(basic).toContain('员工');
});

it('expands the four payment fields once 已付款 is chosen', () => {
  const html = render(editor, form({ mode: 'paid', payment: emptyPayrollPaymentDraft('8000.00') }));
  expect(html).toContain('付款信息');
  expect(html).toContain('工资付款金额');
  expect(html).toContain('工资发放日期');
  expect(html).toContain('工资付款账户');
  expect(html).toContain('上传工资付款凭证');
  // 付款方式由账户类型带出，不再单独占一个只读字段。
  expect(html).not.toContain('工资付款方式');
  // 金额默认等于实发工资。
  expect(html).toContain('value="8000.00"');
});

it('places 备注 below 付款信息', () => {
  const html = render(editor, form({ mode: 'paid', payment: emptyPayrollPaymentDraft('8000.00') }));
  // 列表表头里也有「备注」两个字，所以用备注的 textarea 定位。
  expect(html.indexOf('备注<textarea')).toBeGreaterThan(html.indexOf('付款信息'));
});

it('opens the file picker from 付款凭证 by wrapping the input in a label', () => {
  const html = render(editor, form({ mode: 'paid', payment: emptyPayrollPaymentDraft('8000.00') }));
  // label 包裹隐藏 input 才能把点击转给文件选择框；span 包裹点不动。
  const upload = html.slice(html.indexOf('payroll-payment-upload'), html.indexOf('record-attachments'));
  expect(upload).toContain('<label class="secondary-btn attachment-upload-btn">');
  expect(upload).toContain('付款凭证<input hidden="" type="file"');
  expect(upload).not.toContain('<span class="secondary-btn');
});

it('keeps 保存并登记付款 clickable on a fresh 已付款 form and shows no red text yet', () => {
  const html = render(editor, form({ mode: 'paid', payment: emptyPayrollPaymentDraft('8000.00') }));
  // 刚展开付款信息时账户、日期、凭证都还空着：这不是填错，红字与灰按钮都该等点提交再说。
  expect(html).not.toContain('请上传付款凭证');
  expect(html).not.toContain('请选择付款账户');
  expect(html).not.toContain('payroll-error');
  // 按钮标签在文案前面，取文案前最后一个 <button 开标签。
  const label = html.indexOf('保存并登记付款');
  const button = html.slice(html.lastIndexOf('<button', label), html.indexOf('>', html.lastIndexOf('<button', label)) + 1);
  expect(button).toContain('<button class="primary small-btn"');
  expect(button).not.toContain('disabled');
});

it('leaves the native constraint attributes off the payment amount so our own message is the one users see', () => {
  // required/min/max 会让浏览器抢在前端校验之前拦住提交，只弹原生气泡——用户看不到「请选择付款账户」这类提示。
  // 金额留空按实发登记，填错由 paymentIssue 负责，所以这两个字段都不该挂原生校验属性。
  const html = render(editor, form({ mode: 'paid', payment: emptyPayrollPaymentDraft('') }));
  const tagOf = (marker: string) => {
    const at = html.indexOf(marker);
    return html.slice(html.lastIndexOf('<input', at), html.indexOf('>', at) + 1);
  };
  const amountTag = tagOf('aria-label="工资付款金额"');
  expect(amountTag).toContain('<input');
  expect(amountTag).not.toContain('required');
  expect(amountTag).not.toContain('min=');
  expect(amountTag).not.toContain('max=');
  const dateTag = tagOf('aria-label="工资发放日期"');
  expect(dateTag).toContain('<input');
  expect(dateTag).not.toContain('required');
  // 付款账户同理：原生 required 会拦住提交，而「请选择付款账户」本该由 payrollPaymentMissing 说出来。
  const accountAt = html.indexOf('aria-label="工资付款账户"');
  const accountTag = html.slice(html.lastIndexOf('<select', accountAt), html.indexOf('>', accountAt) + 1);
  expect(accountTag).toContain('<select');
  expect(accountTag).not.toContain('required');
});

it('disables 已付款 without 登记工资发放 and says why', () => {
  const html = render(['payroll', 'payrollEdit'], form());
  expect(html).toContain('已付款');
  expect(html).toContain('无登记工资发放权限');
  // 没有权限时即便表单里残留了已付款，也不展开付款字段。
  const stale = render(['payroll', 'payrollEdit'], form({ mode: 'paid', payment: emptyPayrollPaymentDraft('8000.00') }));
  expect(stale).not.toContain('付款信息');
});

it('keeps the edit dialog free of any payment control', () => {
  const html = render(editor, form({ id: 'record-1', version: 3 }));
  expect(html).toContain('编辑工资');
  // 编辑已有记录不出现款项状态与任何付款控件：付款状态只在登记这一刻选一次。
  expect(html).not.toContain('款项状态');
  expect(html).not.toContain('工资付款账户');
  expect(html).not.toContain('上传工资付款凭证');
});
