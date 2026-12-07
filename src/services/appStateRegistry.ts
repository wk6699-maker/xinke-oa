/**
 * App 集合状态注册表：21 个集合的单一键清单、与 StoredData 的编译期对齐断言、快照构建与 setter 类型。
 */
import type { StoredData } from "../types/domain";
import { withoutCompanyInfoPasswords, withoutUserPasswords } from "./userCredentials";

/**
 * App 集合状态的唯一键清单（P0 结构治理：App.tsx 第二刀）。
 *
 * - 这里列出的 21 个键必须与 `StoredData` 的 21 个集合键完全一致；
 *   两端的对齐由 `AppCollectionsCoverStoredData` 在编译期双向断言。
 * - 新增集合时必须同时更新这里、`StoredData`、以及初始值/持久化/服务端回归的接线，
 *   否则刷新会丢数据、服务端更新不会显示（详见票 #13 评论的漏注册风险）。
 */
export const APP_COLLECTIONS = [
  "clients",
  "clientGroups",
  "clientSubgroups",
  "records",
  "payments",
  "costs",
  "dailyExpenses",
  "companyInfoEntries",
  "customerInfos",
  "permissionGroups",
  "feeTypes",
  "employees",
  "costTypes",
  "dailyExpenseTypes",
  "reimbursers",
  "suppliers",
  "supplierDetails",
  "emailSchedule",
  "auditLogs",
  "users",
  "regionCatalog",
] as const satisfies readonly (keyof StoredData)[];

export type AppCollection = (typeof APP_COLLECTIONS)[number];

/** `StoredData` 中除 `deletedClientIds` 之外的集合键。 */
export type StoredCollectionKey = Exclude<keyof StoredData, "deletedClientIds">;

type Expect<T extends true> = T;
// prettier-ignore
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;

/** 编译期断言：`APP_COLLECTIONS` 与 `StoredData` 的集合键双向完全一致。 */
export type AppCollectionsCoverStoredData = Expect<
  Equal<AppCollection, StoredCollectionKey>
>;

/** 21 个集合的当前值（与 `StoredData` 的字段类型一致）。 */
export type CollectionValues = { [K in AppCollection]: StoredData[K] };

/**
 * 21 个集合的写入口。注册表只持有这些 setter 的引用，读值一律走 `values` / `get`。
 * React 的 `Dispatch<SetStateAction<T>>` 可直接赋给此类型（参数类型更宽，赋值安全）。
 */
export type CollectionSetters = {
  [K in AppCollection]: (value: StoredData[K]) => void;
};

/** 快照额外的非集合字段。 */
export type AppSnapshotExtra = {
  /** 已删除客户 id；服务端合并时据此保留删除状态，避免把客户"复活"。 */
  deletedClientIds?: string[];
};

/**
 * 由 21 个集合值构建同步/持久化载荷：字段顺序与 App 原有 `getDataSnapshot` 保持一致，
 * 并对 `companyInfoEntries` / `users` 做密码脱敏（凭据只走 preparePayload 的 pending 回填）。
 */
export function snapshotCollections(
  values: CollectionValues,
  extra: AppSnapshotExtra = {},
): StoredData {
  return {
    deletedClientIds: extra.deletedClientIds ?? [],
    clients: values.clients,
    clientGroups: values.clientGroups,
    clientSubgroups: values.clientSubgroups,
    records: values.records,
    payments: values.payments,
    costs: values.costs,
    companyInfoEntries: withoutCompanyInfoPasswords(values.companyInfoEntries),
    dailyExpenses: values.dailyExpenses,
    customerInfos: values.customerInfos,
    permissionGroups: values.permissionGroups,
    feeTypes: values.feeTypes,
    employees: values.employees,
    costTypes: values.costTypes,
    dailyExpenseTypes: values.dailyExpenseTypes,
    reimbursers: values.reimbursers,
    suppliers: values.suppliers,
    supplierDetails: values.supplierDetails,
    emailSchedule: values.emailSchedule,
    auditLogs: values.auditLogs,
    users: withoutUserPasswords(values.users),
    regionCatalog: values.regionCatalog,
  };
}

export type AppStateRegistry = {
  /** 集合当前值；只读引用，不得在此对象上写集合。 */
  readonly values: CollectionValues;
  /** 唯一写入口的集合；写操作必须经由此处，不得直接改 `values`。 */
  readonly setters: CollectionSetters;
  get: <K extends AppCollection>(key: K) => CollectionValues[K];
  set: <K extends AppCollection>(key: K, value: CollectionValues[K]) => void;
  snapshot: (extra?: AppSnapshotExtra) => StoredData;
};

/**
 * 创建集合注册表：读取走 `get` / `values` / `snapshot()`，写入只走 `set`（转发到对应 setter）。
 * 注册表不复制集合、不缓存快照，每次 `snapshot()` 都读取当时的 `values`。
 */
export function createAppStateRegistry(
  values: CollectionValues,
  setters: CollectionSetters,
  extra: AppSnapshotExtra = {},
): AppStateRegistry {
  return {
    values,
    setters,
    get<K extends AppCollection>(key: K): CollectionValues[K] {
      return values[key];
    },
    set<K extends AppCollection>(key: K, value: CollectionValues[K]): void {
      setters[key](value);
    },
    snapshot(override?: AppSnapshotExtra): StoredData {
      return snapshotCollections(values, override ?? extra);
    },
  };
}
