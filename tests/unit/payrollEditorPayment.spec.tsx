/**
 * 票 05：工资管理页只管工资。录入与编辑表单都没有款项状态下拉，也没有付款信息整块，
 * 提交只有一个「确定提交」；新登记的工资落库就是未付款（草稿，没有任何付款明细）。
 * 静态渲染没有交互，所以弹窗打开状态由 initialForm 注入。
 */
import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PayrollPanel, type PayrollEditorForm } from '../../src/components/PayrollPanel';
import { payrollCommand, payrollView } from '../../server/payroll.mjs';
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

const amounts = { base: 8000, performance: 0, allowance: 0, bonus: 0, other: 0, absence: 0, insurance: 0, housingFund: 0, tax: 0 };

function render(permissions: PermissionKey[], initialForm?: PayrollEditorForm) {
  return renderToStaticMarkup(<PayrollPanel apiFetch={apiFetch} userId="u1"
    canAccess={(key: PermissionKey) => permissions.includes(key)}
    initialData={{ records: [], employees: [{ id: 'u1', name: '王科', username: 'wangke' }] }}
    initialForm={initialForm} />);
}

const editor = ['payroll', 'payrollEdit', 'payrollPay'] as PermissionKey[];
// 工资登记弹窗里不该出现的付款控件：文案与 aria-label 都算。
const paymentMarkers = ['款项状态', '工资款项状态', '付款信息', '工资付款金额', '工资发放日期', '工资付款账户', '上传工资付款凭证'];

it('keeps the new-record editor on salary data only', () => {
  const html = render(editor, form());
  expect(html).toContain('登记工资');
  // 票 05 撤销了「登记时直接标记为已付款」的路径，款项状态与付款整块都不再出现。
  for (const marker of paymentMarkers) expect(html).not.toContain(marker);
});

it('labels the only submit action 确定提交 and never offers 保存并登记付款', () => {
  const html = render(editor, form());
  expect(html).toContain('确定提交');
  expect(html).not.toContain('保存并登记付款');
});

it('puts 工资月份 and 员工 on the basic row with no third mode field', () => {
  const html = render(editor, form());
  const basic = html.slice(html.indexOf('基本信息'), html.indexOf('收入项目'));
  expect(basic).toContain('工资月份');
  expect(basic).toContain('员工');
  expect(basic).not.toContain('款项状态');
});

it('keeps the edit dialog free of any payment control', () => {
  const html = render(editor, form({ id: 'record-1', version: 3 }));
  expect(html).toContain('编辑工资');
  for (const marker of paymentMarkers) expect(html).not.toContain(marker);
});

it('shows no payment-mode hint even without 登记工资发放 permission', () => {
  // 付款入口整体不在这里了，权限提示随之消失；表单也不会因为残留状态展开付款字段。
  const html = render(['payroll', 'payrollEdit'], form());
  expect(html).not.toContain('无登记工资发放权限');
  expect(html).not.toContain('已付款');
  for (const marker of paymentMarkers) expect(html).not.toContain(marker);
});

it('stores a newly registered salary as unpaid with no payment detail', () => {
  const before = {
    employees: ['管理员'],
    users: [{ id: 'admin', name: '管理员', username: 'admin', status: '正常', role: '管理员' }],
    permissionGroups: [],
    auditLogs: [],
  };
  const saved = payrollCommand(before, 'admin', { type: 'save', data: { employeeId: 'admin', month: currentMonth, ...amounts, note: '' } });
  // 没有明细就是未付款：记录级状态停在草稿，不会因为「登记」这个动作变成已付款。
  expect(saved.result.status).toBe('draft');
  expect(saved.result.paymentRecords).toEqual([]);
  const read = payrollView(saved.payload, 'admin').records.find((item: { id: string }) => item.id === saved.result.id);
  expect(read.status).toBe('draft');
  expect(read.paymentRecords).toEqual([]);
});

it('keeps every salary amount editable without a payment amount field', () => {
  const html = render(editor, form());
  // 工资九项仍在，付款金额不在——两者本来就不是同一种输入。
  for (const label of ['基本工资', '绩效工资', '津贴补助', '奖金', '其他收入', '考勤扣款', '个人社保', '个人公积金', '个人所得税']) expect(html).toContain(label);
  expect(html).not.toContain('工资付款金额');
});
