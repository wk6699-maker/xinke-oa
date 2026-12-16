/**
 * 页面导航历史：按路由快照登记各页界面状态，提供前进后退与滚动位置恢复，并持久化到 sessionStorage；业务数据、凭据与表单内容不入历史。
 */
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { randomUUID } from '../services/uuid';

type Values = Record<string, unknown>;
type Binding = { read: () => Values; restore: (values: Values) => void };
type ScrollPosition = { x: number; y: number; panels: [number, number][] };
type Entry = { id: string; route: string; values: Record<string, Values>; scroll: ScrollPosition };
const storageKey = 'yunqiao-page-history-v1';
const markerKey = 'yunqiaoPage';
const scrollSelector = '.main, .records-scroll-control > :first-child';
const emptyScroll = (): ScrollPosition => ({ x: 0, y: 0, panels: [] });

export function navigationRoute(
  active: string,
  client: string,
  tab: string,
  inventory: string,
  financial: string,
  source?: string,
  scope?: string,
  companyExpense?: string,
) {
  return JSON.stringify(active === 'clients' ? [active, client, client ? tab : '', client ? scope || '' : '']
    : active === 'inventory' ? [active, inventory, source || '']
      : active === 'financial' ? [active, financial, source || '']
        // 台账组是容器：二级子视图不同即不同目的地，否则容器内切换会被合并成一条历史。
        : active === 'companyExpenses' ? [active, companyExpense || ''] : [active]);
}

/**
 * 票 03：发票台账管理已从财务管理组的二级视图迁入公司台账组容器。
 * 历史快照把那一页记成 route `["financial","invoices",source]`，读回时迁移成容器路由
 * `["companyExpenses","invoices"]`，并把快照里的 active/companyExpenseView 改写成容器的落点，
 * 否则恢复后会停在一页已不存在的财务分页上。纯函数，便于单测。
 */
export function migrateLegacyNavigationEntries(entries: Entry[]): Entry[] {
  return entries.map((entry) => {
    let route: unknown;
    try { route = JSON.parse(entry.route); } catch { return entry; }
    if (!Array.isArray(route)) return entry;
    // 票 06：删掉「工资管理」「日常费用管理」两个一级入口，两条旧路由连同快照里的
    // active/companyExpenseView/页签一起迁进台账组容器（companyExpenseView='companyExpensePayments'）。
    // 旧工资管理独立页留在「工资管理」页签，旧日常费用管理独立页留在「日常费用」页签。
    if (route[0] === 'payroll' || route[0] === 'dailyExpenses') {
      const app = entry.values?.app as Values | undefined;
      const tab = route[0] === 'payroll' ? 'payroll' : 'daily';
      const values: Record<string, Values> = { ...entry.values };
      values.app = { ...(app || {}), active: 'companyExpenses', companyExpenseView: 'companyExpensePayments', companyExpenseTab: tab, financialView: 'suppliers' };
      return { ...entry, route: JSON.stringify(['companyExpenses', 'companyExpensePayments', ...route.slice(1)]), values };
    }
    if (route[0] === 'companyExpenses') {
      // 票 01（公司费用付款管理）：台账组公司费用管理的旧「工资记录」页签（companyExpenseTab
      // === 'payrollRecords'）已迁到财务组新板块的「工资登记付款」页签。旧历史条目读回时
      // 改写成 financial + expensePayments + expensePaymentTab='payroll'；无权限时走正常回退。
      const app = entry.values?.app as Values | undefined;
      if (route[1] === 'companyExpensePayments' && app?.companyExpenseTab === 'payrollRecords') {
        const values: Record<string, Values> = { ...entry.values };
        const { companyExpenseTab: _dropped, companyExpenseView: _droppedView, ...rest } = app;
        values.app = {
          ...rest,
          active: 'financial',
          financialView: 'expensePayments',
          expensePaymentTab: 'payroll',
        };
        return { ...entry, route: JSON.stringify(['financial', 'expensePayments', ...route.slice(2)]), values };
      }
      // 新容器路由里 'payroll' 只表示「工资管理」，不需要迁移；旧板块路由的语义见下。
      return entry;
    }
    if (route[0] !== 'financial') return entry;
    // 票 06：公司费用管理从财务组的二级视图迁进台账组容器。
    // 票 04 时代板块页签是 "daily" | "payroll"，那个 payroll 指「工资记录」；
    // 票 05 把工资记录改名为 payrollRecords，'payroll' 改指「工资管理」——
    // 两个年代的快照值撞名，这里按路由来源（旧的 financial + companyExpensePayments）
    // 判定语义：来自旧板块的 'payroll' 一律迁成 'payrollRecords'，不是放任它当工资管理。
    if (route[1] === 'companyExpensePayments') {
      const app = entry.values?.app as Values | undefined;
      const storedTab = app?.companyExpenseTab;
      const tab = storedTab === 'payroll' ? 'payrollRecords' : storedTab ?? 'payroll';
      const values: Record<string, Values> = { ...entry.values };
      values.app = { ...(app || {}), active: 'companyExpenses', companyExpenseView: 'companyExpensePayments', companyExpenseTab: tab, financialView: 'suppliers' };
      return { ...entry, route: JSON.stringify(['companyExpenses', 'companyExpensePayments', ...route.slice(2)]), values };
    }
    const app = entry.values?.app as Values | undefined;
    if (route[1] === 'invoices') {
      // 容器路由规约与财务组一致：[active, 二级视图, 来源定位 id, ...]，route[2] 之后原样保留。
      const migrated = { ...entry, route: JSON.stringify(['companyExpenses', 'invoices', ...route.slice(2)]) };
      if (!app) return migrated;
      return {
        ...migrated,
        values: {
          ...entry.values,
          app: { ...app, active: 'companyExpenses', companyExpenseView: 'invoices', financialView: 'suppliers' },
        },
      };
    }
    // 票 04：客户退款管理与供应商退款管理合并成「退款管理」板块（financial + peerRefunds）。
    // 历史快照里的两个旧二级分页读回时改写成新板块路由，并把页签选择写进快照。
    if (route[1] !== 'customerRefunds' && route[1] !== 'supplierReturns') return entry;
    const tab = route[1] === 'customerRefunds' ? 'customer' : 'supplier';
    const values: Record<string, Values> = { ...entry.values };
    if (app) values.app = { ...app, active: 'financial', financialView: 'peerRefunds' };
    if (!values['refund-management']) values['refund-management'] = { tab };
    return { ...entry, route: JSON.stringify(['financial', 'peerRefunds', ...route.slice(2)]), values };
  });
}

// Only UI state is registered here. Business records, credentials and forms never enter history.
export class NavigationHistory {
  bindings = new Map<string, Binding>();
  entries: Entry[] = [];
  index = -1;
  owner = '';
  restoring = false;
  restoredEntry?: Entry;
  revision = 0;
  private listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private cancelScroll?: () => void;
  private bouncing = false;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  version = () => this.revision;
  private notify() { this.revision++; this.listeners.forEach(listener => listener()); }
  get current() { return this.entries[this.index]; }
  get canBack() { return this.index > 0; }
  get canForward() { return this.index >= 0 && this.index < this.entries.length - 1; }
  private persist() {
    try { sessionStorage.setItem(storageKey, JSON.stringify({ owner: this.owner, entries: this.entries, index: this.index })); } catch { /* History still works when storage is full or disabled. */ }
  }
  capture = () => {
    if (!this.current || this.restoring) return;
    this.bindings.forEach((binding, key) => { this.current.values[key] = binding.read(); });
    this.current.scroll = { x: window.scrollX, y: window.scrollY, panels: Array.from(document.querySelectorAll(scrollSelector), node => [node.scrollLeft, node.scrollTop]) };
  };
  private apply(entry: Entry) {
    this.restoredEntry = entry;
    this.restoring = true;
    this.bindings.forEach((binding, key) => { if (entry.values[key]) binding.restore(entry.values[key]); });
    this.notify();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.restoring = false;
      this.restoreScroll(entry);
    }, 0);
  }
  private restoreScroll(entry: Entry) {
    this.cancelScroll?.();
    let frame = 0;
    let stopped = false;
    const stop = () => { stopped = true; cancelAnimationFrame(frame); observer.disconnect(); mutations.disconnect(); clearTimeout(timeout); window.removeEventListener('wheel', stop); window.removeEventListener('touchstart', stop); window.removeEventListener('pointerdown', stop); window.removeEventListener('keydown', stop); };
    const restore = () => {
      if (stopped) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        window.scrollTo(entry.scroll.x, entry.scroll.y);
        document.querySelectorAll(scrollSelector).forEach((node, index) => {
          const position = entry.scroll.panels[index];
          if (position) { node.scrollLeft = position[0]; node.scrollTop = position[1]; }
        });
      });
    };
    // Tables may arrive asynchronously after the page mounts.
    const observer = new ResizeObserver(restore);
    const mutations = new MutationObserver(restore);
    if (document.querySelector('.main')) mutations.observe(document.querySelector('.main')!, { childList: true, subtree: true });
    if (document.querySelector('.main')) observer.observe(document.querySelector('.main')!);
    observer.observe(document.body);
    const timeout = setTimeout(stop, 2500);
    window.addEventListener('wheel', stop, { passive: true });
    window.addEventListener('touchstart', stop, { passive: true });
    window.addEventListener('pointerdown', stop);
    window.addEventListener('keydown', stop);
    this.cancelScroll = stop;
    restore();
  }
  commit(owner: string, route: string) {
    if (!owner) { this.reset(); return; }
    if (this.owner !== owner) {
      this.owner = owner;
      let saved: { owner: string; entries: Entry[]; index: number } | undefined;
      try { saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null'); } catch { /* Start a fresh history. */ }
      const marker = window.history.state?.[markerKey];
      if (saved?.owner === owner && Array.isArray(saved.entries) && saved.entries[saved.index]?.id === marker?.id && marker.owner === owner) {
        this.entries = migrateLegacyNavigationEntries(saved.entries); this.index = saved.index;
        this.apply(this.current);
        return;
      }
      this.entries = []; this.index = -1;
    }
    if (this.restoring) return;
    if (this.current?.route === route) { this.capture(); this.persist(); return; }
    this.cancelScroll?.();
    const entry: Entry = { id: randomUUID(), route, values: {}, scroll: emptyScroll() };
    // Keep the previous committed snapshot intact: children may already have unmounted.
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push(entry); this.index++;
    this.restoredEntry = undefined;
    this.capture();
    entry.scroll = emptyScroll();
    const state = { ...window.history.state, [markerKey]: { id: entry.id, owner } };
    if (this.index === 0) window.history.replaceState(state, '');
    else window.history.pushState(state, '');
    this.persist(); this.notify();
  }
  blocked() {
    const modal = document.querySelector('.modal-backdrop, [role="dialog"][aria-modal="true"]');
    if (!modal?.querySelector('input:not([disabled]), textarea:not([disabled]), select:not([disabled])')) return false;
    window.alert('请先保存或关闭当前表单，再返回或前进。');
    return true;
  }
  back = () => { if (this.canBack && !this.blocked()) { this.capture(); this.persist(); window.history.back(); } };
  forward = () => { if (this.canForward && !this.blocked()) { this.capture(); this.persist(); window.history.forward(); } };
  pop = (event: PopStateEvent) => {
    if (this.bouncing) { this.bouncing = false; return; }
    const marker = event.state?.[markerKey];
    const index = marker?.owner === this.owner ? this.entries.findIndex(entry => entry.id === marker.id) : -1;
    if (index < 0 || index === this.index) return;
    if (this.blocked()) { this.bouncing = true; window.history.go(this.index - index); return; }
    this.capture(); this.index = index; this.apply(this.current); this.persist();
  };
  reset() {
    if (!this.owner) return;
    this.cancelScroll?.(); clearTimeout(this.timer);
    this.owner = ''; this.entries = []; this.index = -1; this.restoring = false; this.restoredEntry = undefined;
    try { sessionStorage.removeItem(storageKey); } catch { /* Optional storage. */ }
    const state = { ...window.history.state }; delete state[markerKey]; window.history.replaceState(state, '');
    this.notify();
  }
  dispose() { clearTimeout(this.timer); this.cancelScroll?.(); }
  save = () => { this.capture(); this.persist(); };
}

const NavigationContext = createContext<NavigationHistory | null>(null);
export function NavigationHistoryProvider({ children }: { children: ReactNode }) {
  const [history] = useState(() => new NavigationHistory());
  useEffect(() => {
    const capture = () => { history.capture(); };
    const persist = history.save;
    window.addEventListener('popstate', history.pop);
    document.addEventListener('click', capture, true);
    document.addEventListener('keydown', capture, true);
    window.addEventListener('pagehide', persist);
    return () => { window.removeEventListener('popstate', history.pop); document.removeEventListener('click', capture, true); document.removeEventListener('keydown', capture, true); window.removeEventListener('pagehide', persist); history.dispose(); };
  }, [history]);
  return <NavigationContext.Provider value={history}>{children}</NavigationContext.Provider>;
}

export function useNavigationHistory() {
  const history = useContext(NavigationContext);
  useSyncExternalStore(history?.subscribe ?? (() => () => {}), history?.version ?? (() => 0));
  return history;
}

export function useNavigationSnapshot<T extends Record<string, readonly [unknown, (value: never) => void]>>(key: string, state: T) {
  const history = useContext(NavigationContext);
  const latest = useRef(state); latest.current = state;
  const restored = useRef<Entry | undefined>(undefined);
  const status = useRef({ restoring: false });
  useLayoutEffect(() => {
    if (!history) return;
    const binding: Binding = {
      read: () => Object.fromEntries(Object.entries(latest.current).map(([key, pair]) => [key, pair[0]])),
      restore: values => {
        status.current.restoring = true;
        for (const [name, value] of Object.entries(values)) {
          const pair = latest.current[name];
          if (pair) pair[1](value as never);
        }
        setTimeout(() => { status.current.restoring = false; }, 0);
      },
    };
    history.bindings.set(key, binding);
    const entry = history.current;
    if (entry && restored.current !== entry && history.restoredEntry === entry && entry.values[key]) binding.restore(entry.values[key]);
    restored.current = entry;
    return () => { if (history.bindings.get(key) === binding) history.bindings.delete(key); };
  });
  return status.current;
}
