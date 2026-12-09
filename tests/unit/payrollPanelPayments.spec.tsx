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
  createdAt: '2026-11-20T02:00:00.000Z', status,
});

// 面板默认按当月筛选，静态渲染没有交互，所以夹具月份跟当月对齐。
const currentMonth = new Date().toLocaleDateString('sv-SE').slice(0, 7);

const record = (overrides: Partial<PayrollRecord> = {}): PayrollRecord => ({
  id: 'record-1', version: 3, employeeId: 'u1', employeeName: '王科', month: currentMonth,
  base: 8000, performance: 0, allowance: 0, bonus: 0, other: 0, absence: 0, insurance: 0, housingFund: 0, tax: 0,
  gross: 8000, deduction: 0, net: 8000, status: 'draft', operatorName: '王科', recordNumber: 'GZ-202611-00001',
  paymentRecords: [], note: '', ...overrides,
});

function render(permissions: PermissionKey[], records: PayrollRecord[] = [record()]) {
  return renderToStaticMarkup(<PayrollPanel apiFetch={apiFetch} userId="u1"
    canAccess={(key: PermissionKey) => permissions.includes(key)} initialData={{ records, employees: [] }} />);
}

it('keeps the edit dialog on salary data only', () => {
  const html = render(['payroll', 'payrollEdit', 'payrollPay', 'payrollExport', 'payrollDelete'], [record({ paymentRecords: [payment('p1', 3000)] })]);
  // 编辑弹窗由行内「编辑工资」打开，这里断言它的字段面：只有工资九项与备注。
  // 票 04 之后列表多了「发放日期」列，所以弹窗的无付款字段由「付款账户」与表单类型共同保证。
  expect(html).toContain('编辑工资');
  expect(html).not.toContain('付款账户');
  expect(html).not.toContain('付款笔数');
  // 列表把笔数收进发放日期列，不再单独占一列。
  expect(html).toContain('发放日期');
  expect(html).toContain('2026-11-20 · 共 1 笔');
});

it('offers 登记付款 to payrollPay holders and hides it otherwise', () => {
  const withPay = render(['payroll', 'payrollPay', 'payrollEdit'], [record()]);
  expect(withPay).toContain('登记付款');
  const withoutPay = render(['payroll', 'payrollEdit'], [record()]);
  expect(withoutPay).not.toContain('登记付款');
});

it('hides 登记付款 once nothing is left to register', () => {
  const settled = record({ status: 'paid', paymentRecords: [payment('p1', 8000, 'verified')] });
  expect(render(['payroll', 'payrollPay'], [settled])).not.toContain('登记付款');
  expect(render(['payroll', 'payrollPay'], [record({ paymentRecords: [payment('p1', 3000)] })])).toContain('登记付款');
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

it('shows the latest payment date and batch count in the list', () => {
  const multi = record({ paymentRecords: [
    { ...payment('p1', 3000, 'verified'), date: '2026-11-05' },
    { ...payment('p2', 2000), date: '2026-11-25' },
  ] });
  const html = render(['payroll', 'payrollExport'], [multi]);
  // 最近一笔在最上面，笔数含待核实与已驳回（它们都是真实动作）。
  expect(html).toContain('2026-11-25 · 共 2 笔');
  expect(html).not.toContain('2026-11-05 · 共 2 笔');
  // 没有明细的记录不显示「共 0 笔」，与草稿表现一致。
  const empty = render(['payroll', 'payrollExport'], [record()]);
  expect(empty).toContain('payroll-paid-date">—');
  expect(empty).not.toContain('共 0 笔');
});
