import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { updatePermissionSelection, permissionGroupSelection, type PermissionHierarchy } from '../../src/services/permissions';
import { fundsSections, fundsSectionMarker, hasFundsPermission, upgradeFundsPermissions } from '../../shared/funds-permissions.mjs';
import { FundsAccounts } from '../../src/components/FundsAccounts';
import type { PermissionKey, User } from '../../src/types/domain';
import { fundsLedgerView, fundsTransfersView } from '../../server/funds-report.mjs';
import { previewFundsHistory } from '../../server/funds-history.mjs';
import { correctFundsTransfer } from '../../server/funds-ledger.mjs';

const hierarchy: PermissionHierarchy = { clientSubPermissions: [], feeSubPermissions: [], paymentSubPermissions: [], costSubPermissions: [], infoSubPermissions: [], companyExpensePermissions: [], dailyExpenseSubPermissions: [], companyInfoSubPermissions: [] };
const toggle = (selected: PermissionKey[], key: PermissionKey, enabled: boolean) => updatePermissionSelection(selected, key, enabled, hierarchy);
const user = { id: 'clerk', role: '会计', status: '正常', permissionGroupId: 'cashier' } as User;

describe('three funds sections', () => {
  it('selects and clears every section through either ancestor', () => {
    for (const parent of ['fundsView', 'financial'] as const) {
      const selected = toggle(['clients'], parent, true);
      expect(selected).toEqual(expect.arrayContaining(['financial', 'fundsView', fundsSectionMarker, ...fundsSections.map(section => section.key)]));
      const cleared = toggle(selected, parent, false);
      expect(cleared).toContain('clients');
      for (const section of fundsSections) expect(cleared).not.toContain(section.key);
    }
  });
  it('links each section to its ancestors without granting siblings', () => {
    for (const section of fundsSections) {
      const selected = toggle([], section.key, true);
      expect(selected.sort()).toEqual(['financial', 'fundsView', fundsSectionMarker, section.key].sort());
      for (const other of fundsSections) expect(hasFundsPermission(selected, other.key)).toBe(other === section);
      const cleared = toggle(selected, section.key, false);
      for (const other of fundsSections) expect(hasFundsPermission(cleared, other.key)).toBe(false);
      // 取消最后一个板块后不能留下悬空标记，否则「项已选」比实际勾选多，树上再次对不上。
      // 票 59：取消最后一个板块时 fundsView 一并移除，财务祖先也不再保留空壳。
      expect(cleared).not.toContain('fundsView');
      expect(cleared).not.toContain(fundsSectionMarker);
      expect(cleared).not.toContain('financial');
    }
  });
  it('keeps remaining sections and does not revive legacy grants', () => {
    expect(fundsSections.map(section => section.view)).toEqual(['ledger', 'transfers', 'accounts']);
    const selected = toggle([], 'fundsView', true);
    const cleared = toggle(selected, 'fundsTransfersView', false);
    expect(hasFundsPermission(cleared, 'fundsLedgerView')).toBe(true);
    // 旧权限键 fundsReconcile 仍按原样保留（不再影响任何页面），fundsTransfer 等衍生键由板块决定。
    expect(hasFundsPermission(['fundsView', fundsSectionMarker, 'fundsTransfer'], 'fundsTransfer')).toBe(false);
    expect(hasFundsPermission(['fundsView', fundsSectionMarker, 'fundsReconcile'], 'fundsReconcile')).toBe(true);
  });
  it('upgrades legacy groups without mutating stored permissions', () => {
    const legacy: PermissionKey[] = ['fundsView', 'fundsReconcile'];
    expect(upgradeFundsPermissions(legacy)).toEqual(expect.arrayContaining(fundsSections.map(section => section.key)));
    expect(legacy).toEqual(['fundsView', 'fundsReconcile']);
    expect(upgradeFundsPermissions(['fundsView'])).not.toContain('fundsHistoryView');
    expect(permissionGroupSelection({ id: 'cashier', name: '会计', permissions: legacy }, [], [])).toContain('financial');
  });
  it('renders only the authorized tab and defaults to the ledger view', () => {
    for (const section of fundsSections) {
      const html = renderToStaticMarkup(<FundsAccounts session={user} users={[]} permissions={['fundsView', fundsSectionMarker, section.key]} />);
      for (const other of fundsSections) expect(html.includes(`id="funds-tab-${other.view}"`)).toBe(other === section);
      expect(html).toContain('aria-selected="true"');
    }
    const html = renderToStaticMarkup(<FundsAccounts session={user} users={[]} permissions={['fundsView', fundsSectionMarker]} />);
    expect(html).not.toContain('role="tabpanel"');
    expect(html).not.toContain('id="funds-tab-history"');
  });
  it('no longer renders a history tab for legacy fundsHistoryView grants', () => {
    const html = renderToStaticMarkup(<FundsAccounts session={user} users={[]} permissions={['fundsHistoryView']} />);
    expect(html).not.toContain('id="funds-tab-history"');
    for (const section of fundsSections) expect(html).not.toContain(`id="funds-tab-${section.view}"`);
    // 老角色若同时有 fundsView 与 fundsHistoryView，只按普通三板块渲染，资金核实页签不再出现。
    const withFunds = renderToStaticMarkup(<FundsAccounts session={user} users={[]} permissions={['fundsView', 'fundsHistoryView']} />);
    expect(withFunds).not.toContain('id="funds-tab-history"');
    for (const section of fundsSections) expect(withFunds).toContain(`id="funds-tab-${section.view}"`);
  });
  it('enforces report isolation server-side even without accounts', () => {
    for (const section of fundsSections) {
      const payload = { users: [user], permissionGroups: [{ id: 'cashier', permissions: ['fundsView', fundsSectionMarker, section.key] }] };
      for (const [key, read] of [
        ['fundsLedgerView', fundsLedgerView], ['fundsTransfersView', fundsTransfersView],
      ] as const) {
        if (section.key === key) expect(() => read(payload, user.id)).not.toThrow();
        else expect(() => read(payload, user.id)).toThrow('权限');
      }
      if (section.key !== 'fundsTransfersView') expect(() => correctFundsTransfer(payload, user.id, {})).toThrow('权限');
    }
  });
  it('administrators retain all tabs', () => {
    const html = renderToStaticMarkup(<FundsAccounts session={{ ...user, role: '管理员' }} users={[]} permissions={[]} />);
    for (const section of fundsSections) expect(html).toContain(`id="funds-tab-${section.view}"`);
    expect(html).not.toContain('id="funds-tab-history"');
  });
  it('shows account creation only for the account management section', () => {
    for (const section of fundsSections) {
      const html = renderToStaticMarkup(<FundsAccounts session={user} users={[]} permissions={['fundsView', fundsSectionMarker, section.key]} />);
      expect(html.includes('新增账户')).toBe(section.key === 'fundsAccountsView');
    }
  });
  it.each(['payrollPayment', 'dailyExpensePayment'])('keeps %s evidence previewable after verification is removed', (sourceType) => {
    const payload = {
      users: [user], permissionGroups: [{ id: 'cashier', permissions: ['fundsView'] }],
      payroll: { records: [{ id: 'salary', status: 'unpaid', net: 20, paymentRecords: [{ id: 'payroll-payment', amount: 20, date: '2026-11-26', method: '现金' }] }] },
      dailyExpenses: [{ id: 'expense', paymentRecords: [{ id: 'expense-payment', amount: 20, date: '2026-11-26', method: '现金' }] }],
      funds: { schemaVersion: 1, version: 1, accounts: [], entries: [], audit: [], operations: {} },
    };
    const item = previewFundsHistory(payload).pending.find(value => value.sourceType === sourceType);
    expect(item).toBeDefined();
    expect(item!.issues).toEqual([]);
  });
});
