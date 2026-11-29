import { describe, expect, it } from 'vitest';
import { updatePermissionSelection, type PermissionHierarchy } from '../../src/services/permissions';
import { fundsPermissions } from '../../src/types/funds';

const hierarchy: PermissionHierarchy = { clientSubPermissions: [], feeSubPermissions: [], paymentSubPermissions: [], costSubPermissions: [], infoSubPermissions: [], companyExpensePermissions: [], dailyExpenseSubPermissions: [], companyInfoSubPermissions: [] };
describe('funds permission selection', () => {
  it('selecting the group selects all actions and the financial ancestor', () => {
    expect(updatePermissionSelection([], 'fundsView', true, hierarchy)).toEqual(expect.arrayContaining(['financial', ...fundsPermissions.map(item => item.key)]));
  });
  it('each action grants only its view parent, and removing view revokes all actions', () => {
    for (const permission of fundsPermissions.filter(item => item.key !== 'fundsView')) {
      const selected = updatePermissionSelection([], permission.key, true, hierarchy);
      expect(selected).toEqual(expect.arrayContaining([permission.key, 'fundsView', 'financial']));
      expect(updatePermissionSelection(selected, 'fundsView', false, hierarchy)).toEqual(['financial']);
      expect(updatePermissionSelection(selected, permission.key, false, hierarchy)).not.toContain(permission.key);
    }
  });
  it('removing financial access also clears the funds group', () => {
    expect(updatePermissionSelection(['clients', 'financial', ...fundsPermissions.map(item => item.key)], 'financial', false, hierarchy)).toEqual(['clients']);
  });
});
