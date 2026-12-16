/**
 * 公司台账组「公司费用管理」的「工资管理」页签。
 * 这里渲染真实的 CompanyExpenseView，钉住两件事：
 * 1）只有 payrollOwn 权限的账号也能在板块里进「工资管理」页签，且该页签挂的是懒加载的工资面板；
 * 2）工资管理页签的接入参数与独立「工资管理」页（src/components/pages/PayrollView.tsx）完全一致——
 *    权限函数、当前用户、只读与改动通知都原样透传。
 * 票 03：台账组只剩「日常费用」「工资管理」两个页签，原「工资记录」已迁到财务组「公司费用付款管理」。
 */
import { it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { CompanyExpenseView, payrollManagementProps } from '../../src/components/pages/CompanyExpenseView';
import { PayrollPanel } from '../../src/components/PayrollPanel';
import { payrollView } from '../../server/payroll.mjs';
import { payrollPermissions } from '../../src/types/payroll';
import type { PermissionKey } from '../../src/types/domain';
import { money } from '../../src/services/formatters';

type ApiFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const apiFetch = (async () => new Response('{}')) as unknown as ApiFetch;

function viewContext(overrides: Record<string, unknown> = {}) {
  let tab: unknown = 'payroll';
  const pollNow = vi.fn();
  const ctx = {
    canViewCompanyExpenses: true,
    canAccess: (key: PermissionKey) => key === 'payrollOwn',
    session: { id: 'u-7', name: '李四', role: '销售' },
    payrollPermissions,
    money,
    apiFetch,
    // 无工资权限的用例会落到「日常费用」页签，这里给日常费用列表一份最小可渲染的上下文。
    dailyExpenseRows: [],
    dailyExpenses: [],
    reimbursers: [],
    dailyExpenseTypes: [],
    dailyExpenseFilters: {},
    dailyExpensePageEntries: [],
    fundsSourceFocus: null,
    setFundsSourceFocus: () => {},
    serverSync: { pollNow },
    get companyExpenseTab() { return tab; },
    setCompanyExpenseTab: (next: unknown) => { tab = next; },
    ...overrides,
  };
  return { ctx, pollNow };
}

const renderView = (ctx: unknown) =>
  renderToStaticMarkup(<CompanyExpenseView ctx={ctx as never} />);

it('shows only the two tabs 日常费用 and 工资管理 and opens the lazy 工资管理 panel for a payroll-own-only account', () => {
  const { ctx } = viewContext();
  const html = renderView(ctx);
  expect(html).toContain('aria-label="公司费用管理页签"');
  expect(html).toContain('>日常费用<');
  expect(html).toContain('>工资管理<');
  // 票 03：原「工资记录」页签已迁到财务组「公司费用付款管理」，台账组不再有它。
  expect(html).not.toContain('>工资记录<');
  expect(html.match(/role="tab"/g)).toHaveLength(2);
  // 工资管理页签挂的是懒加载面板：静态渲染落在 DeferredModule 的加载提示上。
  expect(html).toContain('正在加载工资管理');
  expect(html).toMatch(/aria-selected="true"[^>]*>工资管理</);
});

it('never renders the retired payroll-records summary in the ledger board, even if a stale tab value says payrollRecords', () => {
  const { ctx } = viewContext({ companyExpenseTab: 'payrollRecords' });
  const html = renderView(ctx);
  expect(html).not.toContain('company-expense-analysis-panel');
  expect(html).not.toContain('已发放工资');
  expect(html).not.toContain('正在加载工资管理');
});

// 票 06 遗留①：没有工资权限时页签行不渲染，但受控值可能停在「工资管理」页签
// （旧快照或来源编号带来）。此时回落到日常费用页，不能留下一个空白内容区。
it('falls back to the daily panel instead of a blank area when a payroll tab is forced without the permission', () => {
  const { ctx } = viewContext({ canAccess: () => false, companyExpenseTab: 'payroll' });
  const html = renderView(ctx);
  expect(html).not.toContain('aria-label="公司费用管理页签"');
  // 日常费用面板在位（不是空串，也不是工资面板的加载提示）。
  expect(html).toContain('日常费用');
  expect(html).not.toContain('正在加载工资管理');
});

it('hides the tab row entirely for an account without any payroll permission', () => {
  const { ctx } = viewContext({ canAccess: () => false, companyExpenseTab: 'daily' });
  const html = renderView(ctx);
  expect(html).not.toContain('aria-label="公司费用管理页签"');
});

it('does not render the board without the company-ledger permission', () => {
  const { ctx } = viewContext({ canViewCompanyExpenses: false });
  expect(renderView(ctx)).toBe('');
});

// 接入参数与 PayrollView 同口径：payrollOwn 账号拿到的 canAccess 原样透传（面板据此只给本人视图），
// userId 是当前会话，查看者只读，改动后走 serverSync.pollNow。
it('passes the payroll-own account through to the 工资管理 panel unchanged', () => {
  const canAccess = (key: PermissionKey) => key === 'payrollOwn';
  const pollNow = vi.fn();
  const props = payrollManagementProps({
    session: { id: 'u-7', name: '李四', role: '销售' },
    apiFetch,
    canAccess,
    serverSync: { pollNow },
  } as never);
  expect(props.userId).toBe('u-7');
  expect(props.readOnly).toBe(false);
  expect(props.canAccess).toBe(canAccess);
  expect(props.canAccess('payrollOwn')).toBe(true);
  expect(props.canAccess('payroll')).toBe(false);
  props.onChanged();
  expect(pollNow).toHaveBeenCalledTimes(1);
});

it('marks a 查看者 session read-only inside the 工资管理 panel', () => {
  const props = payrollManagementProps({
    session: { id: 'u-8', role: '查看者' },
    apiFetch,
    canAccess: () => true,
    serverSync: { pollNow: () => {} },
  } as never);
  expect(props.readOnly).toBe(true);
});

// 票 05 遗留③：只有 payrollOwn 的账号，在「工资管理」页签里看到的是真实工资条数据，
// 且只有本人那一条——服务端 payrollView 已按权限过滤，面板把过滤后的记录原样渲染出来。
// 静态渲染没有点击可以切月份，夹具月份跟当月对齐。
const currentMonth = new Date().toLocaleDateString('sv-SE').slice(0, 7);

function payrollFixture(overrides: Record<string, unknown> = {}) {
  const amounts = { base: 0, performance: 0, allowance: 0, bonus: 0, other: 0, absence: 0, insurance: 0, housingFund: 0, tax: 0 };
  return {
    id: 'rec-own', version: 1, employeeId: 'u-7', employeeName: '李四', month: currentMonth,
    note: '', ...amounts, gross: 0, deduction: 0, net: 0, status: 'paid', operatorName: '财务',
    paymentRecords: [], ...overrides,
  };
}

it('renders the payroll-own account’s own salary record and amount in the real 工资管理 panel', () => {
  const payload = {
    employees: ['李四', '王五'],
    users: [
      { id: 'u-7', name: '李四', username: 'lisi', status: '正常', role: '销售', permissionGroupId: 'own' },
      { id: 'u-9', name: '王五', username: 'wangwu', status: '正常', role: '销售', permissionGroupId: 'other' },
    ],
    permissionGroups: [
      { id: 'own', permissions: ['payrollOwn'] },
      { id: 'other', permissions: ['payroll'] },
    ],
    payroll: {
      records: [
        payrollFixture({ id: 'rec-own', employeeId: 'u-7', employeeName: '李四', base: 5000, gross: 5000, net: 5000, status: 'paid' }),
        payrollFixture({ id: 'rec-other', employeeId: 'u-9', employeeName: '王五', base: 9000, gross: 9000, net: 9000, status: 'paid' }),
      ],
    },
  };
  // 服务端按 payrollOwn 过滤：只留本人且已发放的那一条。
  const visible = payrollView(payload, 'u-7');
  expect(visible.records.map((item: { id: string }) => item.id)).toEqual(['rec-own']);

  const props = payrollManagementProps({
    session: { id: 'u-7', name: '李四', role: '销售' },
    apiFetch,
    canAccess: (key: PermissionKey) => key === 'payrollOwn',
    serverSync: { pollNow: () => {} },
  } as never);
  const html = renderToStaticMarkup(
    <PayrollPanel {...props} initialData={{ records: visible.records, employees: visible.employees }} />,
  );
  // 真实面板内容在位（不是懒加载占位），并且只显示本人那一条：姓名与金额都在，别人的不在。
  expect(html).toContain('payroll-table');
  expect(html).toContain('李四');
  expect(html).toContain('5,000.00');
  expect(html).not.toContain('王五');
  expect(html).not.toContain('9,000.00');
  // 只有 payrollOwn：页签标题按本人视图给出「我的工资条」，没有任何编辑/付款入口。
  expect(html).toContain('我的工资条');
  expect(html).not.toContain('登记工资');
});
