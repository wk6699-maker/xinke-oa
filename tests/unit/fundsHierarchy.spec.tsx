import { describe, expect, it } from 'vitest';
import { parentCheckboxState } from '../../src/components/PermissionTree';
import { buildPermissionHierarchy } from '../../src/components/PermissionGroupModal';
import { allPermissions } from '../../src/services/appBootstrap';
import { fundsSections } from '../../shared/funds-permissions.mjs';

const hierarchy = buildPermissionHierarchy({
  feeSubPermissions: [], paymentSubPermissions: [], costSubPermissions: [], infoSubPermissions: [],
  companyExpenseSubPermissions: [], companyInfoSubPermissions: [], dailyExpenseSubPermissions: [],
});

function fundsGroup() {
  return hierarchy.find(entry => entry.parent === 'fundsView');
}

describe('资金板块在权限树中的位置', () => {
  it('作为资金账户管理的子项出现，不再有资金核实入口', () => {
    expect(fundsGroup()?.children).toEqual(['fundsLedgerView', 'fundsTransfersView', 'fundsAccountsView']);
    expect(fundsGroup()?.children).not.toContain('fundsHistoryView');
    expect(allPermissions.map(item => item.key)).not.toContain('fundsHistoryView');
  });

  it('三个板块都是普通子项，父项勾选与全选判定都把它们算在内', () => {
    expect(fundsGroup()?.children).toEqual(fundsSections.map(section => section.key));
  });
});

describe('父项复选框与子项联动', () => {
  const group = { parent: 'fundsView', children: fundsSections.map(section => section.key) };

  it('三个子项全选中时父项才显示勾选', () => {
    const all = ['fundsView', ...fundsSections.map(section => section.key)];
    expect(parentCheckboxState(group, all).allChildrenSelected).toBe(true);
    expect(parentCheckboxState(group, all).indeterminate).toBe(false);
  });

  it('只勾账户流水时父项为半选，不会显示成未勾', () => {
    const onlyLedger = ['fundsView', 'fundsLedgerView'];
    expect(parentCheckboxState(group, onlyLedger).allChildrenSelected).toBe(false);
    expect(parentCheckboxState(group, onlyLedger).indeterminate).toBe(true);
  });
});
