import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NavigationHistory, navigationRoute } from '../../src/hooks/useNavigationHistory';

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
