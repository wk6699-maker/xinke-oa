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

describe('资金核实在权限树中的位置', () => {
  it('作为资金账户管理的子项出现，不再游离在顶层', () => {
    expect(fundsGroup()?.children).toContain('fundsHistoryView');
    const topLevel = allPermissions
      .filter(item => !hierarchy.some(entry => entry.children.includes(item.key)))
      .map(item => item.key);
    expect(topLevel).not.toContain('fundsHistoryView');
  });

  it('四个板块都是普通子项，父项勾选与全选判定都把它们算在内', () => {
    expect(fundsGroup()?.children).toEqual(fundsSections.map(section => section.key));
  });
});

describe('父项复选框与子项联动', () => {
  const group = { parent: 'fundsView', children: fundsSections.map(section => section.key) };

  it('四个子项全选中时父项才显示勾选', () => {
    const all = ['fundsView', ...fundsSections.map(section => section.key)];
    expect(parentCheckboxState(group, all).allChildrenSelected).toBe(true);
    expect(parentCheckboxState(group, all).indeterminate).toBe(false);
  });

  it('只勾资金核实时父项为半选，不会显示成未勾', () => {
    const onlyHistory = ['fundsView', 'fundsHistoryView'];
    expect(parentCheckboxState(group, onlyHistory).allChildrenSelected).toBe(false);
    expect(parentCheckboxState(group, onlyHistory).indeterminate).toBe(true);
  });
});
