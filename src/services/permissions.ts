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
// 树上的纯分组容器键（不落权限集合），与 PermissionGroupModal / PermissionTree 的容器键一致。
type SelectionNode = PermissionKey | 'refundManagement' | 'expensePaymentTab' | 'companyExpenseSubgroups';
const containerKeys: SelectionNode[] = ['refundManagement', 'expensePaymentTab', 'companyExpenseSubgroups'];
const selectionParentGroups: { parent: SelectionNode; children: SelectionNode[] }[] = [
  { parent: 'financial', children: ['fundsView', 'refundManagement', 'supplierPurchaseView', 'borrowingView', 'expensePaymentTab'] },
  { parent: 'refundManagement', children: ['customerRefunds', 'supplierReturnView'] },
  { parent: 'dashboard', children: ['financialCustomerReminders', 'clientProfitAnalysis', 'financialSupplierAccounting', 'costPaymentStatistics'] },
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
  let current: SelectionNode | undefined = changed;
  for (let depth = 0; depth < selectionParentGroups.length && current; depth++) {
    const group = selectionParentGroups.find(item => item.children.includes(current as SelectionNode));
    if (!group) break;
    const siblingsSelected = group.children.some(child => child !== changed && result.includes(child as PermissionKey));
    if (siblingsSelected) {
      // 纯分组容器（如 refundManagement）不落权限集合：只要下面还有选中的分支，就保留真实父项并继续向上。
      if (!containerKeys.includes(group.parent)) result = [...new Set<PermissionKey>([...result, group.parent as PermissionKey])];
      current = group.parent;
    } else if (containerKeys.includes(group.parent)) {
      // 容器分支已空：容器键不在集合里，不能当成「无兄弟」去清财务父项，继续向上查同级。
      current = group.parent;
    } else {
      result = result.filter(key => key !== (group.parent as PermissionKey));
      current = group.parent;
    }
  }
  // 票 61：纯分组容器（退款管理 / 公司费用付款管理）不落权限集合，逐级向上时可能漏掉真实父项；
  // 只要集合里还留着容器下任一分支（如 customerRefunds、supplierReturnView、dailyExpensePay、payrollPay），
  // 就把真实父项 financial 补回来，避免「树上有权限、集合里没有财务父项」。
  const containerBranches: SelectionNode[] = ['customerRefunds', 'supplierReturnView', 'dailyExpensePay', 'payrollPay'];
  if (containerBranches.some(key => result.includes(key as PermissionKey))) {
    // 保持原有顺序：financial 放在最前，避免影响既有顺序断言。
    result = ['financial' as PermissionKey, ...result.filter(key => key !== 'financial')];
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
    // 票 61：「工资管理」留在公司台账管理下，但「登记工资发放」（payrollPay）这一键挂在
    // 财务管理的「公司费用付款管理」页签（工资登记付款）里：勾它时把财务父项带上，
    // 取消工资管理时只清台账侧的工资键、不抹掉财务侧的 payrollPay（两块互不连带清除）。
    if (permission === 'payrollAccess') return enabled
      ? [...new Set<PermissionKey>([...current, 'companyExpenses', ...payrollKeys])]
      : current.filter(key => !payrollKeys.includes(key) || key === 'payrollPay');
    if (permission === 'payrollPay') return enabled
      ? [...new Set<PermissionKey>([...current, 'companyExpenses', 'payrollAccess', 'financial', permission])]
      : current.filter(key => key !== permission);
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
  // 与 PermissionGroupModal 的财务树保持一致：财务管理的直属五组是 退款管理（客户退款 + 上下游退款）/
  // 资金账户管理 / 借款还款管理 / 上下游付款管理 / 公司费用付款管理（日常费用登记付款 + 工资登记付款）。
  // 勾父项连带授予五组下的全部权限，取消父项连带清除，避免「树显示不全选、集合里也没有」。
  const paymentTabKeys: PermissionKey[] = ['dailyExpensePay', 'payrollPay'];
  const financialChildren: PermissionKey[] = [
    ...fundsKeys,
    ...supplierFinancialPermissions.map(item => item.key).filter(key => !overviewPermissions.includes(key) && !invoiceLedgerKeys.includes(key as PermissionKey)),
    ...costPaymentPermissions,
    ...customerRefundPermissions,
    'customerRefunds',
    'borrowingView',
    'borrowingEdit',
    'borrowingDelete',
    ...paymentTabKeys,
  ];
  if (permission === 'financial') {
    const next = setGroup('financial', financialChildren);
    return enabled ? [...new Set<PermissionKey>([...next, 'inventory', 'inventoryCost'])] : refreshAncestors(next, 'financial');
  }
  // 树上「退款管理」是纯分组容器（键 refundManagement 不是权限项，不落权限集合）：
  // 它下面挂客户退款（customerRefunds）与上下游退款（supplierReturnView）两块，两块各自是一个完整子组。
  // 「退款管理」本身没有复选框，勾选时只是子项联动。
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
    // 上下游付款/退款管理挂在财务管理下；有上下游权限的账号同时带进销存可见（既有行为，别改）。
    return enabled ? [...new Set<PermissionKey>([...next, 'financial', 'inventory', 'inventoryCost'])] : next;
  }
  if (permission === 'customerRefunds' || customerRefundPermissions.includes(permission)) {
    // 客户退款父项（customerRefunds）勾选时连带三个客户退款操作（既有行为）。它挂在「退款管理」容器下，
    // 「退款管理」页签还含上下游退款，但那是另一块：各勾各的，互不连带。
    const next = permission === 'customerRefunds'
      ? setGroup('customerRefunds', customerRefundPermissions)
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
    // 客户零星付款管理页面已下线，权限挂回总览组（树里不再放财务管理五项）。服务端仍按这些键放行/拦截。
    const next = permission === 'costPaymentStatistics'
      ? setGroup('costPaymentStatistics', costPaymentPermissions)
      : enabled
        ? [...new Set<PermissionKey>([...current, 'costPaymentStatistics', permission])]
        : current.filter(key => key !== permission);
    // 票 61：成本付款权限挂回总览组，勾选不再带出财务父项。
    // 票 59：取消子项后保留父键（树上半选），继续向上同步总览父项。
    return enabled ? [...new Set<PermissionKey>([...next])] : refreshAncestors(next, permission);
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
