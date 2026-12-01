/**
 * App 的集合状态容器：21 个集合的初值、setter、已删除客户 ref 与只读注册表都从这里产出，页面层只取用、不再各自维护 useState。
 */
import { type Dispatch, type MutableRefObject, type SetStateAction, useRef, useState } from "react";
import {
  createAppStateRegistry,
  type AppCollection,
  type AppStateRegistry,
  type CollectionSetters,
  type CollectionValues,
} from "../services/appStateRegistry";
import type { StoredData } from "../types/domain";

/**
 * `useAppState` 返回的 setter 形状：键名沿用 App 里既有的 `setClients` 写法，值类型取
 * React 的 `Dispatch<SetStateAction<T>>`。它比注册表要求的 `(value: T) => void` 更宽
 * （还接受 updater 函数），因此可安全赋给 `CollectionSetters`。
 */
export type CollectionStateSetters = {
  [K in AppCollection as `set${Capitalize<K & string>}`]: Dispatch<SetStateAction<StoredData[K]>>;
};

/**
 * `useAppState` 的返回形状：21 个集合的值保持原名平铺（`clients`、`regionCatalog` …），
 * 21 个 setter 以 `setClients` / `setRegionCatalog` 等名字平铺，外加 `deletedClientIds` ref
 * 与只读注册表。这样 App 里的 `clients` / `setClients` 引用全部零改名。
 */
export type AppStateHandle = CollectionValues &
  CollectionStateSetters & {
    deletedClientIds: MutableRefObject<string[]>;
    registry: AppStateRegistry;
  };

/**
 * App 的集合状态容器（一次性播种版）。
 *
 * - 初值由 `createInitialCollections` 惰性构造（等价于原先 21 个 `useState` 的初始化函数），
 *   只在首次渲染执行一次，不重复读 localStorage。
 * - 21 个集合只有这一份 `useState`；写入只经各自 setter，读取只经值或注册表。
 * - 注册表每渲染重建一次（仅包装当前值与 setter 的引用，不缓存数据），
 *   因此 `registry.snapshot()` 永远返回最新值。
 */
export function useAppState(
  createInitialCollections: () => CollectionValues,
): AppStateHandle {
  const [initialCollections] = useState(createInitialCollections);
  const [clients, setClients] = useState<StoredData["clients"]>(initialCollections.clients);
  const [clientGroups, setClientGroups] = useState<StoredData["clientGroups"]>(
    initialCollections.clientGroups,
  );
  const [clientSubgroups, setClientSubgroups] = useState<StoredData["clientSubgroups"]>(
    initialCollections.clientSubgroups,
  );
  const [records, setRecords] = useState<StoredData["records"]>(initialCollections.records);
  const [payments, setPayments] = useState<StoredData["payments"]>(initialCollections.payments);
  const [costs, setCosts] = useState<StoredData["costs"]>(initialCollections.costs);
  const [dailyExpenses, setDailyExpenses] = useState<StoredData["dailyExpenses"]>(
    initialCollections.dailyExpenses,
  );
  const [companyInfoEntries, setCompanyInfoEntries] = useState<StoredData["companyInfoEntries"]>(
    initialCollections.companyInfoEntries,
  );
  const [customerInfos, setCustomerInfos] = useState<StoredData["customerInfos"]>(
    initialCollections.customerInfos,
  );
  const [permissionGroups, setPermissionGroups] = useState<StoredData["permissionGroups"]>(
    initialCollections.permissionGroups,
  );
  const [feeTypes, setFeeTypes] = useState<StoredData["feeTypes"]>(initialCollections.feeTypes);
  const [employees, setEmployees] = useState<StoredData["employees"]>(initialCollections.employees);
  const [costTypes, setCostTypes] = useState<StoredData["costTypes"]>(initialCollections.costTypes);
  const [dailyExpenseTypes, setDailyExpenseTypes] = useState<StoredData["dailyExpenseTypes"]>(
    initialCollections.dailyExpenseTypes,
  );
  const [reimbursers, setReimbursers] = useState<StoredData["reimbursers"]>(
    initialCollections.reimbursers,
  );
  const [suppliers, setSuppliers] = useState<StoredData["suppliers"]>(initialCollections.suppliers);
  const [supplierDetails, setSupplierDetails] = useState<StoredData["supplierDetails"]>(
    initialCollections.supplierDetails,
  );
  const [emailSchedule, setEmailSchedule] = useState<StoredData["emailSchedule"]>(
    initialCollections.emailSchedule,
  );
  const [auditLogs, setAuditLogs] = useState<StoredData["auditLogs"]>(initialCollections.auditLogs);
  const [users, setUsers] = useState<StoredData["users"]>(initialCollections.users);
  const [regionCatalog, setRegionCatalog] = useState<StoredData["regionCatalog"]>(
    initialCollections.regionCatalog,
  );
  const deletedClientIds = useRef<string[]>([]);

  const values: CollectionValues = {
    clients,
    clientGroups,
    clientSubgroups,
    records,
    payments,
    costs,
    dailyExpenses,
    companyInfoEntries,
    customerInfos,
    permissionGroups,
    feeTypes,
    employees,
    costTypes,
    dailyExpenseTypes,
    reimbursers,
    suppliers,
    supplierDetails,
    emailSchedule,
    auditLogs,
    users,
    regionCatalog,
  };

  // 注册表的写入口以集合名为键（`set(key, value)` 需要按名字转发）。
  const registrySetters: CollectionSetters = {
    clients: setClients,
    clientGroups: setClientGroups,
    clientSubgroups: setClientSubgroups,
    records: setRecords,
    payments: setPayments,
    costs: setCosts,
    dailyExpenses: setDailyExpenses,
    companyInfoEntries: setCompanyInfoEntries,
    customerInfos: setCustomerInfos,
    permissionGroups: setPermissionGroups,
    feeTypes: setFeeTypes,
    employees: setEmployees,
    costTypes: setCostTypes,
    dailyExpenseTypes: setDailyExpenseTypes,
    reimbursers: setReimbursers,
    suppliers: setSuppliers,
    supplierDetails: setSupplierDetails,
    emailSchedule: setEmailSchedule,
    auditLogs: setAuditLogs,
    users: setUsers,
    regionCatalog: setRegionCatalog,
  };
  const registry = createAppStateRegistry(values, registrySetters);

  return {
    ...values,
    setClients,
    setClientGroups,
    setClientSubgroups,
    setRecords,
    setPayments,
    setCosts,
    setDailyExpenses,
    setCompanyInfoEntries,
    setCustomerInfos,
    setPermissionGroups,
    setFeeTypes,
    setEmployees,
    setCostTypes,
    setDailyExpenseTypes,
    setReimbursers,
    setSuppliers,
    setSupplierDetails,
    setEmailSchedule,
    setAuditLogs,
    setUsers,
    setRegionCatalog,
    deletedClientIds,
    registry,
  };
}
