/**
 * 资金账户权限组：在权限树中勾选资金账户查看及各资金板块权限，供角色与用户权限配置使用。
 */
import { fundsSections } from '../types/funds';
import type { PermissionKey } from '../types/domain';
import { PermissionTree } from './PermissionTree';
import { updatePermissionSelection, type PermissionHierarchy } from '../services/permissions';

const hierarchy: PermissionHierarchy = { clientSubPermissions: [], feeSubPermissions: [], paymentSubPermissions: [], costSubPermissions: [], infoSubPermissions: [], companyExpensePermissions: [], dailyExpenseSubPermissions: [], companyInfoSubPermissions: [] };

export function updateFundsAccountPermissionSelection(selected: PermissionKey[], key: string, enabled: boolean, _accountIds: string[] = []): PermissionKey[] {
  const clean = selected.filter(item => !item.startsWith('fundsAccount:'));
  return updatePermissionSelection(clean, key === 'fundsAuthorization' ? 'fundsView' : key as PermissionKey, enabled, hierarchy);
}

export function FundsPermissionGroup({ selected, onChange, administrator = false }: {
  selected: PermissionKey[]; onChange: (permissions: PermissionKey[]) => void; administrator?: boolean;
}) {
  return <div className="funds-role-permissions">
    <PermissionTree
      options={[{ key: 'fundsView', label: '资金账户管理' }, ...fundsSections]}
      hierarchy={[
        { parent: 'fundsView', children: fundsSections.filter(section => section.key !== 'fundsHistoryView').map(section => section.key) },
      ]}
      selected={administrator ? [...selected, 'fundsView', ...fundsSections.map(section => section.key)] : selected}
      onChange={(key, enabled) => onChange(updateFundsAccountPermissionSelection(selected, key, enabled))}
    />
  </div>;
}
