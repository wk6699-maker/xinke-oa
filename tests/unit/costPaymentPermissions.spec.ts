import { describe, expect, it } from 'vitest';
import { payCustomerCosts } from '../../server/cost-payments.mjs';
import { costPaymentPermissions, updatePermissionSelection, type PermissionHierarchy } from '../../src/services/permissions';

const hierarchy: PermissionHierarchy = {
  clientSubPermissions: ['clientCreate', 'costPaymentStatistics', ...costPaymentPermissions],
  feeSubPermissions: [], paymentSubPermissions: [], costSubPermissions: [], infoSubPermissions: [],
  companyExpensePermissions: [], dailyExpenseSubPermissions: [], companyInfoSubPermissions: [],
};
const command = { operationId: 'payment', costIds: ['cost'], amount: 20, paymentDate: '2026-10-27', attachments: [{ id: 'voucher', name: 'voucher.txt', url: '/uploads/voucher' }] };
const initial = () => ({ users: [{ id: 'user', name: 'Operator' }], costs: [{ id: 'cost', amount: 100, supplier: 'Supplier', paymentStatus: 'unpaid' }], auditLogs: [] });
const allowOnly = (permission: string) => (_payload: unknown, _user: string, requested: string[]) => {
  if (requested.some(key => key !== permission)) throw new Error('FORBIDDEN');
};

describe('cost payment permissions', () => {
  it('selects the statistics ancestor (no financial parent) for an individual action', () => {
    // 票 61：客户零星付款管理入口已下线，成本付款权限挂回总览组，不再把财务管理父项带出来。
    const selected = updatePermissionSelection([], 'costPaymentEdit', true, hierarchy);
    expect(selected).toEqual(expect.arrayContaining(['costPaymentStatistics', 'costPaymentEdit']));
    expect(selected).not.toContain('financial');
    expect(updatePermissionSelection([], 'costPaymentStatistics', true, hierarchy)).toEqual(expect.arrayContaining(costPaymentPermissions));
  });
  it('revokes statistics with its actions while retaining unrelated customer permissions', () => {
    expect(updatePermissionSelection(['clients', 'clientCreate', 'costPaymentStatistics', ...costPaymentPermissions], 'costPaymentStatistics', false, hierarchy)).toEqual(['clients', 'clientCreate']);
    expect(updatePermissionSelection(['clients', 'costPaymentStatistics', ...costPaymentPermissions], 'clients', false, hierarchy)).toEqual([]);
    // 票 59：取消某个动作时，只要该分支还有其它动作被勾选，父项与祖先保留（树上半选）；全空则父项一并移除。
    // 票 61：成本付款挂回总览组（dashboard），财务父项不再参与。
    expect(updatePermissionSelection(['dashboard', 'costPaymentStatistics', 'costPaymentCreate', 'costPaymentEdit'], 'costPaymentEdit', false, hierarchy)).toEqual(['dashboard', 'costPaymentStatistics', 'costPaymentCreate']);
    expect(updatePermissionSelection(['dashboard', 'costPaymentStatistics', 'costPaymentEdit'], 'costPaymentEdit', false, hierarchy)).toEqual([]);
  });
  it('enforces create, edit and delete independently including legacy costEdit', () => {
    const created = payCustomerCosts(initial(), 'user', command, allowOnly('costPaymentCreate'));
    const record = created.payload.costs[0].paymentRecords[0];
    const edit = { ...command, action: 'edit', paymentId: record.id, expectedUpdatedAt: record.createdAt, amount: 30 };
    const remove = { ...edit, action: 'delete' };
    for (const grant of ['costEdit', 'costPaymentStatistics', 'costPaymentDelete', 'costPaymentEdit']) {
      expect(() => payCustomerCosts(initial(), 'user', command, allowOnly(grant))).toThrow('FORBIDDEN');
    }
    expect(() => payCustomerCosts(created.payload, 'user', edit, allowOnly('costPaymentCreate'))).toThrow('FORBIDDEN');
    expect(() => payCustomerCosts(created.payload, 'user', remove, allowOnly('costPaymentEdit'))).toThrow('FORBIDDEN');
    const edited = payCustomerCosts(created.payload, 'user', edit, allowOnly('costPaymentEdit'));
    expect(edited.payload.costs[0].paymentRecords[0].amount).toBe(30);
    const updated = edited.payload.costs[0].paymentRecords[0];
    const deleted = payCustomerCosts(edited.payload, 'user', { ...remove, expectedUpdatedAt: updated.updatedAt }, allowOnly('costPaymentDelete'));
    expect(deleted.payload.costs[0].paymentRecords).toEqual([]);
    expect(deleted.payload.costs[0].paymentStatus).toBe('unpaid');
  });
});
