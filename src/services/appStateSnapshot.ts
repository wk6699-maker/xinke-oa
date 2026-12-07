/**
 * 状态快照：由集合值构建持久化/同步载荷，并按集合把服务端下发的数据归一化后写回应用状态。
 */
import type {
  Attachment,
  Client,
  ClientGroup,
  ClientSubgroup,
  PermissionGroup,
  StoredData,
  SupplierDetails,
} from "../types/domain";
import { APP_COLLECTIONS, snapshotCollections } from "./appStateRegistry";
import type {
  AppCollection,
  AppSnapshotExtra,
  CollectionSetters,
  CollectionValues,
} from "./appStateRegistry";
import { sortTextValues } from "./formatters";
import { withoutCompanyInfoPasswords, withoutUserPasswords } from "./userCredentials";

/** `buildDataSnapshot` 的额外非集合字段（与注册表快照保持一致）。 */
export type BuildDataSnapshotExtra = AppSnapshotExtra;

/**
 * 由 21 个集合值构建同步/持久化载荷。行为与原 `getDataSnapshot` 完全一致：
 * `deletedClientIds` 透传、`companyInfoEntries` 密码置空、`users` 去掉 password。
 */
export function buildDataSnapshot(
  collections: CollectionValues,
  extra: BuildDataSnapshotExtra = {},
): StoredData {
  return snapshotCollections(collections, extra);
}

/**
 * 服务端快照应用所需的注入依赖。迁移/归一/种子回退都留在原模块，
 * 由调用方注入，保证同一份业务规则只存在一处。
 */
export type ApplyServerSnapshotHelpers = {
  /** 当前（应用前）的客户分组，服务端未下发分组时用作迁移回退。 */
  currentClientGroups: () => ClientGroup[];
  /** 当前（应用前）的客户子分组，服务端未下发子分组时用作迁移回退。 */
  currentClientSubgroups: () => ClientSubgroup[];
  migrateClientLocation: (
    client: Client,
    groups: ClientGroup[],
    subgroups: ClientSubgroup[],
  ) => Client;
  normalizeAttachments: (value: unknown) => Attachment[];
  migratePermissionGroup: (group: PermissionGroup) => PermissionGroup;
  normalizeSupplierDetails: (value: unknown) => SupplierDetails;
  seedDailyExpenseTypes: string[];
  seedReimbursers: string[];
  seedSuppliers: string[];
  /** 写回已删除客户 id（原实现直接写 ref）。 */
  setDeletedClientIds: (ids: string[]) => void;
  /** 邮件日程下发时同步收件人输入框（非集合状态）。 */
  setEmailRecipientsInput: (value: string) => void;
};

type Applier = (
  data: Partial<StoredData>,
  setters: CollectionSetters,
  helpers: ApplyServerSnapshotHelpers,
) => void;

/**
 * 每个集合的回归处理。用 `satisfies Record<AppCollection, Applier>` 保证：
 * 新增集合时这里必须补齐，漏注册会编译失败（而不是刷新丢数据）。
 */
const APPLIERS = {
  clients: (data, setters, helpers) => {
    if (!data.clients) return;
    const groups = data.clientGroups ?? helpers.currentClientGroups();
    const subgroups = data.clientSubgroups ?? helpers.currentClientSubgroups();
    setters.clients(
      data.clients.map((client) =>
        helpers.migrateClientLocation(client, groups, subgroups),
      ),
    );
  },
  clientGroups: (data, setters) => {
    if (data.clientGroups) setters.clientGroups(data.clientGroups);
  },
  clientSubgroups: (data, setters) => {
    if (data.clientSubgroups) setters.clientSubgroups(data.clientSubgroups);
  },
  records: (data, setters, helpers) => {
    if (!data.records) return;
    setters.records(
      data.records.map((record) => ({
        ...record,
        attachments: helpers.normalizeAttachments(record.attachments),
      })),
    );
  },
  payments: (data, setters, helpers) => {
    if (!data.payments) return;
    setters.payments(
      data.payments.map((payment) => ({
        ...payment,
        attachments: helpers.normalizeAttachments(payment.attachments),
      })),
    );
  },
  costs: (data, setters, helpers) => {
    if (!data.costs) return;
    setters.costs(
      data.costs.map((cost) => ({
        ...cost,
        attachments: helpers.normalizeAttachments(cost.attachments),
      })),
    );
  },
  dailyExpenses: (data, setters, helpers) => {
    if (!data.dailyExpenses) return;
    setters.dailyExpenses(
      data.dailyExpenses.map((expense) => ({
        ...expense,
        attachments: helpers.normalizeAttachments(expense.attachments),
      })),
    );
  },
  companyInfoEntries: (data, setters) => {
    if (data.companyInfoEntries)
      setters.companyInfoEntries(
        withoutCompanyInfoPasswords(data.companyInfoEntries),
      );
  },
  customerInfos: (data, setters) => {
    if (data.customerInfos) setters.customerInfos(data.customerInfos);
  },
  permissionGroups: (data, setters, helpers) => {
    if (data.permissionGroups)
      setters.permissionGroups(data.permissionGroups.map(helpers.migratePermissionGroup));
  },
  feeTypes: (data, setters) => {
    if (data.feeTypes) setters.feeTypes(sortTextValues(data.feeTypes));
  },
  employees: (data, setters) => {
    if (data.employees) setters.employees(sortTextValues(data.employees));
  },
  costTypes: (data, setters) => {
    if (data.costTypes) setters.costTypes(data.costTypes);
  },
  dailyExpenseTypes: (data, setters, helpers) => {
    if (!data.dailyExpenseTypes) return;
    setters.dailyExpenseTypes(
      sortTextValues(
        data.dailyExpenseTypes.length
          ? data.dailyExpenseTypes
          : helpers.seedDailyExpenseTypes,
      ),
    );
  },
  reimbursers: (data, setters, helpers) => {
    if (!data.reimbursers) return;
    setters.reimbursers(
      sortTextValues(
        data.reimbursers.length ? data.reimbursers : helpers.seedReimbursers,
      ),
    );
  },
  suppliers: (data, setters, helpers) => {
    if (!data.suppliers) return;
    setters.suppliers(
      sortTextValues(data.suppliers.length ? data.suppliers : helpers.seedSuppliers),
    );
  },
  supplierDetails: (data, setters, helpers) => {
    if (data.supplierDetails)
      setters.supplierDetails(helpers.normalizeSupplierDetails(data.supplierDetails));
  },
  emailSchedule: (data, setters, helpers) => {
    if (!data.emailSchedule) return;
    setters.emailSchedule({
      ...data.emailSchedule,
      weekDay: data.emailSchedule.weekDay ?? 1,
      monthDay: data.emailSchedule.monthDay ?? 1,
    });
    helpers.setEmailRecipientsInput(data.emailSchedule.recipients.join(", "));
  },
  auditLogs: (data, setters) => {
    if (data.auditLogs) setters.auditLogs(data.auditLogs);
  },
  users: (data, setters) => {
    if (data.users) setters.users(withoutUserPasswords(data.users));
  },
  regionCatalog: (data, setters) => {
    if (data.regionCatalog) setters.regionCatalog(data.regionCatalog);
  },
} satisfies Record<AppCollection, Applier>;

/**
 * 把服务端快照回归到 21 个集合：字段存在才写、顺序与原 `applyServerData` 一致；
 * `deletedClientIds` 先写回。集合写入口只经 `setters`，不回读、不直接改值。
 */
export function applyServerSnapshot(
  data: Partial<StoredData>,
  setters: CollectionSetters,
  helpers: ApplyServerSnapshotHelpers,
): void {
  if (data.deletedClientIds) helpers.setDeletedClientIds(data.deletedClientIds);
  for (const key of APP_COLLECTIONS) {
    APPLIERS[key](data, setters, helpers);
  }
}
