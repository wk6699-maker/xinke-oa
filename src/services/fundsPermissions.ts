/**
 * 资金账户权限组选择：在权限树中勾选资金账户查看及各资金板块权限，供角色与用户权限配置使用。
 */
import type { PermissionKey } from '../types/domain';
import { updatePermissionSelection, type PermissionHierarchy } from './permissions';

const hierarchy: PermissionHierarchy = { clientSubPermissions: [], feeSubPermissions: [], paymentSubPermissions: [], costSubPermissions: [], infoSubPermissions: [], companyExpensePermissions: [], dailyExpenseSubPermissions: [], companyInfoSubPermissions: [] };

export function updateFundsAccountPermissionSelection(selected: PermissionKey[], key: string, enabled: boolean, _accountIds: string[] = []): PermissionKey[] {
  const clean = selected.filter(item => !item.startsWith('fundsAccount:'));
  return updatePermissionSelection(clean, key === 'fundsAuthorization' ? 'fundsView' : key as PermissionKey, enabled, hierarchy);
}
