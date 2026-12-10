import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { updatePermissionSelection, permissionGroupSelection, type PermissionHierarchy } from '../../src/services/permissions';
import { fundsSections, fundsSectionMarker, hasFundsPermission, upgradeFundsPermissions } from '../../shared/funds-permissions.mjs';
import { FundsAccounts } from '../../src/components/FundsAccounts';
import type { PermissionKey, User } from '../../src/types/domain';
import { fundsLedgerView, fundsTransfersView } from '../../server/funds-report.mjs';
import { fundsHistoryView, previewFundsHistory, reconcileFundsHistory } from '../../server/funds-history.mjs';
import { correctFundsTransfer } from '../../server/funds-ledger.mjs';

const hierarchy: PermissionHierarchy = { clientSubPermissions: [], feeSubPermissions: [], paymentSubPermissions: [], costSubPermissions: [], infoSubPermissions: [], companyExpensePermissions: [], dailyExpenseSubPermissions: [], companyInfoSubPermissions: [] };
const toggle = (selected: PermissionKey[], key: PermissionKey, enabled: boolean) => updatePermissionSelection(selected, key, enabled, hierarchy);
const user = { id: 'clerk', role: '会计', status: '正常', permissionGroupId: 'cashier' } as User;

describe('four funds sections', () => {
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
      expect(cleared).not.toContain('fundsView');
      expect(cleared).not.toContain(fundsSectionMarker);
      expect(cleared).toContain('financial');
    }
  });
  it('keeps remaining sections and does not revive legacy grants', () => {
    const selected = toggle([], 'fundsView', true);
    const cleared = toggle(selected, 'fundsHistoryView', false);
    expect(hasFundsPermission(cleared, 'fundsReconcile')).toBe(false);
    expect(hasFundsPermission(cleared, 'fundsTransfersView')).toBe(true);
    for (const key of ['fundsReconcile', 'fundsTransfer']) expect(hasFundsPermission(['fundsView', fundsSectionMarker, key], key)).toBe(false);
  });
  it('upgrades legacy groups without mutating stored permissions', () => {
    const legacy: PermissionKey[] = ['fundsView', 'fundsReconcile'];
    expect(upgradeFundsPermissions(legacy)).toEqual(expect.arrayContaining(fundsSections.map(section => section.key)));
    expect(legacy).toEqual(['fundsView', 'fundsReconcile']);
    expect(upgradeFundsPermissions(['fundsView'])).not.toContain('fundsHistoryView');
    expect(permissionGroupSelection({ id: 'cashier', name: '会计', permissions: legacy }, [], [])).toContain('financial');
    // 只存了资金核实的老角色，编辑时父项也要在位，否则树上会出现「子项勾着、父项不在」的悬空态。
    expect(permissionGroupSelection({ id: 'cashier', name: '会计', permissions: ['fundsHistoryView'] }, [], []))
      .toEqual(['fundsHistoryView', 'financial', 'fundsView']);
  });
  it('renders only the authorized tab and falls back from the history default', () => {
    for (const section of fundsSections) {
      const html = renderToStaticMarkup(<FundsAccounts session={user} users={[]} permissions={['fundsView', fundsSectionMarker, section.key]} />);
      for (const other of fundsSections) expect(html.includes(`id="funds-tab-${other.view}"`)).toBe(other === section);
      expect(html).toContain('aria-selected="true"');
    }
    const html = renderToStaticMarkup(<FundsAccounts session={user} users={[]} permissions={['fundsView', fundsSectionMarker]} />);
    expect(html).not.toContain('role="tabpanel"');
  });
  it('keeps history linked to the funds group while still rendering for legacy grants', () => {
    // 树上资金核实是普通子项：勾它带父项，取消父项也一并清掉它，两处始终一致。
    const selected = toggle([], 'fundsHistoryView', true);
    expect(selected).toEqual(expect.arrayContaining(['fundsView', 'fundsHistoryView']));
    expect(toggle(selected, 'fundsView', false)).not.toContain('fundsHistoryView');
    expect(toggle([], 'fundsView', true)).toContain('fundsHistoryView');
    // 历史数据里只有 fundsHistoryView 的角色仍按原样渲染，服务端兼容分支保留。
    const html = renderToStaticMarkup(<FundsAccounts session={user} users={[]} permissions={['fundsHistoryView']} />);
    expect(html).toContain('id="funds-tab-history"');
    for (const section of fundsSections.filter(item => item.key !== 'fundsHistoryView')) expect(html).not.toContain(`id="funds-tab-${section.view}"`);
  });
  it('enforces report isolation server-side even without accounts', () => {
    for (const section of fundsSections) {
      const payload = { users: [user], permissionGroups: [{ id: 'cashier', permissions: ['fundsView', fundsSectionMarker, section.key] }] };
      for (const [key, read] of [
        ['fundsHistoryView', fundsHistoryView], ['fundsLedgerView', fundsLedgerView], ['fundsTransfersView', fundsTransfersView],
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
  });
  it('shows account creation only for the account management section', () => {
    for (const section of fundsSections) {
      const html = renderToStaticMarkup(<FundsAccounts session={user} users={[]} permissions={['fundsView', fundsSectionMarker, section.key]} />);
      expect(html.includes('新增账户')).toBe(section.key === 'fundsAccountsView');
    }
  });
  it.each([
    ['customerReceipt', ['payment', 'paymentEdit']],
    ['customerRefund', ['customerRefunds', 'customerRefundEdit']],
    ['supplierPayment', ['supplierPurchaseView', 'supplierPaymentCreate']],
    ['supplierRefund', ['supplierReturnView', 'supplierRefundCreate']],
    ['costPayment', ['costPaymentStatistics', 'costPaymentEdit']],
    ['payrollPayment', ['payroll', 'payrollPay']],
    ['dailyExpensePayment', ['dailyExpenses', 'dailyExpenseEdit']],
  ])('reviews %s with independent history permission', (sourceType, businessPermissions) => {
    const sectionPermissions = ['fundsHistoryView'];
    const payload = {
      users: [user], permissionGroups: [{ id: 'cashier', permissions: [...sectionPermissions] }],
      payments: [{ id: 'receipt', amount: 20, paymentDate: '2026-11-26', method: '现金' }],
      costs: [{ id: 'cost', paymentRecords: [{ id: 'cost-payment', amount: 20, totalAmount: 20, paymentDate: '2026-11-26', method: '现金' }] }],
      inventory: {
        documents: [{ id: 'purchase', kind: 'purchase', status: 'confirmed', supplierPaidAmount: 20, supplierPayments: [{ id: 'p', amount: 20, date: '2026-11-26', method: '现金' }] }],
        refunds: [{ id: 'customer-refund', clientId: 'client', amount: 20, date: '2026-11-26', method: '现金' }, { id: 'supplier-refund', supplierId: 'supplier', amount: 20, date: '2026-11-26', method: '现金' }],
      },
      payroll: { records: [{ id: 'salary', status: 'unpaid', net: 20, paymentRecords: [{ id: 'payroll-payment', amount: 20, date: '2026-11-26', method: '现金' }] }] },
      dailyExpenses: [{ id: 'expense', paymentRecords: [{ id: 'expense-payment', amount: 20, date: '2026-11-26', method: '现金' }] }],
      funds: { schemaVersion: 1, version: 1, accounts: [], entries: [], audit: [], operations: {}, receiptReviews: { receipt: { status: 'pending', version: 1 } }, costPaymentReviews: { 'cost-payment': { status: 'pending', version: 1 } } },
    };
    const item = previewFundsHistory(payload).pending.find(value => value.sourceType === sourceType);
    expect(item).toBeDefined();
    const command = { type: 'funds.reconcile', key: item!.key, fingerprint: item!.fingerprint };
    for (const missing of businessPermissions) {
      payload.permissionGroups[0].permissions = [...sectionPermissions, ...businessPermissions.filter(key => key !== missing)];
      expect(fundsHistoryView(payload, user.id).pending.some(value => value.sourceType === sourceType)).toBe(true);
      expect(() => reconcileFundsHistory(payload, user.id, command)).not.toThrow('业务权限');
    }
    payload.permissionGroups[0].permissions = [...sectionPermissions, ...businessPermissions];
    expect(fundsHistoryView(payload, user.id).pending.some(value => value.sourceType === sourceType)).toBe(true);
    payload.permissionGroups[0].permissions = ['fundsView', fundsSectionMarker, ...businessPermissions];
    expect(() => fundsHistoryView(payload, user.id)).toThrow('权限');
    expect(() => reconcileFundsHistory(payload, user.id, command)).toThrow('权限');
  });
});
