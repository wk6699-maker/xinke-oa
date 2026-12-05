/**
 * 权限判定：按当前用户、权限组与报销人管理范围算出可查看、可编辑能力，覆盖资金与进销存的细分权限。
 */
import { hasInventoryPermission } from '../../shared/inventory-permissions.mjs';
import { hasFundsPermission } from '../../shared/funds-permissions.mjs';
import { useMemo } from "react";
import type { PermissionGroup, PermissionKey, User } from "../types/domain";
import { inventoryPermissions } from '../types/inventory';

function accessWith(session: User | null, sessionPermissionGroup: PermissionGroup | undefined, permission: PermissionKey): boolean {
  return Boolean(session && session.status !== "停用" && (session.role === "管理员" || (sessionPermissionGroup && (permission.startsWith('funds') ? hasFundsPermission(sessionPermissionGroup.permissions, permission) : hasInventoryPermission(sessionPermissionGroup.permissions, permission))) || (permission === 'inventory' && inventoryPermissions.some(item => sessionPermissionGroup?.permissions.includes(item.key)))));
}

function editableWith(session: User | null, sessionPermissionGroup: PermissionGroup | undefined, permission: PermissionKey): boolean {
  return session?.role !== "查看者" && accessWith(session, sessionPermissionGroup, permission);
}

function sectionAccessWith(session: User | null, sessionPermissionGroup: PermissionGroup | undefined, parent: PermissionKey, children: PermissionKey[]): boolean {
  return accessWith(session, sessionPermissionGroup, parent) || children.some((permission) => accessWith(session, sessionPermissionGroup, permission));
}

export function usePermissionModule(session: User | null, permissionGroups: PermissionGroup[], reimburserManagerScope: "daily" | "cost") {
  const sessionPermissionGroup = session?.permissionGroupId
    ? permissionGroups.find((group) => String(group.id) === String(session.permissionGroupId))
      ?? permissionGroups.find((group) => group.name === session.role)
    : permissionGroups.find((group) => group.name === session?.role);
  return useMemo(() => {
    const canAccess = (permission: PermissionKey) => accessWith(session, sessionPermissionGroup, permission);
    const editable = (permission: PermissionKey) => editableWith(session, sessionPermissionGroup, permission);
    const inventoryAccess = canAccess;
    const costSectionAccess = sectionAccessWith(session, sessionPermissionGroup, "cost", ["costTypes", "costReimbursers", "costSuppliers", "costCreate", "costEdit", "costDelete"]);
    const infoSectionAccess = sectionAccessWith(session, sessionPermissionGroup, "info", ["infoCreate", "infoEdit", "infoDelete"]);
    const financialSectionAccess = canAccess('fundsHistoryView') || canAccess('fundsView') || canAccess('invoiceLedgerView') || canAccess('financial') || canAccess('customerRefunds') || canAccess('costPaymentStatistics') || canAccess('supplierPurchaseView') || canAccess('supplierReturnView');
    return {
      sessionPermissionGroup,
      canAccess,
      canViewInventory: inventoryAccess('inventory'),
      canViewFinancial: financialSectionAccess,
      canViewCostPaymentStatistics: canAccess('costPaymentStatistics'),
      canCreateCostPayment: editable('costPaymentCreate'),
      canEditCostPayment: editable('costPaymentEdit'),
      canDeleteCostPayment: editable('costPaymentDelete'),
      canManageClientGroups: editable("clientGroups"),
      canManageClientProvince: editable("clientProvince"),
      canManageClientCity: editable("clientCity"),
      canManageClientDistrict: editable("clientDistrict"),
      canCreateClient: editable("clientCreate"), canEditClient: editable("clientEdit"), canDeleteClient: editable("clientDelete"),
      canViewDashboard: canAccess("dashboard"), canViewClients: canAccess("clients"), canViewClientProfitAnalysis: canAccess("clientProfitAnalysis"), canViewRecentClients: canAccess("recentClients"),
      canViewCompanyExpenses: canAccess("companyExpenses"), canViewDailyExpenses: canAccess("dailyExpenses"), canViewCompanyInfo: canAccess("companyInfo"),
      canCreateCompanyInfo: editable("companyInfoCreate"), canEditCompanyInfo: editable("companyInfoEdit"), canDeleteCompanyInfo: editable("companyInfoDelete"), canViewCompanyInfoPassword: editable("companyInfoViewPassword"),
      canManageDailyExpenseTypes: editable("dailyExpenseTypes"), canManageDailyExpenseReimbursers: editable("dailyExpenseReimbursers"), canCreateDailyExpense: editable("dailyExpenseCreate"), canEditDailyExpense: editable("dailyExpenseEdit"), canDeleteDailyExpense: editable("dailyExpenseDelete"),
      canViewUsers: canAccess("users"), canViewFee: canAccess("fee"), canViewPayment: canAccess("payment"), canViewInfo: infoSectionAccess,
      canManageFeeTypes: editable("feeTypes"), canManageEmployees: editable("employees"), canManageCostTypes: editable("costTypes"), canManageCostReimbursers: editable("costReimbursers"), canManageCostSuppliers: editable("costSuppliers"),
      canManageActiveReimbursers: reimburserManagerScope === "cost" ? editable("costReimbursers") : editable("dailyExpenseReimbursers"),
      canCreateFee: editable("feeCreate"), canEditFee: editable("feeEdit"), canEditFeePayment: editable("feePayment"), canDeleteFee: editable("feeDelete"), canCreatePayment: editable("paymentCreate"), canEditPaymentRecord: editable("paymentEdit"), canDeletePayment: editable("paymentDelete"),
      canViewCost: costSectionAccess, canCreateCost: editable("costCreate"), canEditCost: editable("costEdit"), canDeleteCost: editable("costDelete"), canCreateInfo: editable("infoCreate"), canEditInfoRecord: editable("infoEdit"), canDeleteInfo: editable("infoDelete"),
    };
  }, [session, sessionPermissionGroup, reimburserManagerScope]);
}
