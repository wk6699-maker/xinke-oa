/**
 * 票 05：工资管理页只管工资。列表撤掉「发放日期」列与行内「登记付款」按钮，
 * 但工资条详情弹窗仍保留发放日期与付款明细——那是打印核对的凭据，不是付款入口。
 * 静态渲染没有交互，详情弹窗由 initialDetail 注入。
 */
import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PayrollPanel } from '../../src/components/PayrollPanel';
import { payrollCopyDraft, payrollPaidMinor, payrollUnpaidMinor } from '../../src/services/payrollPayments';
import type { PermissionKey } from '../../src/types/domain';
import type { PayrollRecord } from '../../src/types/payroll';

type ApiFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const apiFetch = (async () => new Response('{}')) as unknown as ApiFetch;

const payment = (id: string, amount: number, status: 'pending' | 'verified' = 'pending') => ({
  id, version: 1, amount, date: '2026-11-20', method: '银行转账', accountId: 'account-bank', note: '',
  attachments: [{ id: 'file-1', name: '回单.png', url: '/uploads/file-1' }], operatorId: 'u1', operatorName: '王科',
  createdAt: '2026-11-20T02:00:00.000Z', status, recordNumber: 'FK-20261120-00001',
});

// 面板默认按当月筛选，静态渲染没有交互，所以夹具月份跟当月对齐。
const currentMonth = new Date().toLocaleDateString('sv-SE').slice(0, 7);

const record = (overrides: Partial<PayrollRecord> = {}): PayrollRecord => ({
  id: 'record-1', version: 3, employeeId: 'u1', employeeName: '王科', month: currentMonth,
  base: 8000, performance: 0, allowance: 0, bonus: 0, other: 0, absence: 0, insurance: 0, housingFund: 0, tax: 0,
  gross: 8000, deduction: 0, net: 8000, status: 'draft', operatorName: '王科', recordNumber: 'GZ-202611-00001',
  paymentRecords: [], note: '', ...overrides,
});

const allPermissions: PermissionKey[] = ['payroll', 'payrollEdit', 'payrollPay', 'payrollExport', 'payrollDelete'];

function render(permissions: PermissionKey[], records: PayrollRecord[] = [record()], initialDetail?: PayrollRecord) {
  return renderToStaticMarkup(<PayrollPanel apiFetch={apiFetch} userId="u1"
    canAccess={(key: PermissionKey) => permissions.includes(key)} initialData={{ records, employees: [] }} initialDetail={initialDetail} />);
}

it('lists the nine salary columns without 发放日期', () => {
  const html = render(allPermissions, [record()]);
  const head = html.slice(html.indexOf('<thead>'), html.indexOf('</thead>'));
  for (const label of ['月份', '员工', '应发工资', '扣款合计', '实发工资', '状态', '备注', '操作员', '操作']) expect(head).toContain(label);
  expect(head).not.toContain('发放日期');
});

it('offers no 登记付款 entry even to payrollPay holders', () => {
  const html = render(allPermissions, [record()]);
  // 付款统归公司费用付款管理的工资记录页签，工资页一个入口都不留。
  expect(html).not.toContain('登记付款');
  // 其余行操作照旧。
  for (const label of ['编辑工资', '复制到其他月份', '打印工资条', '删除草稿']) expect(html).toContain(`aria-label="${label}"`);
});

it('renders the empty state across nine columns', () => {
  const html = render([], []);
  expect(html).toContain('colSpan="9"');
  expect(html).toContain('暂无工资记录');
});

it('keeps salary figures and status in the rows but no payment dates or numbers', () => {
  const partly = record({ status: 'unpaid', paymentRecords: [payment('p1', 3000, 'verified')] });
  const html = render(['payroll', 'payrollExport'], [partly]);
  expect(html).toContain('8,000.00');
  expect(html).toContain('未付清');
  // 发放日期列连同其下的付款单号一起撤掉了。
  expect(html).not.toContain('payroll-paid-date');
  expect(html).not.toContain('2026-11-20 · 共 1 笔');
  expect(html).not.toContain('FK-20261120-00001');
});

it('keeps 发放日期 and 付款明细 in the payslip dialog', () => {
  const paid = record({ status: 'unpaid', paymentRecords: [payment('p1', 3000, 'verified')] });
  const html = render(['payroll', 'payrollExport'], [paid], paid);
  // 详情弹窗标题是「员工 · 月份 工资条」；「工资条」三个字在列表的打印按钮里也有，所以用月份锁定。
  expect(html).toContain(`${paid.month} 工资条`);
  expect(html).toContain('发放日期');
  expect(html).toContain('2026-11-20 · 共 1 笔');
  // 付款明细是 PayrollPaymentList 的逐笔表：单号、日期、金额与状态都在。
  expect(html).toContain('付款明细');
  expect(html).toContain('FK-20261120-00001');
  expect(html).toContain('3,000.00');
  expect(html).toContain('已核实');
});

it('counts rejected payments out of the unpaid amount', () => {
  const rejected = record({ paymentRecords: [{ ...payment('p1', 3000), status: 'rejected' }] });
  expect(payrollPaidMinor(rejected)).toBe(0);
  expect(payrollUnpaidMinor(rejected)).toBe(800000);
  expect(payrollUnpaidMinor(record({ paymentRecords: [payment('p1', 3000)] }))).toBe(500000);
});

it('drops every payment when a record is copied to another month', () => {
  const source = record({ paymentRecords: [payment('p1', 3000), payment('p2', 1000, 'verified')] });
  const draft = payrollCopyDraft(source, '2026-12');
  expect(draft).not.toHaveProperty('paymentRecords');
  expect(draft).not.toHaveProperty('status');
  expect(draft.month).toBe('2026-12');
  expect(draft.base).toBe(8000);
  expect(draft.employeeId).toBe('u1');
});

it('sums only verified payments into 已发放 when a record is partly paid', () => {
  // 部分发放：一笔已核实 3000、一笔待核实 2000，记录级仍是 unpaid。
  // 已发放只算已核实的那笔，待发放是剩余未付；记录级三态不能替代明细口径。
  const partly = record({ status: 'unpaid', paymentRecords: [payment('p1', 3000, 'verified'), payment('p2', 2000)] });
  const html = render(['payroll', 'payrollExport'], [partly]);
  expect(html).toContain('已发放<strong>¥3,000.00</strong>');
  expect(html).toContain('待发放<strong>¥5,000.00</strong>');
});

it('keeps the legacy record paid amount in 已发放 when there are no payment records', () => {
  // 老模型记录没有明细，发放事实落在记录级状态上；钱确实发出去了，不能显示 0。
  const legacy = record({ status: 'paid', paymentRecords: [] });
  const html = render(['payroll', 'payrollExport'], [legacy]);
  expect(html).toContain('已发放<strong>¥8,000.00</strong>');
  expect(html).toContain('待发放<strong>¥0.00</strong>');
});
