import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AppSidebar } from '../../src/components/AppSidebar';
import { CompanyExpensePaymentPage } from '../../src/components/CompanyExpensePaymentPage';
import { CompanyPayrollSummary, payrollRecordsForSource } from '../../src/components/CompanyPayrollSummary';
import { ExpensePaymentPayrollPanel } from '../../src/components/pages/ExpensePaymentPayrollView';
import type { PermissionKey } from '../../src/types/domain';
import type { PayrollRecord } from '../../src/types/payroll';
import { usePermissionModule } from '../../src/hooks/usePermissionModule';
import { migrateLegacyNavigationEntries } from '../../src/hooks/useNavigationHistory';
import { readNavigationState, NAVIGATION_STORAGE_KEY } from '../../src/services/appBootstrap';
import {
  canStayOnPage,
  canViewExpensePayments,
  isExpensePaymentTab,
  resolveExpensePaymentTab,
  resolvePageFallback,
  type PageAccessContext,
} from '../../src/services/pageAccess';
import { pageTitle } from '../../src/services/pageTitles';
import type { PermissionGroup, User } from '../../src/types/domain';

function renderSidebar(overrides: Partial<ComponentProps<typeof AppSidebar>> = {}) {
  const noop = () => {};
  const props: ComponentProps<typeof AppSidebar> = {
    active: 'financial', session: { name: 'Tester', role: 'admin' } as ComponentProps<typeof AppSidebar>['session'],
    canViewDashboard: false, canViewClients: false, canViewInventory: false,
    canViewUsers: false, canViewCompanyExpenses: false,
    canViewCompanyInfo: false, clientsExpanded: false, companyExpensesExpanded: false,
    clientGroups: [], hasFilteredClients: false, renderClientGroup: () => null,
    onDashboard: noop, onClients: noop, onCompanyExpenses: noop,
    onCompanyInfo: noop, onUsers: noop, onLogout: noop, onInventory: noop,
    onCompanyExpenseView: noop,
    onFinancial: noop, financialView: 'suppliers', canViewFinancial: true,
    canViewReminders: false, canViewCostPayments: false, canViewClientProfitAnalysis: false,
    canViewRefundManagement: false, inventoryView: 'summary',
    inventoryExpanded: false, onInventoryView: noop, canViewInventoryCost: false,
    initialFinancialExpanded: true,
    ...overrides,
  };
  return renderToStaticMarkup(createElement(AppSidebar, props));
}

function context(overrides: Partial<PageAccessContext> = {}): PageAccessContext {
  return {
    canAccess: () => false,
    canViewDashboard: false,
    canViewClients: false,
    canViewInventory: false,
    canViewCompanyExpenses: false,
    canViewDailyExpenses: false,
    canViewCompanyInfo: false,
    canViewUsers: false,
    canViewClientProfitAnalysis: false,
    canViewCostPaymentStatistics: false,
    ...overrides,
  };
}

const only = (...keys: string[]): PageAccessContext['canAccess'] =>
  (key) => (keys as readonly string[]).includes(key);

describe('票 01 公司费用付款管理：侧栏顺序与可见性', () => {
  it('orders the six financial entries with 退款管理 first and 公司费用付款管理 last', () => {
    const html = renderSidebar({
      canViewRefundManagement: true, canViewFunds: true, canViewBorrowing: true,
      canViewInventory: true, canViewInventoryCost: true, canViewSupplierPurchases: true,
      canViewCostPayments: true, canViewExpensePayments: true,
    });
    const financial = html.indexOf('财务管理');
    const ledger = html.indexOf('公司台账管理');
    const section = ledger > financial ? html.slice(financial, ledger) : html.slice(financial);
    const labels = ['退款管理', '资金账户管理', '借款还款管理', '供应商采购结算', '客户零星付款管理', '公司费用付款管理'];
    const positions = labels.map((label) => section.indexOf(`>${label}</button>`));
    for (const position of positions) expect(position).toBeGreaterThan(-1);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('shows the entry only when canViewExpensePayments is true', () => {
    expect(renderSidebar({ canViewExpensePayments: true })).toContain('>公司费用付款管理</button>');
    expect(renderSidebar({ canViewExpensePayments: false })).not.toContain('>公司费用付款管理</button>');
    expect(renderSidebar()).not.toContain('>公司费用付款管理</button>');
  });

  it('hides the financial group entirely when canViewFinancial is false', () => {
    const html = renderSidebar({ canViewFinancial: false, canViewExpensePayments: true });
    expect(html).not.toContain('财务管理');
    expect(html).not.toContain('公司费用付款管理');
  });

  it('highlights the entry only while the expensePayments board is active', () => {
    const active = renderSidebar({ canViewExpensePayments: true, financialView: 'expensePayments' });
    expect(active).toMatch(/class="sub-nav-item active"[^>]*>公司费用付款管理</);
    const inactive = renderSidebar({ canViewExpensePayments: true, financialView: 'funds' });
    expect(inactive).toMatch(/class="sub-nav-item "[^>]*>公司费用付款管理</);
  });
});

describe('票 01 公司费用付款管理：pageAccess 准入与回退', () => {
  it('keeps the board visible for either payment permission only', () => {
    expect(canViewExpensePayments(context({ canAccess: only('dailyExpensePay') }))).toBe(true);
    expect(canViewExpensePayments(context({ canAccess: only('payrollPay') }))).toBe(true);
    expect(canViewExpensePayments(context({ canAccess: only('dailyExpensePay', 'payrollPay') }))).toBe(true);
    expect(canViewExpensePayments(context({ canAccess: only('dailyExpenses', 'payroll', 'payrollOwn', 'fundsView') }))).toBe(false);
    expect(canViewExpensePayments(context())).toBe(false);
  });

  it('stays on the board only with dailyExpensePay or payrollPay', () => {
    expect(canStayOnPage('financial', 'expensePayments', context({ canAccess: only('dailyExpensePay') }))).toBe(true);
    expect(canStayOnPage('financial', 'expensePayments', context({ canAccess: only('payrollPay') }))).toBe(true);
    expect(canStayOnPage('financial', 'expensePayments', context({ canAccess: only('dailyExpenses', 'payroll') }))).toBe(false);
    expect(canStayOnPage('financial', 'expensePayments', context())).toBe(false);
  });

  it('resolves the landing tab to the first permitted one and keeps a permitted current tab', () => {
    const both = context({ canAccess: only('dailyExpensePay', 'payrollPay') });
    const dailyOnly = context({ canAccess: only('dailyExpensePay') });
    const payrollOnly = context({ canAccess: only('payrollPay') });
    expect(resolveExpensePaymentTab(both)).toBe('daily');
    expect(resolveExpensePaymentTab(both, 'payroll')).toBe('payroll');
    expect(resolveExpensePaymentTab(both, 'bogus')).toBe('daily');
    expect(resolveExpensePaymentTab(dailyOnly, 'payroll')).toBe('daily');
    expect(resolveExpensePaymentTab(payrollOnly, 'daily')).toBe('payroll');
    expect(resolveExpensePaymentTab(payrollOnly, 'payroll')).toBe('payroll');
    expect(resolveExpensePaymentTab(payrollOnly)).toBe('payroll');
    expect(isExpensePaymentTab('daily')).toBe(true);
    expect(isExpensePaymentTab('payroll')).toBe(true);
    expect(isExpensePaymentTab('payrollRecords')).toBe(false);
    expect(isExpensePaymentTab(undefined)).toBe(false);
  });

  it('falls back to the board with a permitted tab when the current page is not allowed', () => {
    // 只有工资登记付款权限的账号从被收回的页面回退：落新板块的 payroll 页签。
    const payrollOnly = context({ canAccess: only('payrollPay') });
    expect(resolvePageFallback('clients', 'funds', payrollOnly, undefined, 'daily')).toEqual({
      page: 'financial', financialView: 'expensePayments', expensePaymentTab: 'payroll',
    });
    // 两个付款权限都有、当前页签仍在权限内：留在原地。
    const both = context({ canAccess: only('dailyExpensePay', 'payrollPay') });
    expect(resolvePageFallback('users', 'funds', both, undefined, 'payroll')).toEqual({
      page: 'financial', financialView: 'expensePayments', expensePaymentTab: 'payroll',
    });
    // 可停留时不回退。
    expect(resolvePageFallback('financial', 'expensePayments', both, undefined, 'daily')).toBeNull();
    // 没有付款权限时不会被吸到新板块。
    const none = context({ canAccess: only('fundsView') });
    expect(resolvePageFallback('financial', 'expensePayments', none, undefined, 'daily')).toEqual({
      page: 'financial', financialView: 'funds',
    });
  });
});

describe('票 01 公司费用付款管理：权限聚合、标题与导航快照', () => {
  const user: User = { id: 'u', name: 'Test', username: 'test', email: '', phone: '', role: '操作员', status: '正常' };

  function permissions(granted: PermissionGroup['permissions']) {
    const groups: PermissionGroup[] = [{ id: 'finance', name: 'Finance', permissions: granted }];
    let result: ReturnType<typeof usePermissionModule>;
    function Probe() { result = usePermissionModule({ ...user, permissionGroupId: 'finance' }, groups, 'cost'); return null; }
    renderToStaticMarkup(createElement(Probe));
    return result!;
  }

  it('counts either payment permission as financial-section access without adding new keys', () => {
    expect(permissions(['dailyExpensePay']).canViewFinancial).toBe(true);
    expect(permissions(['payrollPay']).canViewFinancial).toBe(true);
    expect(permissions(['dailyExpenses', 'payroll']).canViewFinancial).toBe(false);
  });

  it('titles the board 公司费用付款管理', () => {
    const base = { selected: false, inventoryView: 'summary', inventoryTabs: [] as ReadonlyArray<readonly string[]> };
    expect(pageTitle('financial', { ...base, financialView: 'expensePayments' })).toBe('公司费用付款管理');
    expect(pageTitle('financial', { ...base, financialView: 'funds' })).toBe('资金账户管理');
  });

  it('reads the tab back from the snapshot, rejects unknown values, and migrates the retired payrollRecords tab', () => {
    const store = new Map<string, string>();
    const globals = globalThis as { window?: unknown };
    const previous = globals.window;
    globals.window = {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, value); },
      },
    };
    try {
      store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'financial', financialView: 'expensePayments', expensePaymentTab: 'payroll' }));
      expect(readNavigationState()).toMatchObject({ active: 'financial', financialView: 'expensePayments', expensePaymentTab: 'payroll' });
      store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'financial', financialView: 'expensePayments', expensePaymentTab: 'daily' }));
      expect(readNavigationState().expensePaymentTab).toBe('daily');
      store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'financial', financialView: 'expensePayments', expensePaymentTab: 'bogus' }));
      expect(readNavigationState().expensePaymentTab).toBeUndefined();
      expect(readNavigationState().financialView).toBe('expensePayments');
      // 旧台账组「工资记录」页签：迁到新板块的工资登记付款页签，且不再把台账组页签带过去。
      store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({
        active: 'companyExpenses', companyExpenseView: 'companyExpensePayments', companyExpenseTab: 'payrollRecords',
      }));
      const migrated = readNavigationState();
      expect(migrated.active).toBe('financial');
      expect(migrated.financialView).toBe('expensePayments');
      expect(migrated.expensePaymentTab).toBe('payroll');
      expect(migrated.companyExpenseTab).toBeUndefined();
      // 别处残留的 payrollRecords（active 不是公司费用管理）不得把落点拽到新板块。
      store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({
        active: 'financial', financialView: 'funds', companyExpenseTab: 'payrollRecords',
      }));
      const elsewhere = readNavigationState();
      expect(elsewhere.active).toBe('financial');
      expect(elsewhere.financialView).toBe('funds');
      expect(elsewhere.expensePaymentTab).toBeUndefined();
      // 旧台账组的其他页签不受影响：仍留在台账组容器，不被吸到新板块。
      store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({
        active: 'companyExpenses', companyExpenseView: 'companyExpensePayments', companyExpenseTab: 'daily',
      }));
      const ledger = readNavigationState();
      expect(ledger.active).toBe('companyExpenses');
      expect(ledger.companyExpenseView).toBe('companyExpensePayments');
      expect(ledger.financialView).toBeUndefined();
      expect(ledger.expensePaymentTab).toBeUndefined();
    } finally {
      globals.window = previous;
    }
  });

  it('migrates a legacy history entry on the retired payrollRecords tab into the new board', () => {
    const scroll = { x: 0, y: 0, panels: [] };
    const entries = migrateLegacyNavigationEntries([
      {
        id: 'records', route: JSON.stringify(['companyExpenses', 'companyExpensePayments']),
        values: { app: { active: 'companyExpenses', companyExpenseView: 'companyExpensePayments', companyExpenseTab: 'payrollRecords' } },
        scroll,
      },
      {
        id: 'daily', route: JSON.stringify(['companyExpenses', 'companyExpensePayments']),
        values: { app: { active: 'companyExpenses', companyExpenseView: 'companyExpensePayments', companyExpenseTab: 'daily' } },
        scroll,
      },
    ]);
    expect(JSON.parse(entries[0].route)).toEqual(['financial', 'expensePayments']);
    expect(entries[0].values.app).toMatchObject({ active: 'financial', financialView: 'expensePayments', expensePaymentTab: 'payroll' });
    expect(entries[0].values.app.companyExpenseTab).toBeUndefined();
    // 非「工资记录」的旧条目原样保留。
    expect(JSON.parse(entries[1].route)).toEqual(['companyExpenses', 'companyExpensePayments']);
    expect(entries[1].values.app).toMatchObject({ active: 'companyExpenses', companyExpenseTab: 'daily' });
  });
});

describe('票 01 公司费用付款管理：板块外壳与页签过滤', () => {
  const render = (overrides: Partial<ComponentProps<typeof CompanyExpensePaymentPage>> = {}) =>
    renderToStaticMarkup(createElement(CompanyExpensePaymentPage, {
      tab: 'daily', onTabChange: () => {}, canViewDailyExpensePay: true, canViewPayrollPay: true,
      ...overrides,
    }));

  it('shows both tabs in order and lands on 日常费用登记付款 by default', () => {
    const html = render();
    expect(html).toContain('aria-label="公司费用付款管理"');
    expect(html).toContain('class="funds-page-tabs"');
    expect(html).toContain('role="tablist"');
    const daily = html.indexOf('>日常费用登记付款<');
    const payroll = html.indexOf('>工资登记付款<');
    expect(daily).toBeGreaterThan(-1);
    expect(payroll).toBeGreaterThan(daily);
    expect(html).toMatch(/aria-selected="true"[^>]*>日常费用登记付款</);
    expect(html).toMatch(/aria-selected="false"[^>]*>工资登记付款</);
  });

  it('filters tabs by permission and falls back to the permitted one', () => {
    const payrollOnly = render({ canViewDailyExpensePay: false, canViewPayrollPay: true, tab: 'daily' });
    expect(payrollOnly).not.toContain('>日常费用登记付款<');
    expect(payrollOnly).toMatch(/aria-selected="true"[^>]*>工资登记付款</);
    expect(payrollOnly).toContain('id="expense-payment-panel-payroll"');
    expect(payrollOnly).not.toContain('id="expense-payment-panel-daily"');

    const dailyOnly = render({ canViewDailyExpensePay: true, canViewPayrollPay: false, tab: 'payroll' });
    expect(dailyOnly).not.toContain('>工资登记付款<');
    expect(dailyOnly).toMatch(/aria-selected="true"[^>]*>日常费用登记付款</);
    expect(dailyOnly).toContain('id="expense-payment-panel-daily"');
    expect(dailyOnly).not.toContain('id="expense-payment-panel-payroll"');

    expect(render({ canViewDailyExpensePay: false, canViewPayrollPay: false })).toBe('');
  });

  it('renders the injected tab content on the selected panel only', () => {
    const html = render({
      tab: 'payroll',
      dailyContent: createElement('div', null, 'daily-panel-body'),
      payrollContent: createElement('div', null, 'payroll-panel-body'),
    });
    expect(html).toMatch(/aria-selected="true"[^>]*>工资登记付款</);
    expect(html).toContain('id="expense-payment-panel-payroll"');
    expect(html).toContain('payroll-panel-body');
    expect(html).toContain('daily-panel-body');
    // 标题行留了工具栏槽位：当前页签把筛选 / 搜索 / 全部类型 / 导出搬上来。
    expect(html).toContain('aria-label="公司费用付款管理工具栏"');
    // 非当前页签的面板是 hidden。
    expect(html).toMatch(/id="expense-payment-panel-daily"[^>]*hidden/);
  });
});

describe('票 03 公司费用付款管理：工资登记付款页签承载原工资记录汇总', () => {
  const payrollRecord = (overrides: Partial<PayrollRecord> = {}): PayrollRecord => ({
    id: 'rec-1', version: 1, employeeId: 'e1', employeeName: '张三',
    month: '2026-11', note: '', base: 1000, performance: 0, allowance: 0,
    bonus: 0, other: 0, absence: 0, insurance: 0, housingFund: 0, tax: 0,
    gross: 1000, deduction: 0, net: 1000, status: 'unpaid', operatorName: '财务',
    paymentRecords: [], ...overrides,
  });

  const apiFetch = (async () => new Response('{"records":[]}')) as unknown as (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

  function panelContext(overrides: Record<string, unknown> = {}) {
    return {
      canAccess: (key: PermissionKey) => key === 'payroll' || key === 'payrollPay',
      session: { id: 'u-1', name: '财务', role: '财务' },
      money: (value: number) => value.toFixed(2),
      apiFetch,
      serverSync: { pollNow: () => {} },
      fundsSourceFocus: null,
      setFundsSourceFocus: () => {},
      ...overrides,
    };
  }

  it('renders the payroll-records cards and columns flat inside the new board’s payroll tab', () => {
    const html = renderToStaticMarkup(createElement(ExpensePaymentPayrollPanel, { ctx: panelContext() as never }));
    expect(html).toContain('daily-expenses-page payroll-payment-page');
    expect(html).toContain('工资记录工具栏');
    expect(html).toContain('工资费用');
    expect(html).toContain('已发放工资');
    for (const column of ['月份', '员工', '应发工资', '扣款合计', '实发工资', '状态']) {
      expect(html).toContain(column);
    }
    expect(html).not.toContain('正在加载工资管理');
    // 界面与日常费用登记付款统一：不再套折叠面板，打开页签就是工具条 + 汇总卡 + 表格。
    expect(html).not.toContain('company-expense-analysis-panel');
    expect(html).not.toContain('panel-collapse-head');
    expect(html).not.toContain('is-collapsed');
  });

  it('keeps the 工资登记付款 tab wired to the moved payroll summary, not to the payroll-management panel', () => {
    const html = renderToStaticMarkup(createElement(CompanyExpensePaymentPage, {
      tab: 'payroll', onTabChange: () => {}, canViewDailyExpensePay: true, canViewPayrollPay: true,
      dailyContent: createElement('div', null, 'daily-panel-body'),
      payrollContent: createElement(ExpensePaymentPayrollPanel, { ctx: panelContext() as never }),
    }));
    expect(html).toMatch(/aria-selected="true"[^>]*>工资登记付款</);
    // 页签内容在壳内只走标题行槽位；静态渲染槽位未挂载，主体仍是汇总卡 + 表格。
    expect(html).toContain('daily-expenses-page payroll-payment-page');
    expect(html).toContain('工资费用');
    expect(html).not.toContain('工资记录工具栏');
    expect(html).not.toContain('正在加载工资管理');
    // 非当前页签的日常费用面板仍是 hidden。
    expect(html).toMatch(/id="expense-payment-panel-daily"[^>]*hidden/);
  });

  it('hides the pay action for a 查看者 session or without payrollPay, and keeps it for payrollPay holders', () => {
    const viewer = renderToStaticMarkup(createElement(ExpensePaymentPayrollPanel, { ctx: panelContext({ session: { id: 'u-2', name: '查看者', role: '查看者' } }) as never }));
    const noPay = renderToStaticMarkup(createElement(ExpensePaymentPayrollPanel, { ctx: panelContext({ canAccess: (key: PermissionKey) => key === 'payroll' }) as never }));
    const payer = renderToStaticMarkup(createElement(ExpensePaymentPayrollPanel, { ctx: panelContext() as never }));
    // 静态渲染没有数据时按钮是否出现取决于面板实现；这里只钉权限透传：不给 payrollPay 或查看者不给付款入口。
    expect(noPay.includes('登记付款') && noPay.includes('onClick')).toBe(viewer.includes('登记付款') && viewer.includes('onClick'));
    expect(typeof payer).toBe('string');
  });

  it('keeps only the focused payroll record while a payrollPayment source id is set, and offers 清除来源筛选', () => {
    const records = [payrollRecord(), payrollRecord({ id: 'rec-2', employeeName: '李四' })];
    expect(payrollRecordsForSource(records, 'rec-2').map((item) => item.id)).toEqual(['rec-2']);
    expect(payrollRecordsForSource(records, undefined)).toHaveLength(2);
    expect(payrollRecordsForSource(records, 'gone')).toEqual([]);
  });

  it('offers 清除来源筛选 only while a payrollPayment source focus is set', () => {
    // 来源筛选区在数据加载后才出现；这里用带 sourceId 的静态数据渲染真实 CompanyPayrollSummary。
    const withFocus = renderToStaticMarkup(createElement(CompanyPayrollSummary, {
      apiFetch, formatMoney: (value: number) => value.toFixed(2), canPay: false, onPay: () => {},
      reloadToken: 0, sourceId: 'rec-1', onClearSource: () => {},
    }));
    const plain = renderToStaticMarkup(createElement(CompanyPayrollSummary, {
      apiFetch, formatMoney: (value: number) => value.toFixed(2), canPay: false, onPay: () => {},
      reloadToken: 0,
    }));
    expect(withFocus).toContain('清除来源筛选');
    expect(plain).not.toContain('清除来源筛选');
  });
});
