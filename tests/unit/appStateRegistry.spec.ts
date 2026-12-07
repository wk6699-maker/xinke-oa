import { describe, expect, it, vi } from "vitest";
import {
  APP_COLLECTIONS,
  createAppStateRegistry,
  snapshotCollections,
  type AppCollection,
  type CollectionSetters,
  type CollectionValues,
} from "../../src/services/appStateRegistry";
import type {
  Client,
  CompanyInfoEntry,
  CustomerInfo,
  PermissionGroup,
  StoredData,
  User,
} from "../../src/types/domain";

const client: Client = {
  id: "c1",
  name: "张三",
  company: "甲公司",
  phone: "13800000000",
  email: "zhang@example.com",
  startDate: "2026-01-01",
  endDate: "2026-12-31",
  createdAt: "2026-01-01T00:00:00.000Z",
  province: "广东省",
  city: "广州市",
  district: "天河区",
  customerTypeId: "g1",
  groupId: "g1",
};

const companyInfoEntry: CompanyInfoEntry = {
  id: "info-portal",
  name: "门户",
  username: "admin",
  password: "portal-secret",
  url: "https://portal.example.com",
  note: "",
};

const user: User = {
  id: "u1",
  name: "管理员",
  username: "admin",
  email: "admin@example.com",
  phone: "",
  password: "user-secret",
  role: "管理员",
  status: "正常",
};

const customerInfo: CustomerInfo = {
  id: "customer-info-1",
  clientId: "c1",
  name: "客户资料",
  note: "",
};

const permissionGroup: PermissionGroup = {
  id: "role-finance",
  name: "财务",
  permissions: ["dashboard"],
};

function buildValues(): CollectionValues {
  return {
    clients: [client],
    clientGroups: [{ id: "g1", name: "直系客户" }],
    clientSubgroups: [{ id: "s1", groupId: "g1", name: "默认分类" }],
    records: [],
    payments: [],
    costs: [],
    dailyExpenses: [],
    companyInfoEntries: [companyInfoEntry],
    customerInfos: [customerInfo],
    permissionGroups: [permissionGroup],
    feeTypes: ["顾问费"],
    employees: ["李四"],
    costTypes: ["采购成本"],
    dailyExpenseTypes: ["差旅费"],
    reimbursers: ["王五"],
    suppliers: ["供应商甲"],
    supplierDetails: { 供应商甲: { contact: "李四", phone: "13900000000" } },
    emailSchedule: {
      enabled: false,
      frequency: "daily",
      sendTime: "09:00",
      recipients: ["finance@example.com"],
    },
    auditLogs: [],
    users: [user],
    regionCatalog: { 广东省: { 广州市: ["天河区"] } },
  };
}

function buildSetters(): { setters: CollectionSetters; calls: Record<AppCollection, ReturnType<typeof vi.fn>> } {
  const calls = Object.fromEntries(
    APP_COLLECTIONS.map((key) => [key, vi.fn()]),
  ) as Record<AppCollection, ReturnType<typeof vi.fn>>;
  return { setters: calls as unknown as CollectionSetters, calls };
}

describe("APP_COLLECTIONS 清单", () => {
  it("覆盖 StoredData 的全部 21 个集合键且没有重复", () => {
    expect(APP_COLLECTIONS).toHaveLength(21);
    expect(new Set(APP_COLLECTIONS).size).toBe(21);
    const storedCollectionKeys = Object.keys(buildValues());
    expect(new Set(APP_COLLECTIONS)).toEqual(new Set(storedCollectionKeys));
  });

  it("顺序稳定，持久化/同步字段顺序不会漂移", () => {
    expect(APP_COLLECTIONS[0]).toBe("clients");
    expect(APP_COLLECTIONS.at(-1)).toBe("regionCatalog");
  });
});

describe("snapshotCollections", () => {
  it("输出包含 21 个集合 + deletedClientIds，字段值与入参一致", () => {
    const values = buildValues();
    const snapshot = snapshotCollections(values, { deletedClientIds: ["c-deleted"] });

    expect(snapshot.deletedClientIds).toEqual(["c-deleted"]);
    for (const key of APP_COLLECTIONS) {
      if (key === "companyInfoEntries" || key === "users") continue;
      expect(snapshot[key]).toBe(values[key]);
    }
    expect(Object.keys(snapshot).sort()).toEqual(
      [...APP_COLLECTIONS, "deletedClientIds"].sort(),
    );
  });

  it("业务字段顺序与 App 原 getDataSnapshot 一致，深比较不变", () => {
    const values = buildValues();
    const snapshot = snapshotCollections(values);
    expect(Object.keys(snapshot)).toEqual([
      "deletedClientIds",
      "clients",
      "clientGroups",
      "clientSubgroups",
      "records",
      "payments",
      "costs",
      "companyInfoEntries",
      "dailyExpenses",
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
    ]);
  });

  it("companyInfoEntries 密码置空、users 去掉 password，且不修改原对象", () => {
    const values = buildValues();
    const before = JSON.stringify(values);
    const snapshot = snapshotCollections(values);

    expect(snapshot.companyInfoEntries).toEqual([
      { ...companyInfoEntry, password: "" },
    ]);
    expect(snapshot.companyInfoEntries[0].password).toBe("");
    expect(snapshot.users).toEqual([
      { id: "u1", name: "管理员", username: "admin", email: "admin@example.com", phone: "", role: "管理员", status: "正常" },
    ]);
    expect(snapshot.users[0]).not.toHaveProperty("password");
    expect(JSON.stringify(values)).toBe(before);
    expect(JSON.stringify(snapshot)).not.toContain("portal-secret");
    expect(JSON.stringify(snapshot)).not.toContain("user-secret");
  });

  it("deletedClientIds 缺省为空数组", () => {
    expect(snapshotCollections(buildValues()).deletedClientIds).toEqual([]);
  });

  it("每次调用都读取当时的值（快照不缓存）", () => {
    const values = buildValues();
    const registry = createAppStateRegistry(values, buildSetters().setters);
    const nextClients = [...values.clients, { ...client, id: "c2", name: "李四", company: "乙公司" }];
    values.clients = nextClients;
    expect(registry.snapshot().clients).toBe(nextClients);
  });
});

describe("createAppStateRegistry", () => {
  it("get 返回对应集合的当前引用", () => {
    const values = buildValues();
    const registry = createAppStateRegistry(values, buildSetters().setters);
    for (const key of APP_COLLECTIONS) {
      expect(registry.get(key)).toBe(values[key]);
    }
  });

  it("set 只调用目标集合的 setter，不触碰其它集合", () => {
    const { setters, calls } = buildSetters();
    const registry = createAppStateRegistry(buildValues(), setters);
    const nextClients = [{ ...client, name: "李四" }];

    registry.set("clients", nextClients);

    expect(calls.clients).toHaveBeenCalledTimes(1);
    expect(calls.clients).toHaveBeenCalledWith(nextClients);
    for (const key of APP_COLLECTIONS) {
      if (key === "clients") continue;
      expect(calls[key]).not.toHaveBeenCalled();
    }
  });

  it("注册表本身不写值：set 之后需由 setter 落地新值", () => {
    const values = buildValues();
    const { setters, calls } = buildSetters();
    const registry = createAppStateRegistry(values, setters);
    registry.set("feeTypes", ["新费用类型"]);
    expect(calls.feeTypes).toHaveBeenCalledWith(["新费用类型"]);
    expect(registry.get("feeTypes")).toBe(values.feeTypes);
  });

  it("每个集合只有一个 setter 入口，读取不触发写入", () => {
    const { setters, calls } = buildSetters();
    const registry = createAppStateRegistry(buildValues(), setters);
    registry.get("clients");
    registry.snapshot({ deletedClientIds: ["x"] });
    expect(Object.values(calls).every((call) => call.mock.calls.length === 0)).toBe(true);
    expect(Object.keys(registry.setters).sort()).toEqual([...APP_COLLECTIONS].sort());
  });

  it("snapshot(extra) 覆盖构造时的 deletedClientIds", () => {
    const { setters } = buildSetters();
    const registry = createAppStateRegistry(buildValues(), setters, { deletedClientIds: ["from-constructor"] });
    expect(registry.snapshot().deletedClientIds).toEqual(["from-constructor"]);
    expect(registry.snapshot({ deletedClientIds: ["from-call"] }).deletedClientIds).toEqual(["from-call"]);
  });

  it("snapshot 的类型与 StoredData 可赋值，且键集合与 APP_COLLECTIONS 一致", () => {
    const { setters } = buildSetters();
    const registry = createAppStateRegistry(buildValues(), setters);
    const snapshot: StoredData = registry.snapshot();
    for (const key of APP_COLLECTIONS) {
      expect(snapshot).toHaveProperty(key);
    }
  });
});
