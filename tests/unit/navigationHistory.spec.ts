import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NavigationHistory, migrateLegacyNavigationEntries, navigationRoute } from '../../src/hooks/useNavigationHistory';
import { readNavigationState, NAVIGATION_STORAGE_KEY } from '../../src/services/appBootstrap';

describe('page navigation history', () => {
  let history: NavigationHistory;
  beforeEach(() => {
    const storage = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    const browser = {
      state: {},
      replaceState(state: object) { this.state = state; },
      pushState(state: object) { this.state = state; },
      back: vi.fn(), forward: vi.fn(), go: vi.fn(),
    };
    vi.stubGlobal('window', { history: browser, scrollX: 0, scrollY: 0, alert: vi.fn() });
    vi.stubGlobal('document', { querySelectorAll: () => [], querySelector: () => null });
    history = new NavigationHistory();
  });
  afterEach(() => { history.dispose(); vi.unstubAllGlobals(); });

  it('coalesces the same page and preserves its filters when navigating away', () => {
    let search = 'camera';
    history.bindings.set('list', { read: () => ({ search, page: 3 }), restore: vi.fn() });
    history.commit('user', 'inventory');
    history.capture();
    search = '';
    history.commit('user', 'client');
    history.commit('user', 'client');
    expect(history.entries).toHaveLength(2);
    expect(history.entries[0].values.list).toEqual({ search: 'camera', page: 3 });
    expect(history.canBack).toBe(true);
    expect(history.canForward).toBe(false);
  });

  it('drops the forward branch after navigating to another page', () => {
    history.commit('user', 'a'); history.commit('user', 'b'); history.commit('user', 'c');
    history.index = 1;
    history.commit('user', 'd');
    expect(history.entries.map(entry => entry.route)).toEqual(['a', 'b', 'd']);
    expect(history.canForward).toBe(false);
  });

  it('does not restore the previous account history', () => {
    history.commit('first', 'a'); history.commit('first', 'b');
    history.commit('second', 'home');
    expect(history.entries.map(entry => entry.route)).toEqual(['home']);
    expect(history.canBack).toBe(false);
    history.reset();
    expect(history.entries).toEqual([]);
    expect(sessionStorage.getItem('yunqiao-page-history-v1')).toBeNull();
  });

  it('ignores inactive detail tabs and distinguishes active document destinations', () => {
    expect(navigationRoute('clients', '', 'cost', '', '')).toBe(navigationRoute('clients', '', 'fee', '', ''));
    expect(navigationRoute('clients', 'id', 'cost', '', '')).not.toBe(navigationRoute('clients', 'id', 'fee', '', ''));
    expect(navigationRoute('inventory', '', '', 'purchase', '', 'a')).not.toBe(navigationRoute('inventory', '', '', 'purchase', '', 'b'));
  });

  // 票 03：历史快照把发票台账记成财务组的二级分页，读回时迁到台账组容器。
  it('migrates legacy financial + invoices snapshots to the ledger container', () => {
    const scroll = { x: 0, y: 0, panels: [] };
    const entries = migrateLegacyNavigationEntries([
      { id: 'a', route: JSON.stringify(['financial', 'invoices', 'doc-1']), values: { app: { active: 'financial', financialView: 'invoices' } }, scroll },
      { id: 'b', route: JSON.stringify(['companyExpenses', 'companyInfo']), values: {}, scroll },
    ]);
    // 票 03 修复（F2）：容器路由保留来源定位 id，迁移后仍能定位到那一条。
    expect(JSON.parse(entries[0].route)).toEqual(['companyExpenses', 'invoices', 'doc-1']);
    expect(entries[0].values.app).toMatchObject({ active: 'companyExpenses', companyExpenseView: 'invoices', financialView: 'suppliers' });
    // 非发票的旧路由一条都不动。
    expect(entries[1].route).toBe(JSON.stringify(['companyExpenses', 'companyInfo']));
  });

  // 票 03 修复（F1）：旧二级键在任何页面都会留着上一次财务视图，反向断言它不能覆盖
  // 「最后停在客户页」这种真实最后位置。
  it('keeps the last location when the legacy invoice key belongs to another page', () => {
    const previous = (globalThis as { window?: unknown }).window;
    const store = new Map<string, string>();
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, value); },
      },
    };
    try {
      store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'clients', financialView: 'invoices' }));
      const restored = readNavigationState();
      expect(restored.active).toBe('clients');
      expect(restored.financialView).toBeUndefined();
      expect(restored.companyExpenseView).toBeUndefined();
      // 正向：旧最后位置确实在财务组时，才迁到台账容器的发票子视图。
      store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'financial', financialView: 'invoices' }));
      const migrated = readNavigationState();
      expect(migrated.active).toBe('companyExpenses');
      expect(migrated.companyExpenseView).toBe('invoices');
    } finally {
      (globalThis as { window?: unknown }).window = previous;
    }
  });

  // 票 04：客户退款管理与供应商退款管理合并成「退款管理」板块，旧快照读回时改写成新板块并记住页签。
  it('migrates legacy refund snapshots to the refund management block with the right tab', () => {
    const scroll = { x: 0, y: 0, panels: [] };
    const entries = migrateLegacyNavigationEntries([
      { id: 'c', route: JSON.stringify(['financial', 'customerRefunds', 'refund-1']), values: { app: { active: 'financial', financialView: 'customerRefunds' } }, scroll },
      { id: 's', route: JSON.stringify(['financial', 'supplierReturns']), values: {}, scroll },
    ]);
    expect(JSON.parse(entries[0].route)).toEqual(['financial', 'peerRefunds', 'refund-1']);
    expect(entries[0].values.app).toMatchObject({ active: 'financial', financialView: 'peerRefunds' });
    expect(entries[0].values['refund-management']).toEqual({ tab: 'customer' });
    expect(JSON.parse(entries[1].route)).toEqual(['financial', 'peerRefunds']);
    expect(entries[1].values['refund-management']).toEqual({ tab: 'supplier' });
  });

  // 票 06：公司费用付款管理挪进台账组容器，工资管理与日常费用管理两个一级入口被删。
  // 三条旧路由连同页签一起迁到容器 + companyExpensePayments 子视图。
  it('migrates the three retired company-expense routes into the ledger container', () => {
    const scroll = { x: 0, y: 0, panels: [] };
    const entries = migrateLegacyNavigationEntries([
      { id: 'board', route: JSON.stringify(['financial', 'companyExpensePayments']), values: { app: { active: 'financial', financialView: 'companyExpensePayments' } }, scroll },
      { id: 'payroll', route: JSON.stringify(['payroll']), values: { app: { active: 'payroll' } }, scroll },
      { id: 'daily', route: JSON.stringify(['dailyExpenses']), values: { app: { active: 'dailyExpenses' } }, scroll },
    ]);
    // 旧板块保留在「工资管理」页签（票面第 7 条口径）。
    expect(JSON.parse(entries[0].route)).toEqual(['companyExpenses', 'companyExpensePayments']);
    expect(entries[0].values.app).toMatchObject({ active: 'companyExpenses', companyExpenseView: 'companyExpensePayments', companyExpenseTab: 'payroll', financialView: 'suppliers' });
    // 旧「工资管理」独立页 → 工资管理页签；旧「日常费用管理」独立页 → 日常费用页签。
    expect(JSON.parse(entries[1].route)).toEqual(['companyExpenses', 'companyExpensePayments']);
    expect(entries[1].values.app).toMatchObject({ active: 'companyExpenses', companyExpenseView: 'companyExpensePayments', companyExpenseTab: 'payroll' });
    expect(JSON.parse(entries[2].route)).toEqual(['companyExpenses', 'companyExpensePayments']);
    expect(entries[2].values.app).toMatchObject({ active: 'companyExpenses', companyExpenseView: 'companyExpensePayments', companyExpenseTab: 'daily' });
  });

  // 票 06 遗留②：票 04 时代的板块页签是 'daily' | 'payroll'，那个 payroll 指「工资记录」；
  // 票 05 把工资记录改名 payrollRecords，'payroll' 改指「工资管理」——两个年代的快照撞名。
  // 旧板块路由里的 'payroll' 必须按旧语义迁成 payrollRecords，不能放任它当工资管理。
  it('reads the legacy board tab payroll as the old payroll-records meaning, not as 工资管理', () => {
    const scroll = { x: 0, y: 0, panels: [] };
    const entries = migrateLegacyNavigationEntries([
      { id: 'a', route: JSON.stringify(['financial', 'companyExpensePayments']), values: { app: { active: 'financial', companyExpenseTab: 'payroll' } }, scroll },
      { id: 'b', route: JSON.stringify(['financial', 'companyExpensePayments']), values: { app: { active: 'financial', companyExpenseTab: 'daily' } }, scroll },
      // 新容器里的 'payroll' 是「工资管理」：已经在新容器里的路由一条都不动。
      { id: 'c', route: JSON.stringify(['companyExpenses', 'companyExpensePayments']), values: { app: { active: 'companyExpenses', companyExpenseTab: 'payroll' } }, scroll },
    ]);
    expect(entries[0].values.app).toMatchObject({ companyExpenseTab: 'payrollRecords' });
    expect(entries[1].values.app).toMatchObject({ companyExpenseTab: 'daily' });
    expect(entries[2].route).toBe(JSON.stringify(['companyExpenses', 'companyExpensePayments']));
    expect(entries[2].values.app).toMatchObject({ companyExpenseTab: 'payroll' });
  });

  // 票 04：持久导航值里的两个旧退款二级视图读回时改写成 peerRefunds 并带上页签。
  it('migrates legacy refund views when restoring the last location', () => {
    const previous = (globalThis as { window?: unknown }).window;
    const store = new Map<string, string>();
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, value); },
      },
    };
    try {
      store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'financial', financialView: 'customerRefunds' }));
      const customer = readNavigationState();
      expect(customer.active).toBe('financial');
      expect(customer.financialView).toBe('peerRefunds');
      expect(customer.refundTab).toBe('customer');
      store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'financial' }));
      store.set('yunqiao-financial-view', 'supplierReturns');
      const supplier = readNavigationState();
      expect(supplier.financialView).toBe('peerRefunds');
      expect(supplier.refundTab).toBe('supplier');
      // 旧二级键属于别的页面时不算数，不把最后位置改成退款管理。
      store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'clients' }));
      const clients = readNavigationState();
      expect(clients.active).toBe('clients');
      expect(clients.financialView).toBeUndefined();
      expect(clients.refundTab).toBeUndefined();
    } finally {
      (globalThis as { window?: unknown }).window = previous;
    }
  });

  // 票 04 修复轮（F1/F2 反向用例）：最后停在财务组「资金账户管理」时，单独存的旧退款值属于
  // 别的页面/旧会话，不得把落点迁成退款管理，也不得改写页签 —— 快照有二级键就以快照为准。
  it('keeps the snapshot financial view when a stale refund key remains', () => {
    const previous = (globalThis as { window?: unknown }).window;
    const store = new Map<string, string>();
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, value); },
      },
    };
    try {
      store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'financial', financialView: 'funds' }));
      store.set('yunqiao-financial-view', 'customerRefunds');
      const restored = readNavigationState();
      expect(restored.active).toBe('financial');
      // 快照是 funds，不会被旧键迁成 peerRefunds；页面初值据此整体返回 funds。
      expect(restored.financialView).toBe('funds');
      expect(restored.refundTab).toBeUndefined();
    } finally {
      (globalThis as { window?: unknown }).window = previous;
    }
  });

  // 票 04 修复轮（F1 反向用例）：快照与旧键矛盾时一律以快照为准，页签归属也跟着快照选。
  it('prefers the snapshot financial view over a conflicting legacy key', () => {
    const previous = (globalThis as { window?: unknown }).window;
    const store = new Map<string, string>();
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, value); },
      },
    };
    try {
      store.set(NAVIGATION_STORAGE_KEY, JSON.stringify({ active: 'financial', financialView: 'customerRefunds' }));
      store.set('yunqiao-financial-view', 'supplierReturns');
      const restored = readNavigationState();
      expect(restored.active).toBe('financial');
      expect(restored.financialView).toBe('peerRefunds');
      // 快照说客户退款，页签就该落在客户侧，不被旧键改成供应商。
      expect(restored.refundTab).toBe('customer');
    } finally {
      (globalThis as { window?: unknown }).window = previous;
    }
  });

  // 票 06：三条旧持久导航值（financial+companyExpensePayments / payroll / dailyExpenses）
  // 读回时都迁到台账组容器 + companyExpensePayments，并按来源落在对应页签。
  it('restores the three retired company-expense navigation values into the container', () => {
    const previous = (globalThis as { window?: unknown }).window;
    const store = new Map<string, string>();
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, value); },
      },
    };
    const read = (value: Record<string, unknown>) => {
      store.set(NAVIGATION_STORAGE_KEY, JSON.stringify(value));
      return readNavigationState();
    };
    try {
      // 旧财务组的公司费用付款管理 → 工资管理页签。
      const board = read({ active: 'financial', financialView: 'companyExpensePayments' });
      expect(board.active).toBe('companyExpenses');
      expect(board.companyExpenseView).toBe('companyExpensePayments');
      expect(board.companyExpenseTab).toBe('payroll');
      expect(board.financialView).toBeUndefined();
      // 旧工资管理独立页 → 同样是工资管理页签。
      const payroll = read({ active: 'payroll' });
      expect(payroll.active).toBe('companyExpenses');
      expect(payroll.companyExpenseView).toBe('companyExpensePayments');
      expect(payroll.companyExpenseTab).toBe('payroll');
      // 旧日常费用管理独立页 → 日常费用页签。
      const daily = read({ active: 'dailyExpenses' });
      expect(daily.active).toBe('companyExpenses');
      expect(daily.companyExpenseView).toBe('companyExpensePayments');
      expect(daily.companyExpenseTab).toBe('daily');
      // 已是新容器的持久值不再被迁移改写。
      const current = read({ active: 'companyExpenses', companyExpenseView: 'invoices' });
      expect(current.active).toBe('companyExpenses');
      expect(current.companyExpenseView).toBe('invoices');
      expect(current.companyExpenseTab).toBeUndefined();
    } finally {
      (globalThis as { window?: unknown }).window = previous;
    }
  });

  // 票 01 第 9 条：台账组容器也要按二级子视图区分历史条目，否则在容器里切子视图
  // 会被当成同一页而合并，后退回不到上一个子视图。
  it('distinguishes the ledger container sub-views', () => {
    const view = (companyExpense: string) =>
      navigationRoute('companyExpenses', '', 'fee', '', '', undefined, undefined, companyExpense);
    expect(view('companyInfo')).not.toBe(view('companyExpensePayments'));
    expect(view('companyInfo')).not.toBe(view('invoices'));
    expect(view('companyInfo')).toBe(view('companyInfo'));
    // 其他一级页面的路由串不受这个新维度影响。
    expect(navigationRoute('dashboard', '', 'fee', '', '', undefined, undefined, 'companyInfo')).toBe(
      navigationRoute('dashboard', '', 'fee', '', ''),
    );
  });

  // 票 05：公司费用付款管理的页签扩成三值，刷新后要回到同一个页签（状态走导航快照，键值原样存取）。
  it('restores the three-value company-expense tab after a reload', () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => setTimeout(callback, 0));
    vi.stubGlobal('cancelAnimationFrame', (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
    let tab = 'payrollRecords';
    const restored = vi.fn();
    const binding = {
      read: () => ({ companyExpenseTab: tab }),
      restore: (values: Record<string, unknown>) => restored(values.companyExpenseTab),
    };
    history.bindings.set('app', binding);
    history.commit('user', 'companyExpenses');
    // 刷新页面：新的 history 实例从 sessionStorage 读回同一账号的历史并恢复绑定。
    const fresh = new NavigationHistory();
    tab = 'daily';
    fresh.bindings.set('app', binding);
    fresh.commit('user', 'companyExpenses');
    expect(restored).toHaveBeenCalledWith('payrollRecords');
    fresh.dispose();
  });
});
