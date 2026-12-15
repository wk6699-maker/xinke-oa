import { describe, expect, it } from 'vitest';
import { updatePermissionSelection, type PermissionHierarchy } from '../../src/services/permissions';

const hierarchy: PermissionHierarchy = { clientSubPermissions: [], feeSubPermissions: [], paymentSubPermissions: [], costSubPermissions: [], infoSubPermissions: [], companyExpensePermissions: [], dailyExpenseSubPermissions: [], companyInfoSubPermissions: [] };
describe('invoice permission selection', () => {
  it('selecting the group selects all invoice actions but no unrelated inventory permissions', () => {
    expect(updatePermissionSelection([], 'invoiceLedgerView', true, hierarchy).sort()).toEqual(['companyExpenses', 'inventoryScopedPermissions', 'invoiceLedgerView', 'invoiceLedgerCreate', 'invoiceLedgerEdit', 'invoiceLedgerVoid', 'invoiceLedgerDelete'].sort());
  });
  it('mutation adds its view parent without granting other actions', () => {
    const deletion = updatePermissionSelection([], 'invoiceLedgerDelete', true, hierarchy);
    expect(deletion.sort()).toEqual(['companyExpenses', 'inventoryScopedPermissions', 'invoiceLedgerDelete', 'invoiceLedgerView']);
    expect(updatePermissionSelection(deletion, 'invoiceLedgerView', false, hierarchy).sort()).toEqual(['companyExpenses', 'inventoryScopedPermissions']);
    const selected = updatePermissionSelection([], 'invoiceLedgerCreate', true, hierarchy);
    expect(selected.sort()).toEqual(['companyExpenses', 'inventoryScopedPermissions', 'invoiceLedgerCreate', 'invoiceLedgerView']);
    expect(updatePermissionSelection(selected, 'invoiceLedgerView', false, hierarchy).sort()).toEqual(['companyExpenses', 'inventoryScopedPermissions']);
    expect(updatePermissionSelection([], 'invoiceLedgerVoid', true, hierarchy).sort()).toEqual(['companyExpenses', 'inventoryScopedPermissions', 'invoiceLedgerView', 'invoiceLedgerVoid']);
    expect(updatePermissionSelection([], 'invoiceLedgerEdit', true, hierarchy).sort()).toEqual(['companyExpenses', 'inventoryScopedPermissions', 'invoiceLedgerEdit', 'invoiceLedgerView']);
  });
});
