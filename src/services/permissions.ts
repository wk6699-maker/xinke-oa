/**
 * 权限体系：权限组默认勾选、父子权限联动勾选/取消，以及资金与库存旧权限的升级兼容。
 */
import { inventoryScopeMarker, inventoryPermissionHierarchy, scopedInventoryPermissions, upgradeInventoryPermissions } from '../../shared/inventory-permissions.mjs';
import type { PermissionKey } from "../types/domain";
import { inventoryPermissions } from '../types/inventory';
import { financeApprovalPermissions } from '../types/financeApproval';
import { payrollPermissions } from '../types/payroll';
import { supplierFinancialPermissions } from '../types/financialPermissions';
import { fundsPermissions } from '../types/funds';
import { fundsSections, fundsSectionMarker, upgradeFundsPermissions } from '../../shared/funds-permissions.mjs';

export const costPaymentPermissions: PermissionKey[] = ['costPaymentCreate', 'costPaymentEdit', 'costPaymentDelete'];
export const customerRefundPermissions: PermissionKey[] = ['customerRefundCreate', 'customerRefundEdit', 'customerRefundDelete'];
export const overviewPermissions: PermissionKey[] = ['financialCustomerReminders', 'clientProfitAnalysis', 'financialSupplierAccounting'];

export function permissionGroupSelection(group: { id: string; name: string; permissions: PermissionKey[] }, users: { role: string; permissionGroupId?: string }[], all: PermissionKey[]): PermissionKey[] {
  if (group.name === '管理员组' || users.some(user => user.role === '管理员' && user.permissionGroupId === group.id)) return [...all];
  const selected = upgradeFundsPermissions(group.permissions.filter(key => !financeApprovalPermissions.some(item => item.key === key))) as PermissionKey[];
  return selected.some(key => key !== 'fundsHistoryView' && [...fundsPermissions, ...fundsSections].some(item => item.key === key))
    ? [...new Set<PermissionKey>([...selected, 'financial', 'fundsView'])] : selected;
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

export function updatePermissionSelection(
  current: PermissionKey[],
  permission: PermissionKey,
  enabled: boolean,
  hierarchy: PermissionHierarchy,
): PermissionKey[] {
  current = current.filter(key => !financeApprovalPermissions.some(item => item.key === key));
  if (financeApprovalPermissions.some(item => item.key === permission)) return current;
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
  const fundsKeys: PermissionKey[] = [...fundsPermissions.map(item => item.key), ...fundsSections.map(item => item.key), fundsSectionMarker];
  if (fundsKeys.includes(permission)) {
    current = upgradeFundsPermissions(current) as PermissionKey[];
    if (permission === 'fundsHistoryView') return enabled
      ? [...new Set<PermissionKey>([...current, fundsSectionMarker, permission])]
      : current.filter(key => key !== permission);
    const next = permission === 'fundsView'
      ? setGroup('fundsView', fundsKeys.filter(key => key !== 'fundsView' && key !== 'fundsHistoryView'))
      : enabled ? [...new Set<PermissionKey>([...current, 'fundsView', fundsSectionMarker, permission])] : current.filter(key => key !== permission);
    return enabled ? [...new Set<PermissionKey>([...next, 'financial'])] : next;
  }
  if (permission === 'dashboard') {
    const next = setGroup('dashboard', overviewPermissions);
    return enabled ? [...new Set<PermissionKey>([...next, 'inventory', 'inventoryCost'])] : next;
  }
  if (overviewPermissions.includes(permission)) return enabled
    ? [...new Set<PermissionKey>([...current, 'dashboard', permission, ...(permission === 'financialSupplierAccounting' ? ['inventory', 'inventoryCost'] as PermissionKey[] : [])])]
    : current.filter(key => key !== permission);
  const financialChildren: PermissionKey[] = [...fundsKeys, ...supplierFinancialPermissions.map(item => item.key).filter(key => !overviewPermissions.includes(key)), 'costPaymentStatistics', ...costPaymentPermissions, 'customerRefunds', ...customerRefundPermissions];
  if (permission === 'financial') {
    const next = setGroup('financial', financialChildren);
    return enabled ? [...new Set<PermissionKey>([...next, 'inventory', 'inventoryCost'])] : next;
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
      return enabled ? [...new Set<PermissionKey>([...next, 'financial'])] : next;
    }
    const next = permission === supplierGroup.parent ? setGroup(supplierGroup.parent, supplierGroup.children) : setChild(supplierGroup.parent, supplierGroup.children);
    return enabled ? [...new Set<PermissionKey>([...next, 'financial', 'inventory', 'inventoryCost'])] : next;
  }
  if (permission === 'customerRefunds' || customerRefundPermissions.includes(permission)) {
    const next = permission === 'customerRefunds' ? setGroup('customerRefunds', customerRefundPermissions)
      : enabled ? [...new Set<PermissionKey>([...current, 'customerRefunds', permission])]
        : current.filter(key => key !== permission);
    return enabled ? [...new Set<PermissionKey>([...next, 'financial'])] : next;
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
    return enabled ? [...new Set<PermissionKey>([...next, 'financial'])] : next;
  }
  if (permissionName === "fee") return setGroup("fee", feeSubPermissions);
  if (permissionName === "payment") return setGroup("payment", paymentSubPermissions);
  if (permissionName === "cost") return setGroup("cost", costSubPermissions);
  if (permissionName === "info") return setGroup("info", infoSubPermissions);
  if (permission === 'borrowingView' || permission === 'borrowingEdit') {
    if (!enabled) return current.filter(key => key !== 'borrowingView' && key !== 'borrowingEdit');
    return [...new Set<PermissionKey>([...current, 'companyExpenses', 'borrowingView', permission])];
  }
  if (permission === "companyExpenses") {
    const all: PermissionKey[] = ['companyExpenses', ...companyExpensePermissions, ...dailyExpenseSubPermissions, ...companyInfoSubPermissions, ...payrollKeys, 'borrowingView', 'borrowingEdit'];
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
  return enabled ? [...new Set<PermissionKey>([...current, permission])] : current.filter((key) => key !== permission);
}
