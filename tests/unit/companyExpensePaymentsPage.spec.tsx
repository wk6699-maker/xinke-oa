import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import CompanyExpensePage from '../../src/components/CompanyExpensePage';
import { money } from '../../src/services/formatters';
import { pageEyebrow, pageTitle } from '../../src/services/pageTitles';
import { canStayOnPage, resolvePageFallback, type PageAccessContext } from '../../src/services/pageAccess';

type ApiFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const apiFetch = (async () => new Response('{"records":[]}')) as unknown as ApiFetch;

const render = (extra: Partial<Parameters<typeof CompanyExpensePage>[0]> = {}) =>
  renderToStaticMarkup(
    <CompanyExpensePage
      collapsed={false}
      onToggleCollapse={() => {}}
      formatMoney={money}
      canViewPayroll
      apiFetch={apiFetch}
      dailyContent={<div data-testid="daily-panel">日常费用列表</div>}
      {...extra}
    />,
  );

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

// 票 04 第 1、2 条：财务管理下多了一个二级板块，它有两个页签，默认停在日常费用。
it('offers the two tabs of 公司费用付款管理 and lands on 日常费用 by default', () => {
  const html = render();
  expect(html).toContain('aria-label="公司费用付款管理页签"');
  expect(html).toContain('>日常费用<');
  expect(html).toContain('>工资记录<');
  // 默认页签是日常费用：它的内容在，工资记录的面板不在。
  expect(html).toContain('data-testid="daily-panel"');
  expect(html).not.toContain('aria-label="工资记录筛选条件"');
  expect(html).toContain('aria-selected="true"');
});

// 第 3 条：日常费用页签是原列表的完整搬迁，页面不再自带那套六列汇总表与两张卡。
it('renders the daily-expense list as given instead of a second, hand-built summary table', () => {
  const html = render();
  expect(html).toContain('日常费用列表');
  expect(html).not.toContain('统计费用');
  expect(html).not.toContain('费用笔数');
});

// 第 4 条：工资记录页签保留两张卡与六列，数字口径不变。
it('keeps the payroll tab cards and six columns', () => {
  const html = render({ canViewPayroll: true, tab: 'payroll' });
  expect(html).toContain('工资费用');
  expect(html).toContain('已发放工资');
  for (const column of ['月份', '员工', '应发工资', '扣款合计', '实发工资', '状态']) {
    expect(html).toContain(column);
  }
  // 工资页签下不渲染日常费用列表。
  expect(html).not.toContain('data-testid="daily-panel"');
});

// 第 3 条补充：工资权限缺位时页签栏整个不出现，页面只剩日常费用。
it('drops the tab bar when the account cannot see payroll at all', () => {
  const html = render({ canViewPayroll: false, tab: 'daily' });
  expect(html).not.toContain('aria-label="公司费用付款管理页签"');
  expect(html).toContain('data-testid="daily-panel"');
});

// 第 7 条：板块可见性沿用公司台账权限键，没有权限的账号看不到入口。
it('hides the whole 公司费用付款管理 page without the company-ledger permission', () => {
  const ctx = context();
  expect(canStayOnPage('financial', 'companyExpensePayments', ctx)).toBe(false);
  expect(canStayOnPage('financial', 'companyExpensePayments', context({ canViewCompanyExpenses: true }))).toBe(true);
});

// 第 8 条：只有公司台账权限的账号落在财务管理的这个板块上，不会被弹走。
it('lands a company-ledger-only account on the new board instead of bouncing it away', () => {
  const ctx = context({ canViewCompanyExpenses: true });
  expect(resolvePageFallback('dashboard', 'funds', ctx)).toEqual({
    page: 'financial',
    financialView: 'companyExpensePayments',
  });
  expect(resolvePageFallback('financial', 'companyExpensePayments', ctx)).toBeNull();
});

// 第 5 条：页面标题与眉标认得这个新板块。
it('titles the board 公司费用付款管理 under FINANCE', () => {
  expect(pageTitle('financial', { selected: false, financialView: 'companyExpensePayments', inventoryView: 'summary', inventoryTabs: [] })).toBe('公司费用付款管理');
  expect(pageEyebrow('financial')).toBe('FINANCE');
});

// 第 9 条：旧存储把「费用统计」记成 active === "companyExpenses"，读回时要改写成
// 财务管理的「公司费用付款管理」，老用户升级后不落回默认页。
it('rewrites the retired companyExpenses navigation value into the new board', async () => {
  const { readNavigationState, NAVIGATION_STORAGE_KEY } = await import('../../src/services/appBootstrap');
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
    store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'companyExpenses', selectedId: 'c1' }));
    const restored = readNavigationState();
    expect(restored.active).toBe('financial');
    expect(restored.financialView).toBe('companyExpensePayments');
    // 改写只针对旧值：存的就是新板块时原样读回，不再多绕一层。
    store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'financial' }));
    expect(readNavigationState().active).toBe('financial');
    expect(readNavigationState().financialView).toBeUndefined();
  } finally {
    globals.window = previous;
  }
});
