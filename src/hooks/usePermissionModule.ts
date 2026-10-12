import { useMemo } from "react";
import type { PermissionGroup, PermissionKey, Role, User } from "../types/domain";

export function usePermissionModule(session: User | null, permissionGroups: PermissionGroup[], reimburserManagerScope: "daily" | "cost") {
  const sessionPermissionGroup = session?.permissionGroupId
    ? permissionGroups.find((group) => group.id === session.permissionGroupId)
    : undefined;
  const canAccess = (permission: PermissionKey) =>
    Boolean(session && session.status !== "停用" && (session.role === "管理员" || sessionPermissionGroup?.permissions.includes(permission)));
  const editable = (permission: PermissionKey) => session?.role !== "查看者" && canAccess(permission);
  const inventoryAccess = canAccess;
  return useMemo(() => ({
    sessionPermissionGroup,
    canAccess,
    canViewInventory: inventoryAccess('inventory'),
    canManageClientGroups: editable("clientGroups"),
    canManageClientProvince: editable("clientProvince"),
    canManageClientCity: editable("clientCity"),
    canManageClientDistrict: editable("clientDistrict"),
    canCreateClient: editable("clientCreate"), canEditClient: editable("clientEdit"), canDeleteClient: editable("clientDelete"),
    canViewDashboard: canAccess("dashboard"), canViewClients: canAccess("clients"), canViewClientProfitAnalysis: canAccess("clientProfitAnalysis") && inventoryAccess('inventoryCost'), canViewRecentClients: canAccess("recentClients"),
    canViewCompanyExpenses: canAccess("companyExpenses"), canViewDailyExpenses: canAccess("dailyExpenses"), canViewCompanyInfo: canAccess("companyInfo"),
    canCreateCompanyInfo: editable("companyInfoCreate"), canEditCompanyInfo: editable("companyInfoEdit"), canDeleteCompanyInfo: editable("companyInfoDelete"), canViewCompanyInfoPassword: editable("companyInfoViewPassword"),
    canManageDailyExpenseTypes: editable("dailyExpenseTypes"), canManageDailyExpenseReimbursers: editable("dailyExpenseReimbursers"), canCreateDailyExpense: editable("dailyExpenseCreate"), canEditDailyExpense: editable("dailyExpenseEdit"), canDeleteDailyExpense: editable("dailyExpenseDelete"),
    canViewUsers: canAccess("users"), canViewFee: canAccess("fee"), canViewPayment: canAccess("payment"), canViewInfo: canAccess("info"),
    canManageFeeTypes: editable("feeTypes"), canManageEmployees: editable("employees"), canManageCostTypes: editable("costTypes"), canManageCostReimbursers: editable("costReimbursers"), canManageCostSuppliers: editable("costSuppliers"),
    canManageActiveReimbursers: reimburserManagerScope === "cost" ? editable("costReimbursers") : editable("dailyExpenseReimbursers"),
    canCreateFee: editable("feeCreate"), canEditFee: editable("feeEdit"), canEditFeePayment: editable("feePayment"), canDeleteFee: editable("feeDelete"), canCreatePayment: editable("paymentCreate"), canEditPaymentRecord: editable("paymentEdit"), canDeletePayment: editable("paymentDelete"),
    canViewCost: canAccess("cost") && inventoryAccess('inventoryCost'), canCreateCost: editable("costCreate"), canEditCost: editable("costEdit"), canDeleteCost: editable("costDelete"), canCreateInfo: editable("infoCreate"), canEditInfoRecord: editable("infoEdit"), canDeleteInfo: editable("infoDelete"),
  }), [session, sessionPermissionGroup, permissionGroups, reimburserManagerScope]);
}
