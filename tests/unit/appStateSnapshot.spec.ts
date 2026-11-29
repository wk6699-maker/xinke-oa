import { describe, expect, it, vi } from "vitest";
import { applyServerSnapshot, buildDataSnapshot, type ApplyServerSnapshotHelpers } from "../../src/services/appStateSnapshot";
import type { CollectionSetters, CollectionValues } from "../../src/services/appStateRegistry";
import { APP_COLLECTIONS } from "../../src/services/appStateRegistry";
import { normalizeAttachments } from "../../src/services/attachments";
import { sortTextValues } from "../../src/services/formatters";
import {
  withoutCompanyInfoPasswords,
  withoutUserPasswords,
} from "../../src/services/userCredentials";
import type {
  Attachment,
  Client,
  ClientGroup,
  ClientSubgroup,
  PermissionGroup,
  PermissionKey,
  StoredData,
  SupplierDetails,
} from "../../src/types/domain";

// ---- 被测实现所依赖的同一份业务规则（测试内只复制注入函数，不复制 service 逻辑） ----

const defaultProvince = "广东省";
const defaultCity = "广州市";

function migrateClientLocation(
  client: Client,
  groups: ClientGroup[],
  subgroups: ClientSubgroup[],
): Client {
  const customerTypeId = client.customerTypeId || client.groupId || groups[0]?.id || "";
  const subgroup = client.subgroupId
    ? subgroups.find((item) => item.id === client.subgroupId)
    : undefined;
  const legacyDistrict =
    subgroup && !["直系客户", "李博合作客户", "默认分类"].includes(subgroup.name)
      ? subgroup.name
      : undefined;
  return {
    ...client,
    customerTypeId,
    groupId: client.groupId || customerTypeId,
    province: client.province || (legacyDistrict ? defaultProvince : ""),
    city: client.city || (legacyDistrict ? defaultCity : ""),
    district:
      client.district === "未设置区县" ? "" : client.district || legacyDistrict || "",
  };
}

function normalizeSupplierDetails(value: unknown): SupplierDetails {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.entries(value as Record<string, unknown>).reduce<SupplierDetails>(
    (result, [name, detail]) => {
      if (detail && typeof detail === "object" && !Array.isArray(detail)) {
        const item = detail as Record<string, unknown>;
        result[name] = {
          contact: typeof item.contact === "string" ? item.contact : "",
          phone: typeof item.phone === "string" ? item.phone : "",
        };
      }
      return result;
    },
    {},
  );
}

function migratePermissionGroup(group: PermissionGroup): PermissionGroup {
  if (group.permissions.includes("dashboard")) return group;
  return { ...group, permissions: [...group.permissions, "dashboard" as PermissionKey] };
}

const seeds = {
  dailyExpenseTypes: ["差旅费", "办公费"],
  reimbursers: ["王五", "赵六"],
  suppliers: ["供应商乙", "供应商甲"],
};

function buildHelpers(
  current: Pick<CollectionValues, "clientGroups" | "clientSubgroups">,
): ApplyServerSnapshotHelpers {
  return {
    currentClientGroups: () => current.clientGroups,
    currentClientSubgroups: () => current.clientSubgroups,
    migrateClientLocation,
    normalizeAttachments,
    migratePermissionGroup,
    normalizeSupplierDetails,
    seedDailyExpenseTypes: seeds.dailyExpenseTypes,
    seedReimbursers: seeds.reimbursers,
    seedSuppliers: seeds.suppliers,
    setDeletedClientIds: vi.fn(),
    setEmailRecipientsInput: vi.fn(),
  };
}

// ---- 固定 fixture：覆盖迁移、附件归一、权限迁移、种子回退、密码脱敏与缺省字段 ----

function buildCollections(): CollectionValues {
  return {
    clients: [
      {
        id: "c1",
        name: "旧客户",
        company: "甲公司",
        phone: "",
        email: "",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
        createdAt: "2026-01-02T03:04:05.000Z",
        groupId: "",
        subgroupId: "s1",
      },
      {
        id: "c2",
        name: "珠江新城客户",
        company: "乙公司",
        phone: "",
        email: "",
        startDate: "2026-02-01",
        endDate: "2026-12-31",
        createdAt: "",
        groupId: "",
        subgroupId: "s2",
        province: "广东省",
        city: "广州市",
        district: "未设置区县",
      },
    ],
    clientGroups: [{ id: "g1", name: "直系客户" }],
    clientSubgroups: [
      { id: "s1", groupId: "g1", name: "默认分类" },
      { id: "s2", groupId: "g1", name: "珠江新城" },
    ],
    records: [
      {
        id: "r1",
        docId: "20260101001",
        clientId: "c1",
        start: "2026-01-01",
        end: "2026-12-31",
        recordDate: "2026-01-01",
        fee: 12000,
        paid: 0,
        paymentDate: "2026-01-01",
        method: "转账",
        feeType: "顾问费",
        note: "",
        attachments: "uploads/legacy-a.png" as unknown as Attachment[],
      },
    ],
    payments: [
      {
        id: "p1",
        docId: "20260101001",
        clientId: "c1",
        paymentDate: "2026-01-01",
        method: "转账",
        amount: 1000,
        note: "",
      },
    ],
    costs: [
      {
        id: "cost1",
        docId: "20260101001",
        clientId: "c1",
        amount: 500,
        note: "",
        createdAt: "2026-01-01",
      },
    ],
    dailyExpenses: [
      {
        id: "e1",
        docId: "20260101001",
        recordDate: "2026-01-01",
        expenseType: "差旅费",
        reimburser: "王五",
        amount: 120,
        note: "",
        attachments: [
          { id: "a1", name: "发票.pdf", mime: "application/pdf", size: 10, url: "uploads/a1" },
        ] as Attachment[],
      },
    ],
    companyInfoEntries: [
      { id: "info1", name: "门户", username: "admin", password: "secret-portal", url: "", note: "" },
    ],
    customerInfos: [{ id: "ci1", clientId: "c1", name: "资料", note: "" }],
    permissionGroups: [
      { id: "role1", name: "财务", permissions: ["payment"] },
    ],
    feeTypes: ["转介绍费", "顾问费"],
    employees: ["乙员工", "甲员工"],
    costTypes: ["采购成本"],
    dailyExpenseTypes: [],
    reimbursers: [],
    suppliers: [],
    supplierDetails: {
      供应商甲: { contact: "李四", phone: "13900000000" },
      坏数据: "not-an-object",
      缺字段: { contact: 1, phone: null },
    } as unknown as SupplierDetails,
    emailSchedule: {
      enabled: true,
      frequency: "weekly",
      sendTime: "09:00",
      recipients: ["a@example.com", "b@example.com"],
    },
    auditLogs: [
      { id: "log1", userId: "u1", username: "admin", action: "create", entity: "客户", summary: "新增", createdAt: "2026-01-01" },
    ],
    users: [
      { id: "u1", name: "管理员", username: "admin", email: "a@example.com", phone: "", password: "secret-user", role: "管理员", status: "正常" },
    ],
    regionCatalog: { 广东省: { 广州市: ["天河区"] } },
  };
}

function buildFullServerData(): Partial<StoredData> {
  const collections = buildCollections();
  return {
    ...buildDataSnapshot(collections),
    deletedClientIds: ["c-deleted"],
  };
}

function buildSetters(state: CollectionValues): CollectionSetters {
  return {
    clients: (value) => { state.clients = value; },
    clientGroups: (value) => { state.clientGroups = value; },
    clientSubgroups: (value) => { state.clientSubgroups = value; },
    records: (value) => { state.records = value; },
    payments: (value) => { state.payments = value; },
    costs: (value) => { state.costs = value; },
    dailyExpenses: (value) => { state.dailyExpenses = value; },
    companyInfoEntries: (value) => { state.companyInfoEntries = value; },
    customerInfos: (value) => { state.customerInfos = value; },
    permissionGroups: (value) => { state.permissionGroups = value; },
    feeTypes: (value) => { state.feeTypes = value; },
    employees: (value) => { state.employees = value; },
    costTypes: (value) => { state.costTypes = value; },
    dailyExpenseTypes: (value) => { state.dailyExpenseTypes = value; },
    reimbursers: (value) => { state.reimbursers = value; },
    suppliers: (value) => { state.suppliers = value; },
    supplierDetails: (value) => { state.supplierDetails = value; },
    emailSchedule: (value) => { state.emailSchedule = value; },
    auditLogs: (value) => { state.auditLogs = value; },
    users: (value) => { state.users = value; },
    regionCatalog: (value) => { state.regionCatalog = value; },
  };
}

// ---- 旧实现：逐字复制自 App.tsx 的 getDataSnapshot / applyServerData（2026-11-29 实测） ----

function legacyGetDataSnapshot(
  values: CollectionValues,
  deletedClientIds: string[],
): StoredData {
  return {
    deletedClientIds,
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

function legacyApplyServerData(
  data: Partial<StoredData>,
  state: CollectionValues,
  helpers: ApplyServerSnapshotHelpers,
): { deletedClientIds: string[]; emailRecipientsInput: string } {
  const ref = { deletedClientIds: [] as string[] };
  let emailRecipientsInput = "";
  const setDeletedClientIds = (ids: string[]) => { ref.deletedClientIds = ids; };
  const setEmailRecipientsInput = (value: string) => { emailRecipientsInput = value; };
  const setters = buildSetters(state);
  const setClients = setters.clients;
  const setClientGroups = setters.clientGroups;
  const setClientSubgroups = setters.clientSubgroups;
  const setRecords = setters.records;
  const setPayments = setters.payments;
  const setCosts = setters.costs;
  const setDailyExpenses = setters.dailyExpenses;
  const setCompanyInfoEntries = setters.companyInfoEntries;
  const setCustomerInfos = setters.customerInfos;
  const setPermissionGroups = setters.permissionGroups;
  const setFeeTypes = setters.feeTypes;
  const setEmployees = setters.employees;
  const setCostTypes = setters.costTypes;
  const setDailyExpenseTypes = setters.dailyExpenseTypes;
  const setReimbursers = setters.reimbursers;
  const setSuppliers = setters.suppliers;
  const setSupplierDetails = setters.supplierDetails;
  const setEmailSchedule = setters.emailSchedule;
  const setAuditLogs = setters.auditLogs;
  const setUsers = setters.users;
  const setRegionCatalog = setters.regionCatalog;

  if (data.deletedClientIds) setDeletedClientIds(data.deletedClientIds);
  if (data.clients)
    setClients(
      data.clients.map((client) =>
        helpers.migrateClientLocation(
          client,
          data.clientGroups || state.clientGroups,
          data.clientSubgroups || state.clientSubgroups,
        ),
      ),
    );
  if (data.clientGroups) setClientGroups(data.clientGroups);
  if (data.clientSubgroups) setClientSubgroups(data.clientSubgroups);
  if (data.records)
    setRecords(
      data.records.map((record) => ({
        ...record,
        attachments: helpers.normalizeAttachments(record.attachments),
      })),
    );
  if (data.payments)
    setPayments(
      data.payments.map((payment) => ({
        ...payment,
        attachments: helpers.normalizeAttachments(payment.attachments),
      })),
    );
  if (data.costs)
    setCosts(
      data.costs.map((cost) => ({
        ...cost,
        attachments: helpers.normalizeAttachments(cost.attachments),
      })),
    );
  if (data.dailyExpenses)
    setDailyExpenses(
      data.dailyExpenses.map((expense) => ({
        ...expense,
        attachments: helpers.normalizeAttachments(expense.attachments),
      })),
    );
  if (data.companyInfoEntries)
    setCompanyInfoEntries(withoutCompanyInfoPasswords(data.companyInfoEntries));
  if (data.customerInfos) setCustomerInfos(data.customerInfos);
  if (data.permissionGroups)
    setPermissionGroups(data.permissionGroups.map(helpers.migratePermissionGroup));
  if (data.feeTypes) setFeeTypes(sortTextValues(data.feeTypes));
  if (data.employees) setEmployees(sortTextValues(data.employees));
  if (data.costTypes) setCostTypes(data.costTypes);
  if (data.dailyExpenseTypes)
    setDailyExpenseTypes(
      sortTextValues(
        data.dailyExpenseTypes.length ? data.dailyExpenseTypes : helpers.seedDailyExpenseTypes,
      ),
    );
  if (data.reimbursers)
    setReimbursers(
      sortTextValues(data.reimbursers.length ? data.reimbursers : helpers.seedReimbursers),
    );
  if (data.suppliers)
    setSuppliers(sortTextValues(data.suppliers.length ? data.suppliers : helpers.seedSuppliers));
  if (data.supplierDetails)
    setSupplierDetails(helpers.normalizeSupplierDetails(data.supplierDetails));
  if (data.emailSchedule) {
    setEmailSchedule({
      ...data.emailSchedule,
      weekDay: data.emailSchedule.weekDay ?? 1,
      monthDay: data.emailSchedule.monthDay ?? 1,
    });
    setEmailRecipientsInput(data.emailSchedule.recipients.join(", "));
  }
  if (data.auditLogs) setAuditLogs(data.auditLogs);
  if (data.users) setUsers(withoutUserPasswords(data.users));
  if (data.regionCatalog) setRegionCatalog(data.regionCatalog);

  return { deletedClientIds: ref.deletedClientIds, emailRecipientsInput };
}

describe("buildDataSnapshot 等价于旧 getDataSnapshot", () => {
  it("固定 fixture 的 JSON 深比较一致（含密码脱敏与 deletedClientIds）", () => {
    const values = buildCollections();
    const legacy = legacyGetDataSnapshot(values, ["c-deleted"]);
    const current = buildDataSnapshot(values, { deletedClientIds: ["c-deleted"] });

    expect(current).toEqual(legacy);
    expect(JSON.stringify(current)).toBe(JSON.stringify(legacy));
  });

  it("快照包含全部 21 个集合，不遗漏 APP_COLLECTIONS 中的任意键", () => {
    for (const key of APP_COLLECTIONS) {
      expect(buildDataSnapshot(buildCollections())).toHaveProperty(key);
    }
  });
});

describe("applyServerSnapshot 等价于旧 applyServerData", () => {
  it("完整服务端快照的集合状态、删除 id、收件人输入与旧实现 JSON 深比较一致", () => {
    const legacyState = buildCollections();
    const legacyHelpers = buildHelpers(legacyState);
    const legacyResult = legacyApplyServerData(buildFullServerData(), legacyState, legacyHelpers);

    const newState = buildCollections();
    const newHelpers = {
      ...buildHelpers(newState),
      setDeletedClientIds: vi.fn(),
      setEmailRecipientsInput: vi.fn(),
    };
    applyServerSnapshot(buildFullServerData(), buildSetters(newState), newHelpers);

    expect(newState).toEqual(legacyState);
    expect(JSON.stringify(newState)).toBe(JSON.stringify(legacyState));
    expect(newHelpers.setDeletedClientIds).toHaveBeenCalledWith(["c-deleted"]);
    expect(legacyResult.deletedClientIds).toEqual(["c-deleted"]);
    expect(newHelpers.setEmailRecipientsInput).toHaveBeenCalledWith("a@example.com, b@example.com");
    expect(legacyResult.emailRecipientsInput).toBe("a@example.com, b@example.com");
  });

  it("服务端只下发部分集合时，未下发的集合保持原值（与旧实现一致）", () => {
    const legacyState = buildCollections();
    const legacyHelpers = buildHelpers(legacyState);
    const partial: Partial<StoredData> = {
      clients: [{ ...buildCollections().clients[0], name: "仅在服务端改名" }],
      feeTypes: ["转介绍费"],
    };
    legacyApplyServerData(partial, legacyState, legacyHelpers);

    const newState = buildCollections();
    applyServerSnapshot(partial, buildSetters(newState), buildHelpers(newState));

    expect(newState).toEqual(legacyState);
    expect(JSON.stringify(newState)).toBe(JSON.stringify(legacyState));
    expect(newState.clients[0].name).toBe("仅在服务端改名");
    expect(newState.dailyExpenseTypes).toEqual([]);
  });

  it("空快照不写任何集合（字段存在才写）", () => {
    const state = buildCollections();
    const setters = Object.fromEntries(
      APP_COLLECTIONS.map((key) => [key, vi.fn()]),
    ) as unknown as CollectionSetters;
    applyServerSnapshot({}, setters, buildHelpers(state));
    expect(Object.values(setters).every((setter) => setter.mock.calls.length === 0)).toBe(true);
  });

  it("迁移回退使用当前分组：服务端未下发分组时按现有分组迁移客户", () => {
    const state = buildCollections();
    applyServerSnapshot(
      {
        clients: [{ ...buildCollections().clients[0], name: "缺分组客户" }],
      },
      buildSetters(state),
      buildHelpers(state),
    );
    expect(state.clients[0].customerTypeId).toBe("g1");
    expect(state.clients[0].groupId).toBe("g1");
  });

  it("种子回退：三个集合为空时回退到种子并排序", () => {
    const state = buildCollections();
    applyServerSnapshot(
      { dailyExpenseTypes: [], reimbursers: [], suppliers: [] },
      buildSetters(state),
      buildHelpers(state),
    );
    expect(state.dailyExpenseTypes).toEqual(sortTextValues(seeds.dailyExpenseTypes));
    expect(state.reimbursers).toEqual(sortTextValues(seeds.reimbursers));
    expect(state.suppliers).toEqual(sortTextValues(seeds.suppliers));
  });

  it("附件归一与密码脱敏在服务端回归时同样生效", () => {
    const state = buildCollections();
    applyServerSnapshot(
      {
        records: [buildCollections().records[0]],
        companyInfoEntries: [{ id: "info2", name: "门户2", username: "admin", password: "server-secret", url: "", note: "" }],
        users: [{ id: "u2", name: "管理员2", username: "admin2", email: "", phone: "", password: "server-user", role: "管理员", status: "正常" }],
      },
      buildSetters(state),
      buildHelpers(state),
    );
    expect(Array.isArray(state.records[0].attachments)).toBe(true);
    expect(state.companyInfoEntries[0].password).toBe("");
    expect(state.users[0]).not.toHaveProperty("password");
  });

  it("邮件日程补齐 weekDay/monthDay 默认值", () => {
    const state = buildCollections();
    const helpers = buildHelpers(state);
    applyServerSnapshot(
      { emailSchedule: { enabled: false, frequency: "daily", sendTime: "10:00", recipients: ["x@example.com"] } },
      buildSetters(state),
      helpers,
    );
    expect(state.emailSchedule.weekDay).toBe(1);
    expect(state.emailSchedule.monthDay).toBe(1);
    expect(helpers.setEmailRecipientsInput).toHaveBeenCalledWith("x@example.com");
  });

  it("21 个集合的写入顺序与旧实现一致（clients 在 clientGroups 之前用服务端分组迁移）", () => {
    const calls: string[] = [];
    const state = buildCollections();
    const setters = buildSetters(state);
    const proxied = Object.fromEntries(
      APP_COLLECTIONS.map((key) => [key, (value: never) => { calls.push(key); (setters[key] as (value: never) => void)(value); }]),
    ) as unknown as CollectionSetters;
    applyServerSnapshot(buildFullServerData(), proxied, buildHelpers(state));
    expect(calls).toEqual([...APP_COLLECTIONS]);
  });
});
