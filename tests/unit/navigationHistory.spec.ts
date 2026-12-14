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
});
