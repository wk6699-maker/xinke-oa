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

it('offers 未付款 and 已付款 on a new record and starts on 未付款', () => {
  const html = render(editor, form());
  expect(html).toContain('款项状态');
  expect(html).toContain('未付款');
  expect(html).toContain('已付款');
  // 默认未付款：付款字段一个都不该出现，登记弹窗与改造前一致。
  // 用 aria-label 定位而不是文案——列表表头里本来就有「发放日期」四个字。
  expect(html).not.toContain('付款信息');
  expect(html).not.toContain('工资付款金额');
  expect(html).not.toContain('工资发放日期');
  expect(html).not.toContain('上传工资付款凭证');
});

it('expands the five payment fields once 已付款 is chosen', () => {
  const html = render(editor, form({ mode: 'paid', payment: emptyPayrollPaymentDraft('8000.00') }));
  expect(html).toContain('付款信息');
  expect(html).toContain('工资付款金额');
  expect(html).toContain('工资发放日期');
  expect(html).toContain('工资付款方式');
  expect(html).toContain('工资付款账户');
  expect(html).toContain('上传工资付款凭证');
  // 金额默认等于实发工资。
  expect(html).toContain('value="8000.00"');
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
