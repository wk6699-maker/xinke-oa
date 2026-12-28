/**
 * 权限体系：权限组默认勾选、父子权限联动勾选/取消，以及资金与库存旧权限的升级兼容。
 */
import { inventoryScopeMarker, inventoryPermissionHierarchy, scopedInventoryPermissions, upgradeInventoryPermissions } from '../../shared/inventory-permissions.mjs';
import type { PermissionKey } from "../types/domain";
import { inventoryPermissions } from '../types/inventory';
import { payrollPermissions } from '../types/payroll';
import { supplierFinancialPermissions } from '../types/financialPermissions';

/** 发票台账权限组：树上挂在「公司台账管理」下，因此父项联动也归到 companyExpenses。 */
const invoiceLedgerKeys: PermissionKey[] = ['invoiceLedgerView', 'invoiceLedgerCreate', 'invoiceLedgerEdit', 'invoiceLedgerVoid', 'invoiceLedgerDelete'];
import { fundsPermissions } from '../types/funds';
import { fundsSections, fundsSectionMarker, upgradeFundsPermissions } from '../../shared/funds-permissions.mjs';

export const costPaymentPermissions: PermissionKey[] = ['costPaymentCreate', 'costPaymentEdit', 'costPaymentDelete'];
export const customerRefundPermissions: PermissionKey[] = ['customerRefundCreate', 'customerRefundEdit', 'customerRefundDelete'];
export const overviewPermissions: PermissionKey[] = ['financialCustomerReminders', 'clientProfitAnalysis', 'financialSupplierAccounting'];

export function permissionGroupSelection(group: { id: string; name: string; permissions: PermissionKey[] }, users: { role: string; permissionGroupId?: string }[], all: PermissionKey[]): PermissionKey[] {
  if (group.name === '管理员组' || users.some(user => user.role === '管理员' && user.permissionGroupId === group.id)) return [...all];
  const selected = upgradeFundsPermissions(group.permissions) as PermissionKey[];
  // 勾了任一资金板块就补上「财务管理 → 资金账户管理」两级父项，与树上的层级保持一致。
  const keepsFundsView = selected.some(key => [...fundsPermissions, ...fundsSections].some(item => item.key === key));
  // 历史组里单独存着借款还款权限时，同样补上「财务管理」父项：树上 borrowingView 挂在 financial 下。
  const keepsBorrowing = selected.some(key => key === 'borrowingView' || key === 'borrowingEdit' || key === 'borrowingDelete');
  // 发票台账权限组已从财务管理挂到公司台账管理下：历史组里单独存着发票权限时补台账父项。
  const keepsInvoiceLedger = selected.some(key => invoiceLedgerKeys.includes(key as PermissionKey));
  const withExpenses = keepsInvoiceLedger ? [...new Set<PermissionKey>([...selected, 'companyExpenses'])] : selected;
  const withFinancial = keepsBorrowing ? [...new Set<PermissionKey>([...withExpenses, 'financial'])] : withExpenses;
  return keepsFundsView
    ? [...new Set<PermissionKey>([...withFinancial, 'financial', 'fundsView'])]
    : withFinancial;
}

export type PermissionHierarchy = {
  clientSubPermissions: PermissionKey[];
  feeSubPermissions: PermissionKey[];
  paymentSubPermissions: PermissionKey[];
  costSubPermissions: PermissionKey[];
  infoSubPermissions: PermissionKey[];
  companyExpensePermissions: PermissionKey[];
  dailyExpenseSubPermissions: PermissionKey[];
  companyInfoSubPermissions: PermissionKey[];
};

// 票 59：取消子项后只看「本分支」是否还有其它子项被选中：有则保留父键（树上半选），没有才移除父键；
// 不依赖 selected 里是否残留父键，也不影响兄弟分支（如 payment/fee 各自保留）。逐级向上处理。
const selectionParentGroups: { parent: PermissionKey; children: PermissionKey[] }[] = [
  { parent: 'dashboard', children: ['financialCustomerReminders', 'clientProfitAnalysis', 'financialSupplierAccounting'] },
  { parent: 'financial', children: ['fundsView', 'customerRefunds', 'supplierPurchaseView', 'supplierReturnView', 'costPaymentStatistics', 'borrowingView'] },
  { parent: 'fundsView', children: ['fundsLedgerView', 'fundsTransfersView', 'fundsAccountsView'] },
  { parent: 'customerRefunds', children: ['customerRefundCreate', 'customerRefundEdit', 'customerRefundDelete'] },
  { parent: 'supplierPurchaseView', children: ['supplierPaymentCreate', 'supplierPaymentDelete'] },
  { parent: 'supplierReturnView', children: ['supplierRefundCreate', 'supplierRefundDelete'] },
  { parent: 'costPaymentStatistics', children: ['costPaymentCreate', 'costPaymentEdit', 'costPaymentDelete'] },
  { parent: 'borrowingView', children: ['borrowingEdit', 'borrowingDelete'] },
  { parent: 'invoiceLedgerView', children: ['invoiceLedgerCreate', 'invoiceLedgerEdit', 'invoiceLedgerVoid', 'invoiceLedgerDelete'] },
  { parent: 'clientGroups', children: ['clientProvince', 'clientCity', 'clientDistrict', 'clientCreate', 'clientEdit', 'clientDelete'] },
];

function refreshAncestors(next: PermissionKey[], changed: PermissionKey): PermissionKey[] {
  let result = next;
  let current: PermissionKey | undefined = changed;
  for (let depth = 0; depth < selectionParentGroups.length && current; depth++) {
    const group = selectionParentGroups.find(item => item.children.includes(current as PermissionKey));
    if (!group) break;
    const siblingsSelected = group.children.some(child => child !== changed && result.includes(child));
    if (siblingsSelected) result = [...new Set<PermissionKey>([...result, group.parent])];
    else result = result.filter(key => key !== group.parent);
    current = group.parent;
  }
  return result;
}

export function updatePermissionSelection(
  current: PermissionKey[],
  permission: PermissionKey,
  enabled: boolean,
  hierarchy: PermissionHierarchy,
): PermissionKey[] {
  const scopedKeys = scopedInventoryPermissions.map(item => item.key);
  const addsFinanceInventoryAccess = enabled && (permission === 'dashboard' || permission === 'financial' || supplierFinancialPermissions.some(item => item.key === permission));
  if (permission === 'inventory' || scopedKeys.includes(permission as typeof scopedKeys[number]) || addsFinanceInventoryAccess) {
    // Preserve old grants before adding finance dependencies, without broadening new roles.
    current = upgradeInventoryPermissions(current) as PermissionKey[];
  }
  const {
    clientSubPermissions, feeSubPermissions, paymentSubPermissions,
    costSubPermissions, infoSubPermissions, companyExpensePermissions,
    dailyExpenseSubPermissions, companyInfoSubPermissions,
  } = hierarchy;
  const setGroup = (parent: PermissionKey, children: PermissionKey[]) =>
    enabled
      ? [...new Set<PermissionKey>([...current, parent, ...children])]
      : current.filter((key) => key !== parent && !children.includes(key));
  const setChild = (parent: PermissionKey, children: PermissionKey[]) => {
    if (enabled) return [...new Set<PermissionKey>([...current, parent, permission])];
    const next = current.filter((key) => key !== permission);
    return children.some((key) => next.includes(key)) ? next : next.filter((key) => key !== parent);
  };
  const inventoryChildren = inventoryPermissions.filter(item => item.key !== 'inventory').map(item => item.key);
  const payrollKeys: PermissionKey[] = payrollPermissions.map(item => item.key);
  if (payrollKeys.includes(permission)) {
    if (permission === 'payrollAccess') return enabled
      ? [...new Set<PermissionKey>([...current, 'companyExpenses', ...payrollKeys])]
      : current.filter(key => !payrollKeys.includes(key));
    return enabled ? [...new Set<PermissionKey>([...current, 'companyExpenses', 'payrollAccess', permission])]
      : current.filter(key => key !== permission);
  }
  const clientDetailChildren: PermissionKey[] = [
    'fee', ...feeSubPermissions,
    'payment', ...paymentSubPermissions,
    'cost', ...costSubPermissions,
    'info', ...infoSubPermissions,
  ];
  if (permission === 'inventory') return enabled
    ? [...new Set<PermissionKey>([...current, 'inventory', inventoryScopeMarker, ...scopedKeys])]
    : current.filter(key => key !== 'inventory' && !inventoryChildren.includes(key as typeof inventoryChildren[number]));
  const inventoryGroup = inventoryPermissionHierarchy.find(group => group.parent === permission || group.children.includes(permission as typeof group.parent));
  if (inventoryGroup) {
    const next = permission === inventoryGroup.parent ? setGroup(inventoryGroup.parent, inventoryGroup.children)
      : enabled ? [...new Set<PermissionKey>([...current, inventoryGroup.parent, permission])]
        : current.filter(key => key !== permission);
    return enabled ? [...new Set<PermissionKey>([...next, 'inventory', inventoryScopeMarker])] : next;
  }
  const permissionName = permission as string;
  if (permission === "clients") return setGroup("clients", clientSubPermissions);
  if (permission === "clientDetailManagement") return setGroup("clientDetailManagement", clientDetailChildren);
  if (permission === 'fee') {
    const next = setGroup('fee', feeSubPermissions);
    return enabled ? [...new Set<PermissionKey>([...next, 'clientDetailManagement'])] : next;
  }
  if (permission === 'payment') {
    const next = setGroup('payment', paymentSubPermissions);
    return enabled ? [...new Set<PermissionKey>([...next, 'clientDetailManagement'])] : next;
  }
  if (permission === 'cost') {
    const next = setGroup('cost', costSubPermissions);
    return enabled ? [...new Set<PermissionKey>([...next, 'clientDetailManagement'])] : next;
  }
  if (permission === 'info') {
    const next = setGroup('info', infoSubPermissions);
    return enabled ? [...new Set<PermissionKey>([...next, 'clientDetailManagement'])] : next;
  }
  const detailPermission = permission as PermissionKey;
  const detailSubgroup = feeSubPermissions.includes(detailPermission) ? 'fee'
    : paymentSubPermissions.includes(detailPermission) ? 'payment'
      : costSubPermissions.includes(detailPermission) ? 'cost'
        : infoSubPermissions.includes(detailPermission) ? 'info' : null;
  if (detailSubgroup) {
    const subgroupChildren = detailSubgroup === 'fee' ? feeSubPermissions
      : detailSubgroup === 'payment' ? paymentSubPermissions
        : detailSubgroup === 'cost' ? costSubPermissions : infoSubPermissions;
    const next = setChild(detailSubgroup, subgroupChildren);
    return enabled ? [...new Set<PermissionKey>([...next, 'clientDetailManagement'])] : next;
  }
  const clientDirectoryChildren: PermissionKey[] = ["clientProvince", "clientCity", "clientDistrict", "clientCreate", "clientEdit", "clientDelete"];
  const fundsSectionKeys: PermissionKey[] = fundsSections.map(item => item.key);
  const fundsKeys: PermissionKey[] = [...fundsPermissions.map(item => item.key), ...fundsSectionKeys, fundsSectionMarker];
  if (fundsKeys.includes(permission)) {
    current = upgradeFundsPermissions(current) as PermissionKey[];
    // 三个板块（账户流水 / 资金划转 / 账户管理；资金核实已下线）都是「资金账户管理」的普通子项，与树上的复选框一一对应：
    // 勾父项连带三个子项，勾任一子项带上父项，取消最后一个子项时父项一并取消，
    // 避免出现「父项未勾、权限里却还留着 fundsView」这种前后不一致的状态。
    if (permission === 'fundsView') {
      const next = setGroup('fundsView', fundsKeys.filter(key => key !== 'fundsView'));
      return enabled ? [...new Set<PermissionKey>([...next, 'financial'])] : next;
    }
    if (fundsSectionKeys.includes(permission)) {
      if (enabled) return [...new Set<PermissionKey>([...current, 'financial', 'fundsView', fundsSectionMarker, permission])];
      const next = current.filter(key => key !== permission);
      // 取消最后一个板块时，父项与「已按板块配置」的标记一起清掉，
      // 否则权限里会留下一个既无父项、又无子项的悬空标记，勾选与已存权限再次对不上。
      const afterSections = fundsSectionKeys.some(key => next.includes(key))
        ? next
        : next.filter(key => key !== 'fundsView' && key !== fundsSectionMarker);
      return refreshAncestors(afterSections, permission);
    }
    const next = enabled
      ? [...new Set<PermissionKey>([...current, 'fundsView', fundsSectionMarker, permission])]
      : current.filter(key => key !== permission);
    return enabled ? [...new Set<PermissionKey>([...next, 'financial'])] : refreshAncestors(next, permission);
  }
  if (permission === 'dashboard') {
    const next = setGroup('dashboard', overviewPermissions);
    return enabled ? [...new Set<PermissionKey>([...next, 'inventory', 'inventoryCost'])] : next;
  }
  if (overviewPermissions.includes(permission)) return enabled
    ? [...new Set<PermissionKey>([...current, 'dashboard', permission, ...(permission === 'financialSupplierAccounting' ? ['inventory', 'inventoryCost'] as PermissionKey[] : [])])]
    : refreshAncestors(current.filter(key => key !== permission), permission);
  // 与 PermissionGroupModal 的财务树保持一致：borrowingView/borrowingEdit 挂在 financial 下，
  // 勾父项连带授予、取消父项连带清除，避免「树显示不全选、集合里也没有」。
  const financialChildren: PermissionKey[] = [...fundsKeys, ...supplierFinancialPermissions.map(item => item.key).filter(key => !overviewPermissions.includes(key) && !invoiceLedgerKeys.includes(key as PermissionKey)), 'costPaymentStatistics', ...costPaymentPermissions, 'customerRefunds', ...customerRefundPermissions, 'borrowingView', 'borrowingEdit', 'borrowingDelete'];
  if (permission === 'financial') {
    const next = setGroup('financial', financialChildren);
    return enabled ? [...new Set<PermissionKey>([...next, 'inventory', 'inventoryCost'])] : refreshAncestors(next, 'financial');
  }
  const supplierGroups: { parent: PermissionKey; children: PermissionKey[] }[] = [
    { parent: 'invoiceLedgerView', children: ['invoiceLedgerCreate', 'invoiceLedgerEdit', 'invoiceLedgerVoid', 'invoiceLedgerDelete'] },
    { parent: 'supplierPurchaseView', children: ['supplierPaymentCreate', 'supplierPaymentDelete'] },
    { parent: 'supplierReturnView', children: ['supplierRefundCreate', 'supplierRefundDelete'] },
  ];
  const supplierGroup = supplierGroups.find(group => group.parent === permission || group.children.includes(permission));
  if (supplierGroup) {
    if (supplierGroup.parent === 'invoiceLedgerView') {
      const next = permission === 'invoiceLedgerView'
        ? setGroup('invoiceLedgerView', supplierGroup.children)
        : enabled ? [...new Set<PermissionKey>([...current, 'invoiceLedgerView', permission])] : current.filter(key => key !== permission);
      return enabled ? [...new Set<PermissionKey>([...next, 'companyExpenses'])] : next;
    }
    const next = permission === supplierGroup.parent ? setGroup(supplierGroup.parent, supplierGroup.children) : setChild(supplierGroup.parent, supplierGroup.children);
    return enabled ? [...new Set<PermissionKey>([...next, 'financial', 'inventory', 'inventoryCost'])] : next;
  }
  if (permission === 'customerRefunds' || customerRefundPermissions.includes(permission)) {
    const next = permission === 'customerRefunds' ? setGroup('customerRefunds', customerRefundPermissions)
      : enabled ? [...new Set<PermissionKey>([...current, 'customerRefunds', permission])]
        : current.filter(key => key !== permission);
    // 票 59：取消子项后保留父键（树上半选）并继续向上同步财务管理。
    return enabled ? [...new Set<PermissionKey>([...next, 'financial'])] : refreshAncestors(next, permission);
  }
  if (permission === "clientGroups" || clientDirectoryChildren.includes(permission)) {
    const next = permission === 'clientGroups' ? setGroup('clientGroups', clientDirectoryChildren) : setChild('clientGroups', clientDirectoryChildren);
    return enabled ? [...new Set<PermissionKey>([...next, 'clients'])] : next;
  }
  if (permission === 'costPaymentStatistics' || costPaymentPermissions.includes(permission)) {
    const next = permission === 'costPaymentStatistics'
      ? setGroup('costPaymentStatistics', costPaymentPermissions)
      : enabled
        ? [...new Set<PermissionKey>([...current, 'costPaymentStatistics', permission])]
        : current.filter(key => key !== permission);
    // 票 59：取消子项后保留父键（树上半选）并继续向上同步财务管理。
    return enabled ? [...new Set<PermissionKey>([...next, 'financial'])] : refreshAncestors(next, permission);
  }
  if (permissionName === "fee") return setGroup("fee", feeSubPermissions);
  if (permissionName === "payment") return setGroup("payment", paymentSubPermissions);
  if (permissionName === "cost") return setGroup("cost", costSubPermissions);
  if (permissionName === "info") return setGroup("info", infoSubPermissions);
  if (permission === 'borrowingView' || permission === 'borrowingEdit' || permission === 'borrowingDelete') {
    // 票 59：取消父项才连带清空三键；取消某个子项只移除它自己，由 refreshAncestors 回写半选父键，
    // 不会误清兄弟权限。
    if (!enabled) {
      if (permission === 'borrowingView') return current.filter(key => key !== 'borrowingView' && key !== 'borrowingEdit' && key !== 'borrowingDelete');
      return refreshAncestors(current.filter(key => key !== permission), permission);
    }
    // 勾父项连带授予子项；勾子项带上直属父项 borrowingView 与祖先 financial。
    return [...new Set<PermissionKey>([...current, 'financial', 'borrowingView', 'borrowingEdit', 'borrowingDelete', permission])];
  }
  if (permission === "companyExpenses") {
    const all: PermissionKey[] = ['companyExpenses', ...companyExpensePermissions, ...dailyExpenseSubPermissions, ...companyInfoSubPermissions, ...payrollKeys, ...invoiceLedgerKeys];
    return enabled ? [...new Set<PermissionKey>([...current, ...all])] : current.filter((key) => !all.includes(key) && !payrollKeys.includes(key));
  }
  if (permission === "dailyExpenses") {
    return enabled
      ? [...new Set<PermissionKey>([...current, "companyExpenses", "dailyExpenses", ...dailyExpenseSubPermissions])]
      : current.filter((key) => key !== "dailyExpenses" && !dailyExpenseSubPermissions.includes(key));
  }
  if (permission === "companyInfo") {
    return enabled
      ? [...new Set<PermissionKey>([...current, "companyExpenses", "companyInfo", ...companyInfoSubPermissions])]
      : current.filter((key) => key !== "companyInfo" && !companyInfoSubPermissions.includes(key));
  }
  if (clientSubPermissions.includes(permission)) return setChild("clients", clientSubPermissions);
  if (feeSubPermissions.includes(permission)) return setChild("fee", feeSubPermissions);
  if (paymentSubPermissions.includes(permission)) return setChild("payment", paymentSubPermissions);
  if (costSubPermissions.includes(permission)) return setChild("cost", costSubPermissions);
  if (infoSubPermissions.includes(permission)) return setChild("info", infoSubPermissions);
  if (dailyExpenseSubPermissions.includes(permission)) {
    const next = setChild("dailyExpenses", dailyExpenseSubPermissions);
    return next.includes("dailyExpenses") ? [...new Set<PermissionKey>([...next, "companyExpenses"])] : next;
  }
  if (companyInfoSubPermissions.includes(permission)) {
    const next = setChild('companyInfo', companyInfoSubPermissions);
    return enabled ? [...new Set<PermissionKey>([...next, 'companyExpenses'])] : next;
  }
  const next = enabled ? [...new Set<PermissionKey>([...current, permission])] : current.filter((key) => key !== permission);
  // 票 59：取消子项时，按该子项所属父组的兄弟项回写父键（有兄弟则保留父键供 tree 显示半选，无兄弟才移父键）。
  return enabled ? next : refreshAncestors(next, permission);
}
