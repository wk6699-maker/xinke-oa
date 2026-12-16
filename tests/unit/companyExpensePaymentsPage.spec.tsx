import { createElement, type ReactElement } from 'react';
import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import CompanyExpensePage, { expenseTabs, type ExpenseTab } from '../../src/components/CompanyExpensePage';
import { money } from '../../src/services/formatters';
import { pageEyebrow, pageTitle } from '../../src/services/pageTitles';
import { canStayOnPage, resolvePageFallback, type PageAccessContext } from '../../src/services/pageAccess';
import { usePageAssembly } from '../../src/components/PageAssembly';

type ApiFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const apiFetch = (async () => new Response('{"records":[]}')) as unknown as ApiFetch;

const render = (extra: Partial<Parameters<typeof CompanyExpensePage>[0]> = {}) =>
  renderToStaticMarkup(
    <CompanyExpensePage
      canViewPayroll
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

// 票 03：台账组「公司费用管理」只剩两个页签，顺序固定为日常费用、工资管理，默认停在日常费用。
// 原「工资记录」页签（工资登记付款）已迁到财务组「公司费用付款管理」板块。
it('offers only the two tabs of 公司费用管理 in order and lands on 日常费用 by default', () => {
  const html = render();
  expect(html).toContain('aria-label="公司费用管理页签"');
  expect(expenseTabs.map((tab) => tab.key)).toEqual(['daily', 'payroll']);
  expect(expenseTabs.map((tab) => tab.label)).toEqual(['日常费用', '工资管理']);
  const daily = html.indexOf('>日常费用<');
  const payroll = html.indexOf('>工资管理<');
  expect(daily).toBeGreaterThan(-1);
  expect(payroll).toBeGreaterThan(daily);
  expect(html).not.toContain('>工资记录<');
  expect(html.match(/role="tab"/g)).toHaveLength(2);
  // 默认页签是日常费用：它的内容在，工资面板不在。
  expect(html).toContain('data-testid="daily-panel"');
  expect(html).not.toContain('aria-label="工资记录筛选条件"');
  expect(html).toContain('aria-selected="true"');
});

// 票 05：页签行沿用资金账户管理的 .funds-page-tabs，不再自建 .company-expense-tabs。
it('uses the 资金账户管理 tab row class instead of a board-specific one', () => {
  const html = render();
  expect(html).toContain('class="funds-page-tabs"');
  expect(html).not.toContain('company-expense-tabs');
});

// 票 05：工资管理页签渲染外层注入的完整工资管理面板，并且不与另外两个页签同时出现。
it('renders the injected 工资管理 panel only on the payroll tab', () => {
  const html = render({
    tab: 'payroll',
    payrollManagementContent: <div data-testid="payroll-management-panel">工资管理面板</div>,
  });
  expect(html).toContain('data-testid="payroll-management-panel"');
  expect(html).not.toContain('data-testid="daily-panel"');
  expect(html).not.toContain('工资费用');
  expect(html).toMatch(/aria-selected="true"[^>]*>工资管理</);
});

// 第 3 条：日常费用页签是原列表的完整搬迁，页面不再自带那套六列汇总表与两张卡。
it('renders the daily-expense list as given instead of a second, hand-built summary table', () => {
  const html = render();
  expect(html).toContain('日常费用列表');
  expect(html).not.toContain('统计费用');
  expect(html).not.toContain('费用笔数');
});

// 第 4 条（票 03）：原「工资记录」页签的汇总表（两张卡、六列）已随页签迁出，
// 台账组里任何页签都不再渲染它，即便受控值残留旧键 payrollRecords。
it('no longer renders the payroll-records summary cards or six columns inside the ledger board', () => {
  for (const tab of ['daily', 'payroll', 'payrollRecords'] as Array<ExpenseTab>) {
    const html = render({ canViewPayroll: true, tab, payrollManagementContent: <div data-testid="payroll-management-panel">工资管理面板</div> });
    expect(html).not.toContain('工资费用');
    expect(html).not.toContain('已发放工资');
    expect(html).not.toContain('company-expense-analysis-panel');
  }
});

// 第 3 条补充：工资权限缺位时页签栏整个不出现，页面只剩日常费用。
it('drops the tab bar when the account cannot see payroll at all', () => {
  const html = render({ canViewPayroll: false, tab: 'daily' });
  expect(html).not.toContain('aria-label="公司费用管理页签"');
  expect(html).toContain('data-testid="daily-panel"');
});

// 票 06 遗留①的另一面：只有「查看本人工资条」权限的账号没有日常费用权限，
// 受控页签停在 daily 时要回落到工资管理页，不能渲染一块自己没有权限的日常费用区。
it('falls back to the payroll tab when the account can see payroll but not daily expenses', () => {
  const html = render({
    canViewDaily: false,
    tab: 'daily',
    payrollManagementContent: <div data-testid="payroll-management-panel">工资管理面板</div>,
  });
  expect(html).toContain('data-testid="payroll-management-panel"');
  expect(html).not.toContain('data-testid="daily-panel"');
  // 有工资权限时页签栏仍在，且选中的是工资管理。
  expect(html).toContain('aria-label="公司费用管理页签"');
  expect(html).toMatch(/aria-selected="true"[^>]*>工资管理</);
});

// 票 05 遗留③：快照或旧链接给来非法页签值（如 'bogus'）时回落日常费用，不能渲染空白页签。
// 这里给足两项权限（canViewPayroll 与 canViewDaily 都为 true），把回落行为本身单独钉住。
it('falls back to the daily panel and the 日常费用 tab for an illegal tab value', () => {
  const html = render({
    canViewPayroll: true,
    canViewDaily: true,
    tab: 'bogus' as ExpenseTab,
    payrollManagementContent: <div data-testid="payroll-management-panel">工资管理面板</div>,
  });
  expect(html).toContain('data-testid="daily-panel"');
  expect(html).not.toContain('data-testid="payroll-management-panel"');
  expect(html).not.toContain('正在加载工资管理');
  expect(html).toMatch(/aria-selected="true"[^>]*>日常费用</);
  expect(html).not.toMatch(/aria-selected="true"[^>]*>工资管理</);
});

// 票 06 遗留①：没有工资权限时即使受控值停在工资两页签，也要回到日常费用，不留空白内容区。
it('falls back to the daily tab when the account cannot see payroll at all', () => {
  const html = render({ canViewPayroll: false, tab: 'payroll' });
  expect(html).toContain('data-testid="daily-panel"');
  expect(html).not.toContain('aria-label="公司费用管理页签"');
});

// 第 7 条（票 06）：板块可见性是四个权限键的并集，落在台账组容器上；
// 一个都没有的账号看不到入口，财务组也不再认这条旧二级值。
it('hides the whole 公司费用管理 page without any of the four ledger permissions', () => {
  const ctx = context();
  expect(canStayOnPage('companyExpenses', 'companyExpensePayments', ctx)).toBe(false);
  expect(canStayOnPage('companyExpenses', 'companyExpensePayments', context({ canViewCompanyExpenses: true }))).toBe(true);
  // 只有「查看本人工资条」/员工工资/日常费用权限的账号同样留在板块里（否则工资条页面被藏起来）。
  expect(canStayOnPage('companyExpenses', 'companyExpensePayments', context({ canAccess: (key) => key === 'payrollOwn' }))).toBe(true);
  expect(canStayOnPage('companyExpenses', 'companyExpensePayments', context({ canAccess: (key) => key === 'payroll' }))).toBe(true);
  expect(canStayOnPage('companyExpenses', 'companyExpensePayments', context({ canViewDailyExpenses: true }))).toBe(true);
  // 票 06：财务组的「公司费用付款管理」二级值已删，不再是可停留组合。
  expect(canStayOnPage('financial', 'companyExpensePayments', context({ canViewCompanyExpenses: true }))).toBe(false);
});

// 第 8 条：只有公司台账权限的账号落在台账组容器的公司费用子视图上，不会被弹走。
it('lands a company-ledger-only account on the new board instead of bouncing it away', () => {
  const ctx = context({ canViewCompanyExpenses: true });
  expect(resolvePageFallback('dashboard', 'funds', ctx)).toEqual({
    page: 'companyExpenses',
    financialView: 'funds',
    companyExpenseView: 'companyExpensePayments',
  });
  expect(resolvePageFallback('companyExpenses', 'funds', ctx, 'companyExpensePayments')).toBeNull();
});

// 第 5 条（票 06）：板块改名「公司费用管理」，落在台账组容器下，眉标随容器。
it('titles the board 公司费用管理 under the ledger group', () => {
  const base = { selected: false, financialView: 'suppliers', inventoryView: 'summary', inventoryTabs: [] as ReadonlyArray<readonly string[]> };
  expect(pageTitle('companyExpenses', { ...base, companyExpenseView: 'companyExpensePayments' })).toBe('公司费用管理');
  expect(pageEyebrow('companyExpenses', 'companyExpensePayments')).toBe('COMPANY EXPENSES');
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
    // 票 01：台账组已扶正为容器，读回时留在容器里并指名子视图，不再改写成财务管理。
    expect(restored.active).toBe('companyExpenses');
    expect(restored.companyExpenseView).toBe('companyExpensePayments');
    // 新持久值带了二级视图时原样收敛保留（旧值只记 active 没有二级视图才补默认）。
    store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'companyExpenses', companyExpenseView: 'companyInfo' }));
    expect(readNavigationState().active).toBe('companyExpenses');
    expect(readNavigationState().companyExpenseView).toBe('companyInfo');
    // 改写只针对旧值：存的就是新板块时原样读回，不再多绕一层。
    store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'financial' }));
    expect(readNavigationState().active).toBe('financial');
    expect(readNavigationState().financialView).toBeUndefined();
  } finally {
    globals.window = previous;
  }
});

// 票 01：台账组容器 companyExpenses 按二级值 companyExpenseView 分发子视图。
// 三个子视图各一条、缺失/非法值落确定默认、旧的独立 companyInfo 一级值仍渲染公司信息视图。
vi.mock('../../src/components/pages/CompanyInfoView', () => ({
  CompanyInfoView: () => createElement('div', null, 'company-info-view'),
}));
vi.mock('../../src/components/pages/CompanyExpenseView', () => ({
  CompanyExpenseView: () => createElement('div', null, 'company-expense-view'),
}));
vi.mock('../../src/components/pages/InvoiceLedgerView', () => ({
  InvoiceLedgerView: () => createElement('div', null, 'invoice-ledger-view'),
}));
vi.mock('../../src/components/modals/RootModals', () => ({ RootModals: () => null }));
vi.mock('../../src/components/pages/BorrowingView', () => ({
  BorrowingView: () => createElement('div', null, 'borrowing-view'),
}));

const assemblyCtx = (overrides: Record<string, unknown> = {}) => ({
  active: 'companyExpenses',
  financialView: 'funds',
  session: { id: 'admin', name: '管理员' },
  canAccess: () => false,
  apiFetch,
  notify: () => {},
  money,
  formatClientCreatedAt: (value: string) => value,
  ...overrides,
});

function Assembly({ ctx }: { ctx: unknown }) {
  return usePageAssembly(ctx as Parameters<typeof usePageAssembly>[0]) as ReactElement;
}

function renderAssembly(overrides: Record<string, unknown> = {}) {
  return renderToStaticMarkup(createElement(Assembly, { ctx: assemblyCtx(overrides) }));
}

it('dispatches the 台账组 container to 公司信息管理', () => {
  const html = renderAssembly({ companyExpenseView: 'companyInfo' });
  expect(html).toContain('company-info-view');
  expect(html).not.toContain('company-expense-view');
  expect(html).not.toContain('invoice-ledger-view');
});

it('dispatches the 台账组 container to 公司费用管理', () => {
  const html = renderAssembly({ companyExpenseView: 'companyExpensePayments' });
  expect(html).toContain('company-expense-view');
  expect(html).not.toContain('company-info-view');
  expect(html).not.toContain('invoice-ledger-view');
});

it('dispatches the 台账组 container to 发票台账', () => {
  const html = renderAssembly({ companyExpenseView: 'invoices' });
  expect(html).toContain('invoice-ledger-view');
  expect(html).not.toContain('company-info-view');
  expect(html).not.toContain('company-expense-view');
});

// 票 03：发票台账管理从财务组迁入台账组容器后，财务组那条分页不再渲染。
it('no longer dispatches financial + invoices to the ledger page', () => {
  expect(renderAssembly({ active: 'financial', financialView: 'invoices' })).not.toContain('invoice-ledger-view');
});

it('falls back to the default sub-view when the container has no usable 二级值', () => {
  for (const companyExpenseView of [undefined, null, '', 'dailyExpenses']) {
    const html = renderAssembly({ companyExpenseView });
    expect(html).toContain('company-expense-view');
  }
});

it('keeps the standalone companyInfo page value rendering 公司信息管理', () => {
  const html = renderAssembly({ active: 'companyInfo', companyExpenseView: undefined });
  expect(html).toContain('company-info-view');
});

// 票 03：旧持久值把发票记成 financialView === 'invoices'，读回时迁到台账组容器。
it('rewrites the retired financial + invoices navigation value into the ledger container', async () => {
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
    store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'financial', financialView: 'invoices' }));
    const restored = readNavigationState();
    expect(restored.active).toBe('companyExpenses');
    expect(restored.companyExpenseView).toBe('invoices');
    expect(restored.financialView).toBeUndefined();
    // 新持久值（台账组容器 + 发票子视图）原样读回。
    store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'companyExpenses', companyExpenseView: 'invoices' }));
    expect(readNavigationState().active).toBe('companyExpenses');
    expect(readNavigationState().companyExpenseView).toBe('invoices');
    // 财务组的新持久值不再被误判成发票位置。
    store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'financial', companyExpenseView: 'companyInfo' }));
    expect(readNavigationState().active).toBe('financial');
    expect(readNavigationState().companyExpenseView).toBe('companyInfo');
  } finally {
    globals.window = previous;
  }
});

// 票 03 修复（F3）：台账组是容器，眉标与标题跟着二级子视图走（公司信息子视图保持 COMPANY INFORMATION）。
it('keeps the company-info eyebrow and ledger titles inside the container', () => {
  expect(pageEyebrow('companyExpenses', 'companyInfo')).toBe('COMPANY INFORMATION');
  expect(pageEyebrow('companyExpenses', 'invoices')).toBe('COMPANY EXPENSES');
  expect(pageEyebrow('companyExpenses', 'companyExpensePayments')).toBe('COMPANY EXPENSES');
  expect(pageEyebrow('companyExpenses')).toBe('COMPANY EXPENSES');
  expect(pageEyebrow('financial')).toBe('FINANCE');
  expect(pageEyebrow('companyInfo')).toBe('COMPANY INFORMATION');
  const base = { selected: false, financialView: 'suppliers', inventoryView: 'stock', inventoryTabs: [] as ReadonlyArray<readonly string[]> };
  expect(pageTitle('companyExpenses', { ...base, companyExpenseView: 'invoices' })).toBe('发票台账管理');
  expect(pageTitle('companyExpenses', { ...base, companyExpenseView: 'companyInfo' })).toBe('公司信息管理');
  expect(pageTitle('companyExpenses', base)).toBe('公司台账管理');
  expect(pageTitle('financial', { ...base, financialView: 'supplierPurchases' })).toBe('供应商采购结算');
});

// 票 03 修复（F1）：旧发票键只说明「上次在财务组的二级是发票」，它不能覆盖真正的最后位置。
it('does not hijack the last location with a stale invoice key from another page', async () => {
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
    // 最后停在客户页，但单独存的财务二级值还留着 'invoices'：不得被改写成发票页。
    store.set('yunqiao-financial-view', 'invoices');
    store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'clients', financialView: 'invoices' }));
    const navigation = readNavigationState();
    expect(navigation.active).toBe('clients');
    expect(navigation.companyExpenseView).toBeUndefined();
    expect(navigation.financialView).toBeUndefined();
    // App.tsx 的迁移前置：只有最后位置在财务组，旧二级键才算发票落点。
    const legacyInvoiceLocation = navigation.active === 'financial' && store.get('yunqiao-financial-view') === 'invoices';
    expect(legacyInvoiceLocation).toBe(false);
    // 同一份键，最后位置在财务组时才迁移。
    store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'financial', financialView: 'invoices' }));
    const migrated = readNavigationState();
    expect(migrated.active).toBe('companyExpenses');
    expect(migrated.companyExpenseView).toBe('invoices');
  } finally {
    globals.window = previous;
  }
});

// 票 02：借款还款管理从一级页面迁入财务管理的二级视图。
it('dispatches financial + borrowing to the borrowing view and retires the standalone borrowing page value', () => {
  const html = renderAssembly({ active: 'financial', financialView: 'borrowing' });
  expect(html).toContain('borrowing-view');
  expect(renderAssembly({ active: 'borrowing' })).not.toContain('borrowing-view');
});

it('rewrites the retired borrowing navigation value into financial + borrowing', async () => {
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
    store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'borrowing' }));
    const restored = readNavigationState();
    expect(restored.active).toBe('financial');
    expect(restored.financialView).toBe('borrowing');
    // 新持久值 active === 'financial' 不补借款二级视图。
    store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'financial' }));
    expect(readNavigationState().active).toBe('financial');
    expect(readNavigationState().financialView).toBeUndefined();
  } finally {
    globals.window = previous;
  }
});
