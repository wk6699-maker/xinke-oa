import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { fundsSections, fundsSectionMarker } from '../../shared/funds-permissions.mjs';
import { FundsAccounts } from '../../src/components/FundsAccounts';
import type { PermissionKey, User } from '../../src/types/domain';
import { fundsAuditView } from '../../server/funds-report.mjs';

const user = { id: 'clerk', role: '会计', status: '正常', permissionGroupId: 'cashier' } as User;
const section = fundsSections.find(item => item.key === 'fundsAuditView')!;
const account = {
  id: 'acc', version: 1, name: '现金账户', kind: 'cash', ownership: 'private', custodian: '仓管', institution: '', last4: '',
  currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 10000, enabled: true, grants: [],
  createdBy: 'admin', createdAt: '2026-01-01T00:00:00.000Z', updatedBy: 'admin', updatedAt: '2026-01-01T00:00:00.000Z',
};

function payloadFor(permissions: PermissionKey[], entries: object[] = []) {
  return {
    users: [user],
    permissionGroups: [{ id: 'cashier', permissions }],
    funds: { schemaVersion: 1, version: 1, accounts: [account], entries, audit: [], operations: {} },
  };
}

describe('funds audit section', () => {
  it('renders the audit tab only with its own permission', () => {
    const withAudit = renderToStaticMarkup(<FundsAccounts session={user} users={[]} permissions={['fundsView', fundsSectionMarker, 'fundsAuditView']} />);
    expect(withAudit).toContain(`id="funds-tab-${section.view}"`);
    const withLedgerOnly = renderToStaticMarkup(<FundsAccounts session={user} users={[]} permissions={['fundsView', fundsSectionMarker, 'fundsLedgerView']} />);
    expect(withLedgerOnly).not.toContain(`id="funds-tab-${section.view}"`);
  });

  it('summarizes categories, balances and anomalies', () => {
    const report = fundsAuditView(payloadFor(['fundsView', fundsSectionMarker, 'fundsAuditView'], [
      { id: 'e1', eventId: 'ev1', accountId: 'acc', occurredOn: '2026-01-02', amountMinor: -5000, kind: 'expense', category: '成本付款' },
      { id: 'e2', eventId: 'ev2', accountId: 'acc', occurredOn: '2026-01-03', amountMinor: 2000, kind: 'income', category: '客户回款' },
      { id: 'e3', eventId: 'ev3', accountId: 'acc', occurredOn: '2026-01-04', amountMinor: 0, kind: 'income', category: '其他收入' },
    ]), user.id, { accountId: 'acc', from: '2026-01-01', to: '2026-01-31' });
    expect(report.categories).toEqual(expect.arrayContaining([
      { category: '客户回款', incomeMinor: 2000, expenseMinor: 0, count: 1 },
      { category: '成本付款', incomeMinor: 0, expenseMinor: 5000, count: 1 },
    ]));
    expect(report.openingMinor).toBe(10000);
    expect(report.closingMinor).toBe(7000);
    expect(report.counts.entries).toBe(3);
    expect(report.anomalies.map(item => item.type)).toContain('zeroAmount');
  });

  it('requires a funds permission group', () => {
    expect(() => fundsAuditView(payloadFor(['fundsAccountsView']), user.id)).toThrow('权限');
    expect(() => fundsAuditView(payloadFor(['fundsView', fundsSectionMarker, 'fundsLedgerView']), user.id)).not.toThrow('权限');
  });
});
