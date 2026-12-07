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
  it('selects the statistics and finance ancestors for an individual action', () => {
    expect(updatePermissionSelection([], 'costPaymentEdit', true, hierarchy)).toEqual(expect.arrayContaining(['financial', 'costPaymentStatistics', 'costPaymentEdit']));
    expect(updatePermissionSelection([], 'costPaymentStatistics', true, hierarchy)).toEqual(expect.arrayContaining(costPaymentPermissions));
  });
  it('revokes statistics with its actions while retaining unrelated customer permissions', () => {
    expect(updatePermissionSelection(['clients', 'clientCreate', 'costPaymentStatistics', ...costPaymentPermissions], 'costPaymentStatistics', false, hierarchy)).toEqual(['clients', 'clientCreate']);
    expect(updatePermissionSelection(['clients', 'costPaymentStatistics', ...costPaymentPermissions], 'clients', false, hierarchy)).toEqual([]);
    expect(updatePermissionSelection(['financial', 'costPaymentStatistics', 'costPaymentEdit'], 'costPaymentEdit', false, hierarchy)).toEqual(['financial', 'costPaymentStatistics']);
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
