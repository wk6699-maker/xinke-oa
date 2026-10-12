import type { PermissionKey } from "../types/domain";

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
  if (permission === "clients") return setGroup("clients", clientSubPermissions);
  if (permission === "fee") return setGroup("fee", feeSubPermissions);
  if (permission === "payment") return setGroup("payment", paymentSubPermissions);
  if (permission === "cost") return setGroup("cost", costSubPermissions);
  if (permission === "info") return setGroup("info", infoSubPermissions);
  if (permission === "companyExpenses") {
    const all = [...companyExpensePermissions, ...dailyExpenseSubPermissions, ...companyInfoSubPermissions];
    return enabled ? [...new Set<PermissionKey>([...current, ...all])] : current.filter((key) => !all.includes(key));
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
  if (companyInfoSubPermissions.includes(permission)) return setChild("companyInfo", companyInfoSubPermissions);
  return enabled ? [...new Set<PermissionKey>([...current, permission])] : current.filter((key) => key !== permission);
}
