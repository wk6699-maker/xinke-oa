// App 启动数据与本地存储读取：从 App.tsx 模块级整体搬出（#19 批 6b）。
// 只做读取/迁移，不含任何 React 依赖。
import type { Client, ClientGroup, ClientSubgroup, EmailSchedule, PermissionGroup, PermissionKey, RecordItem, RegionCatalog, StoredData, SupplierDetails, User } from "../types/domain";
import type { CollectionValues } from "./appStateRegistry";
import { normalizeAttachments } from "./attachments";
import { sortTextValues } from "./formatters";
import { withoutCompanyInfoPasswords, withoutUserPasswords } from "./userCredentials";
import { defaultCity, defaultProvince } from "./regionDefaults";
import { scopedInventoryPermissions, upgradeInventoryPermissions } from "../../shared/inventory-permissions.mjs";
import { inventoryTabs } from "./inventoryNavigation";
import { fundsSections } from "../types/funds";
import { supplierFinancialPermissions } from "../types/financialPermissions";
import { inventoryPermissions } from "../types/inventory";
import { payrollPermissions } from "../types/payroll";
import { isExpensePaymentTab, resolveCompanyExpenseView, type CompanyExpenseView, type ExpensePaymentTab, type FinancialView } from "./pageAccess";

export const seedClients: Client[] = [
  {
    id: "c1",
    name: "张伟",
    company: "星河科技有限公司",
    phone: "138 0013 8001",
    email: "zhangwei@xinghe.com",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    createdAt: "2026-05-12",
    province: "内蒙古自治区",
    city: "鄂尔多斯市",
    district: "东胜区",
    customerTypeId: "g1",
    groupId: "g1",
    subgroupId: "sg1",
  },
  {
    id: "c2",
    name: "李娜",
    company: "远山设计工作室",
    phone: "139 2345 6789",
    email: "lina@yuan.design",
    startDate: "2026-06-01",
    endDate: "2026-12-31",
    createdAt: "2026-06-03",
    province: "内蒙古自治区",
    city: "鄂尔多斯市",
    district: "东胜区",
    customerTypeId: "g1",
    groupId: "g1",
    subgroupId: "sg1",
  },
  {
    id: "c3",
    name: "王浩",
    company: "森屿贸易",
    phone: "186 7654 3210",
    email: "wanghao@senyu.cn",
    startDate: "2026-07-01",
    endDate: "2026-12-31",
    createdAt: "2026-07-19",
    province: "内蒙古自治区",
    city: "鄂尔多斯市",
    district: "",
    customerTypeId: "g2",
    groupId: "g2",
    subgroupId: "sg2",
  },
];
export const seedGroups: ClientGroup[] = [
  { id: "g1", name: "重点客户" },
  { id: "g2", name: "常规客户" },
];
export const seedSubgroups: ClientSubgroup[] = [
  { id: "sg1", groupId: "g1", name: "默认分类" },
  { id: "sg2", groupId: "g2", name: "默认分类" },
];
export const defaultRegionCatalog: RegionCatalog = {
  内蒙古自治区: {
    鄂尔多斯市: [
      "东胜区",
      "康巴什区",
      "达拉特旗",
      "杭锦旗",
      "乌审旗",
      "伊金霍洛旗",
      "鄂托克旗",
      "鄂托克前旗",
    ],
  },
  北京市: { 北京市: ["东城区", "西城区", "朝阳区", "海淀区"] },
  上海市: { 上海市: ["黄浦区", "徐汇区", "浦东新区"] },
  广东省: { 广州市: ["天河区", "越秀区"], 深圳市: ["南山区", "福田区"] },
};
export const REGION_CATALOG_STORAGE_KEY = "yunqiao-ledger-regions-v1";
export function readRegionCatalog(): RegionCatalog {
  if (typeof window === "undefined") return defaultRegionCatalog;
  try {
    const raw = window.localStorage.getItem(REGION_CATALOG_STORAGE_KEY);
    if (!raw) return defaultRegionCatalog;
    const parsed = JSON.parse(raw) as RegionCatalog;
    return parsed && typeof parsed === "object" ? parsed : defaultRegionCatalog;
  } catch {
    return defaultRegionCatalog;
  }
}
export function migrateClientLocation(
  client: Client,
  groups: ClientGroup[],
  subgroups: ClientSubgroup[],
): Client {
  const customerTypeId =
    client.customerTypeId || client.groupId || groups[0]?.id || "";
  const subgroup = client.subgroupId
    ? subgroups.find((item) => item.id === client.subgroupId)
    : undefined;
  const legacyDistrict =
    subgroup &&
    !["直系客户", "李博合作客户", "默认分类"].includes(subgroup.name)
      ? subgroup.name
      : undefined;
  return {
    ...client,
    customerTypeId,
    groupId: client.groupId || customerTypeId,
    province: client.province || (legacyDistrict ? defaultProvince : ""),
    city: client.city || (legacyDistrict ? defaultCity : ""),
    district:
      client.district === "未设置区县"
        ? ""
        : client.district || legacyDistrict || "",
  };
}
export const seedRecords: RecordItem[] = [
  {
    id: "r1",
    docId: "20260101001",
    clientId: "c1",
    start: "2026-01-01",
    end: "2026-12-31",
    recordDate: "2026-01-01",
    fee: 12000,
    paid: 6000,
    paymentDate: "2026-01-06",
    method: "银行转账",
    feeType: "维护费",
    note: "年度系统维护服务",
  },
  {
    id: "r2",
    docId: "20260701001",
    clientId: "c1",
    start: "2026-07-01",
    end: "2026-09-30",
    recordDate: "2026-07-01",
    fee: 2400,
    paid: 2400,
    paymentDate: "2026-07-02",
    method: "微信支付",
    feeType: "加速器",
    note: "第三季度增值服务",
  },
  {
    id: "r3",
    docId: "20260601001",
    clientId: "c2",
    start: "2026-06-01",
    end: "2026-12-31",
    recordDate: "2026-06-01",
    fee: 5600,
    paid: 2000,
    paymentDate: "2026-06-08",
    method: "支付宝",
    feeType: "X管家",
    note: "网站托管及维护",
  },
];
export const seedFeeTypes = ["维护费", "加速器", "X管家"];
export const seedCostTypes = ["硬件成本", "施工费用", "辅料费用", "差旅报销"];
export const seedSuppliers = ["上下游一", "上下游二", "上下游三"];
export const seedEmployees = ["乔鹏珍", "王进"];
export const seedDailyExpenseTypes = ["办公用品", "差旅费用", "业务招待"];
export const seedReimbursers = ["陈思远", "周敏", "刘洋"];
export const seedEmailSchedule: EmailSchedule = {
  enabled: false,
  frequency: "daily",
  sendTime: "09:00",
  weekDay: 1,
  monthDay: 1,
  recipients: [],
};
export const seedUsers: User[] = [
  {
    id: "u1",
    name: "陈思远",
    username: "admin",
    email: "admin@yunqiao.cn",
    phone: "138 0000 0001",
    role: "管理员",
    status: "正常",
    permissionGroupId: "pg1",
  },
  {
    id: "u2",
    name: "周敏",
    username: "finance",
    email: "finance@yunqiao.cn",
    phone: "138 0000 0002",
    role: "财务",
    status: "正常",
    permissionGroupId: "pg2",
  },
  {
    id: "u3",
    name: "刘洋",
    username: "viewer",
    email: "viewer@yunqiao.cn",
    phone: "138 0000 0003",
    role: "查看者",
    status: "正常",
    permissionGroupId: "pg3",
  },
];
export const allPermissions: { key: PermissionKey; label: string }[] = [
  { key: "dashboard", label: "总览" },
  { key: "clients", label: "客户管理" },
  { key: "clientGroups", label: "客户目录" },
  { key: "clientProvince", label: "省份/直辖市分类" },
  { key: "clientCity", label: "地市分类" },
  { key: "clientDistrict", label: "区/县分类" },
  { key: "clientCreate", label: "添加客户" },
  { key: "clientEdit", label: "修改客户" },
  { key: "clientDelete", label: "删除客户" },
  { key: "clientProfitAnalysis", label: "客户利润分析" },
  { key: "financial", label: "财务管理" },
  { key: "financialCustomerReminders", label: "客户收款提醒" },
  { key: "customerRefunds", label: "客户退款管理" },
  { key: "customerRefundCreate", label: "登记客户退款" },
  { key: "customerRefundEdit", label: "修改客户退款记录" },
  { key: "customerRefundDelete", label: "删除客户退款记录" },
  ...supplierFinancialPermissions,
  { key: 'fundsView', label: '资金账户管理' },
  ...fundsSections,
  { key: "recentClients", label: "最近客户" },
  { key: "clientDetailManagement", label: "客户详情管理" },
  { key: "fee", label: "费用明细" },
  { key: "employees", label: "业务经理管理" },
  { key: "feeTypes", label: "费用明细类型" },
  { key: "feeCreate", label: "增加费用" },
  { key: "feeEdit", label: "修改记录" },
  { key: "feePayment", label: "添加回款" },
  { key: "feeDelete", label: "删除记录" },
  { key: "payment", label: "回款明细" },
  { key: "paymentCreate", label: "添加回款" },
  { key: "paymentEdit", label: "修改收款记录" },
  { key: "paymentDelete", label: "删除收款记录" },
  { key: "cost", label: "成本明细" },
  { key: "costTypes", label: "成本费用类型" },
  { key: "costReimbursers", label: "报销人" },
  { key: "costSuppliers", label: "上下游管理" },
  { key: "costCreate", label: "添加成本" },
  { key: "costEdit", label: "修改成本费用" },
  { key: "costPaymentStatistics", label: "客户零星付款管理" },
  { key: "costPaymentCreate", label: "登记成本付款" },
  { key: "costPaymentEdit", label: "修改成本付款记录" },
  { key: "costPaymentDelete", label: "删除成本付款记录" },
  { key: "costDelete", label: "删除成本费用" },
  { key: "info", label: "运维资料" },
  { key: "infoCreate", label: "添加运维资料" },
  { key: "infoEdit", label: "修改资料" },
  { key: "infoDelete", label: "删除资料" },
  { key: "companyExpenses", label: "公司台账管理" },
  { key: "borrowingView", label: "借款还款管理" },
  { key: "borrowingEdit", label: "新增/修改借款还款与借还人" },
  { key: "borrowingDelete", label: "删除借款还款记录" },
  ...payrollPermissions,
  ...inventoryPermissions.filter(item => item.key === 'inventory' || scopedInventoryPermissions.some(scoped => scoped.key === item.key)),
  { key: "dailyExpenses", label: "日常费用管理" },
  { key: "companyInfo", label: "公司信息记录" },
  { key: "companyInfoCreate", label: "添加信息记录" },
  { key: "companyInfoEdit", label: "修改信息记录" },
  { key: "companyInfoDelete", label: "删除信息记录" },
  { key: "companyInfoViewPassword", label: "查看密码" },
  { key: "dailyExpenseTypes", label: "费用类型" },
  { key: "dailyExpenseReimbursers", label: "报销人" },
  { key: "dailyExpenseCreate", label: "添加日常费用" },
  { key: "dailyExpenseEdit", label: "修改日常费用" },
  { key: "dailyExpenseDelete", label: "删除日常费用" },
  { key: "dailyExpensePay", label: "登记日常费用付款" },
  { key: "users", label: "权限管理" },
];
export const clientManagementPermissions: PermissionKey[] = [
  "clientGroups",
  "clientProvince",
  "clientCity",
  "clientDistrict",
  "clientCreate",
  "clientEdit",
  "clientDelete",
  "recentClients",
];
export const clientSubPermissions: PermissionKey[] = [...clientManagementPermissions];
export const feeSubPermissions: PermissionKey[] = [
  "employees",
  "feeTypes",
  "feeCreate",
  "feeEdit",
  "feePayment",
  "feeDelete",
];
export const feePermissions: PermissionKey[] = ["fee", ...feeSubPermissions];
export const paymentSubPermissions: PermissionKey[] = [
  "paymentCreate",
  "paymentEdit",
  "paymentDelete",
];
export const paymentPermissions: PermissionKey[] = [
  "payment",
  ...paymentSubPermissions,
];
export const costSubPermissions: PermissionKey[] = [
  "costTypes",
  "costReimbursers",
  "costSuppliers",
  "costCreate",
  "costEdit",
  "costDelete",
];
export const costPermissions: PermissionKey[] = ["cost", ...costSubPermissions];
export const infoSubPermissions: PermissionKey[] = [
  "infoCreate",
  "infoEdit",
  "infoDelete",
];
export const infoPermissions: PermissionKey[] = ["info", ...infoSubPermissions];
export const companyExpenseSubPermissions: PermissionKey[] = [
  "dailyExpenses",
  "companyInfo",
];
export const companyInfoSubPermissions: PermissionKey[] = [
  "companyInfoCreate",
  "companyInfoEdit",
  "companyInfoDelete",
  "companyInfoViewPassword",
];
export const borrowingPermissions: PermissionKey[] = [
  "borrowingView",
  "borrowingEdit",
  "borrowingDelete",
];
export const companyExpensePermissions: PermissionKey[] = [
  "companyExpenses",
  ...companyExpenseSubPermissions,
];
export const dailyExpenseSubPermissions: PermissionKey[] = [
  "dailyExpenseTypes",
  "dailyExpenseReimbursers",
  "dailyExpenseCreate",
  "dailyExpenseEdit",
  "dailyExpenseDelete",
  "dailyExpensePay",
];
export const dailyExpensePermissions: PermissionKey[] = [
  "dailyExpenses",
  ...dailyExpenseSubPermissions,
];
export const seedPermissionGroups: PermissionGroup[] = [
  {
    id: "pg1",
    name: "管理员组",
    permissions: allPermissions.map((item) => item.key),
  },
  {
    id: "pg2",
    name: "财务组",
    permissions: [
      "dashboard",
      "clients",
      ...clientManagementPermissions,
      "clientProfitAnalysis",
      ...feePermissions,
      ...paymentPermissions,
      ...costPermissions,
      ...companyExpensePermissions,
      ...dailyExpenseSubPermissions,
      ...borrowingPermissions,
    ],
  },
  {
    id: "pg3",
    name: "查看组",
    permissions: [
      "dashboard",
      "clients",
      ...feePermissions,
      ...paymentPermissions,
      ...costPermissions,
      ...infoPermissions,
      ...companyExpensePermissions,
      ...dailyExpenseSubPermissions,
      "borrowingView",
    ],
  },
];
export function migratePermissionGroup(group: PermissionGroup): PermissionGroup {
  const permissions = new Set<PermissionKey>(upgradeInventoryPermissions(group.permissions) as PermissionKey[]);
  // Legacy退货权限同时覆盖客户退货和上下游退货，避免升级后旧角色失去访问权限。
  if (!permissions.has("inventoryScopedPermissions") && permissions.has("inventoryReturns")) {
    permissions.add("inventoryCustomerReturns");
    permissions.add("inventorySupplierReturns");
  }
  // Region classification permissions did not exist in older saved roles.
  // Preserve access for roles that already had customer type management.
  const clientRegionPermissions: PermissionKey[] = [
    "clientProvince",
    "clientCity",
    "clientDistrict",
  ];
  if (
    permissions.has("clientGroups") &&
    !clientRegionPermissions.some((permission) => permissions.has(permission))
  )
    clientRegionPermissions.forEach((permission) =>
      permissions.add(permission),
    );
  [
    feePermissions,
    paymentPermissions,
    costPermissions,
    infoPermissions,
    dailyExpensePermissions,
    ["companyInfo", ...companyInfoSubPermissions] as PermissionKey[],
  ].forEach((permissionSet) => {
    const [parent, ...children] = permissionSet;
    // A saved child permission always implies access to its parent section.
    if (children.some((permission) => permissions.has(permission)))
      permissions.add(parent);
    // Only expand legacy groups that have no granular permission saved yet.
    // Once any child exists, missing children represent intentional choices.
    if (
      permissions.has(parent) &&
      !children.some((permission) => permissions.has(permission))
    )
      children.forEach((permission) => permissions.add(permission));
  });
  // Company expenses were previously visible without a dedicated permission.
  // Existing roles with cost access retain that access until an administrator changes it.
  if (
    permissions.has("cost") &&
    !companyExpensePermissions.some((permission) => permissions.has(permission))
  )
    companyExpensePermissions.forEach((permission) =>
      permissions.add(permission),
    );
  if (
    permissions.has("cost") &&
    !permissions.has("costReimbursers") &&
    !permissions.has("costSuppliers")
  ) {
    permissions.add("costReimbursers");
    permissions.add("costSuppliers");
  }
  if (
    permissions.has("dailyExpenses") &&
    !dailyExpenseSubPermissions.some((permission) =>
      permissions.has(permission),
    )
  )
    dailyExpenseSubPermissions.forEach((permission) =>
      permissions.add(permission),
    );
  if (
    permissions.has("dailyExpenses") ||
    dailyExpenseSubPermissions.some((permission) => permissions.has(permission))
  )
    permissions.add("companyExpenses");
  if (
    permissions.has("companyInfo") ||
    (["companyInfoCreate", "companyInfoEdit", "companyInfoDelete"] as PermissionKey[]).some((permission) => permissions.has(permission))
  )
    permissions.add("companyExpenses");
  // 资金核实、发票台账、工资与借款入口上线前保存的财务职责角色缺少这些权限。
  // 只自动补齐「财务/管理员」职责组，普通销售等技术角色保持原样，避免误开资金页面。
  const financeRole = group.name.includes("财务") || group.name.includes("管理员");
  if (financeRole && permissions.has("financial")) {
    const fundsEntryPermissions: PermissionKey[] = [
      "fundsView",
      "fundsReconcile",
      "fundsLedgerView",
      "fundsTransfersView",
      "fundsAccountsView",
    ];
    fundsEntryPermissions.forEach((permission) => permissions.add(permission));
    const invoiceEntryPermissions: PermissionKey[] = [
      "invoiceLedgerView",
      "invoiceLedgerCreate",
      "invoiceLedgerEdit",
      "invoiceLedgerVoid",
      "invoiceLedgerDelete",
    ];
    invoiceEntryPermissions.forEach((permission) => permissions.add(permission));
  }
  if (financeRole && permissions.has("companyExpenses")) {
    permissions.add("payrollAccess");
    permissions.add("payroll");
    permissions.add("payrollExport");
  }
  // 「登记付款」由 payrollPay 门控。改造前发钱并不要求 payrollPay：只要同时持有 payroll 与
  // payrollEdit（前置门 7e91c17:server/payroll.mjs:62 要求 can('payroll')），保存时带上
  // accountId 就走付款分支，直接产生 status=pending、fundsSubmitted=true 的记录。改造后
  // pay 命令删除、保存不再接受账户，发钱只剩「登记付款」这一条路径，这类角色会失去原本
  // 有的能力。
  //
  // 作用面：命中的是「持 payroll 与 payrollEdit、但未勾 payrollPay」的组。只勾 payrollEdit
  // 的组改造前也过不了前置门，规则对它只是补了一个用不上的 payrollPay。
  // 种子角色（pg2 财务组）不受影响：迁移只对财务职责组补 payrollAccess / payroll /
  // payrollExport 三项（:498-502），不含 payrollEdit 与 payrollPay，所以它本来就不会命中。
  // 另注意「在权限页勾 companyExpenses 或 payrollAccess 会带出整套工资权限（含 payrollPay）」
  // 说的是 updatePermissionSelection 的 UI 联动，不是迁移内部行为，两者不要混。两处联动在
  // 不同分支：payrollAccess 走 src/services/permissions.ts:62-68（payrollKeys 分支，:63-65
  // 并入整套 payrollKeys），companyExpenses 走 :182-184（:183 的 all 含 ...payrollKeys）。
  //
  // 已知限制（与上面的 fundsReconcile / borrowingView 补权段行为一致）：迁移每次读取都跑，
  // 分不清「改造前的历史状态」与「改造后管理员的刻意撤销」，后者会被补回来。
  if (permissions.has("payrollEdit")) permissions.add("payrollPay");
  // 借款入口：资金对账/资金流水的角色默认可查看，能对账的默认可编辑。
  // 放在财务补齐之后执行，确保首次迁移与新数据库保持同一结果（幂等）。
  // 票 05 下线资金核实页签：旧数据里仍可能留着 fundsHistoryView（已不再是权限键），
  // 只按字符串兼容，保证这类老角色升级后仍保留借款查看权限。
  const legacyPermissions = permissions as Set<string>;
  if (legacyPermissions.has("fundsReconcile") || legacyPermissions.has("fundsHistoryView")) {
    permissions.add("borrowingView");
    if (permissions.has("fundsReconcile")) {
      permissions.add("borrowingEdit");
      // 票 59：删除权限拆出 borrowingDelete；老角色原先靠 borrowingEdit 就能删，升级后补齐，不改变既有行为。
      permissions.add("borrowingDelete");
    }
  }
  // 票 59：已持有 borrowingEdit 的权限组原先即可删除借款记录，补齐 borrowingDelete 保持原有权能。
  if (permissions.has("borrowingEdit")) permissions.add("borrowingDelete");
  return permissions.size === group.permissions.length
    ? group
    : { ...group, permissions: [...permissions] };
}

export const STORAGE_KEY = "yunqiao-ledger-db-v1";
export const SESSION_STORAGE_KEY = "yunqiao-ledger-session-v1";
export const SESSION_ACTIVITY_STORAGE_KEY = "yunqiao-ledger-session-activity-v1";
export const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
export const NAVIGATION_STORAGE_KEY = "yunqiao-ledger-navigation-v1";
export function readStored<T extends keyof StoredData>(
  key: T,
  fallback: StoredData[T],
): StoredData[T] {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const data = JSON.parse(raw) as Partial<StoredData>;
    return data[key] ?? fallback;
  } catch {
    return fallback;
  }
}
export function normalizeSupplierDetails(value: unknown): SupplierDetails {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.entries(
    value as Record<string, unknown>,
  ).reduce<SupplierDetails>((result, [name, detail]) => {
    if (detail && typeof detail === "object" && !Array.isArray(detail)) {
      const item = detail as Record<string, unknown>;
      result[name] = {
        contact: typeof item.contact === "string" ? item.contact : "",
        phone: typeof item.phone === "string" ? item.phone : "",
      };
    }
    return result;
  }, {});
}
export function readSession(): User | null {
  return null;
}

/** 财务管理组的合法二级视图（含票 01/02/03/04 引入的新板块），用于把持久值收紧到已知成员。 */
const financialViewValues: readonly FinancialView[] = [
  "funds",
  "profit",
  "suppliers",
  "supplierPurchases",
  "reminders",
  "peerRefunds",
  "borrowing",
  "expensePayments",
];

function isFinancialView(value: unknown): value is FinancialView {
  return typeof value === "string" && (financialViewValues as readonly string[]).includes(value);
}

export function readNavigationState() {
  const fallback = {
    active: "dashboard" as const,
    selectedId: "",
    recordTab: "fee" as const,
    inventoryView: "summary",
    financialView: undefined as FinancialView | undefined,
    companyExpenseView: undefined as CompanyExpenseView | undefined,
    companyExpenseTab: undefined as "daily" | "payroll" | undefined,
    refundTab: undefined as "customer" | "supplier" | undefined,
    expensePaymentTab: undefined as ExpensePaymentTab | undefined,
  };
  if (typeof window === "undefined") return fallback;
  try {
    const stored = window.localStorage.getItem(NAVIGATION_STORAGE_KEY);
    const value = stored
      ? (JSON.parse(stored) as Partial<{
          active: string;
          selectedId: string;
          recordTab: string;
          inventoryView: string;
          companyExpenseView: string;
          financialView: string;
          companyExpenseTab: string;
          expensePaymentTab: string;
        }>)
      : {};
    // 「公司台账管理」已扶正为与财务管理同构的容器（`active === "companyExpenses"` 只表示
    // 在容器里，落在哪一页由 `companyExpenseView` 决定）。旧版本把它记在这个一级值下表示
    // 「费用统计」，那一页现在叫「公司费用管理」，是容器的一个子视图：读回时留在容器里
    // 并指名子视图，老用户升级后不会落回默认页。
    const legacyCompanyExpenses = value.active === "companyExpenses";
    // 票 03：发票台账管理已从财务组的二级视图迁入台账组容器（active === "companyExpenses" +
    // companyExpenseView === "invoices"）。历史持久值把发票记成 financialView === "invoices"，
    // 读回时改写成容器的一级值 + 二级视图，老用户升级后不会落回默认页或财务组。
    const legacyInvoices = value.active === "financial" && value.financialView === "invoices";
    // 票 02：借款还款管理已从一级页面迁入财务管理组的二级视图（financial + borrowing），
    // 历史持久值 active === "borrowing" 读回时改写成 financial + financialView='borrowing'。
    const legacyBorrowing = value.active === "borrowing";
    // 票 06 删掉的两个一级入口（active === payroll / active === dailyExpenses）读回时迁进
    // 公司台账组容器的公司费用管理子视图，老用户升级后不落回默认页。
    // 票 03：旧财务组的二级值 companyExpensePayments（票 04/05 年代的「公司费用付款管理」）
    // 读回时落到新的公司费用付款管理板块（financial + expensePayments）：那个年代的页签
    // 'payroll'（票 04）与 'payrollRecords'（票 05）都指工资付款登记，落新板块的工资登记付款页签；
    // 'daily' 或缺省落日常费用登记付款页签。台账组不再接收这个旧值。
    const legacyFinancialCompanyExpenses =
      value.active === "financial" && value.financialView === "companyExpensePayments";
    const legacyPayrollPage = value.active === "payroll";
    const legacyDailyExpensesPage = value.active === "dailyExpenses";
    const legacyLedgerExpensePages = legacyPayrollPage || legacyDailyExpensesPage;
    // 迁移后落在哪个页签：旧工资管理独立页落「工资管理」，旧日常费用管理独立页落「日常费用」。
    // 页签本身由 App 的 companyExpenseTab 状态持有。
    const legacyCompanyExpenseTab: "daily" | "payroll" | undefined = legacyLedgerExpensePages
      ? legacyDailyExpensesPage
        ? "daily"
        : "payroll"
      : undefined;
    // 票 01（公司费用付款管理）：旧快照把「工资记录」记在 companyExpenseTab === 'payrollRecords'
    // （台账组公司费用管理的第三页签）。该页签迁到新板块「公司费用付款管理」的工资页签，
    // 读回时改写成 financial + expensePayments + expensePaymentTab='payroll'；无权限时走正常回退。
    // 只认「最后确实停在公司费用管理」的快照：别的页面残留的 payrollRecords 不得把落点拽走。
    const legacyPayrollRecordsBoard =
      value.active === "companyExpenses" &&
      value.companyExpenseView === "companyExpensePayments" &&
      value.companyExpenseTab === "payrollRecords";
    // 新板块页签读回：只认白名单（daily | payroll），非法值丢弃，交给 App 按权限默认。
    const storedExpensePaymentTab = isExpensePaymentTab(value.expensePaymentTab)
      ? value.expensePaymentTab
      : undefined;
    // 票 04：客户退款管理与上下游退款管理合并成「退款管理」板块（financial + peerRefunds），
    // 两个旧二级值读回时改写成新板块并记住当时落在哪个页签。
    //
    // 修复轮：二级键只按导航快照定夺 —— 快照记了二级视图就以它为准（迁移与页签归属都跟着它），
    // 单独存的 `yunqiao-financial-view` 只在快照没有二级键、且最后位置确实停在财务组时兜底。
    // 这样别的页面残留的旧值既不会把落点迁成退款管理，也不会在它跟快照矛盾时改写页签。
    const snapshotFinancialView =
      typeof value.financialView === "string" ? value.financialView : undefined;
    const storedFinancialView =
      value.active === "financial" && snapshotFinancialView === undefined
        ? window.localStorage.getItem("yunqiao-financial-view")
        : null;
    const legacyRefundView =
      snapshotFinancialView === "supplierReturns"
        ? ("supplierReturns" as const)
        : snapshotFinancialView === "customerRefunds"
          ? ("customerRefunds" as const)
          : storedFinancialView === "supplierReturns"
            ? ("supplierReturns" as const)
            : storedFinancialView === "customerRefunds"
              ? ("customerRefunds" as const)
              : undefined;
    return {
      // 快照带了二级视图就原样返回（白名单在 isFinancialView 里收紧），页面初值据此整体恢复；
      // 只有快照没有二级键时，才由上面的旧值迁移决定落到哪一页。
      financialView: legacyRefundView
        ? ("peerRefunds" as const)
        : legacyBorrowing
          ? ("borrowing" as const)
          : legacyPayrollRecordsBoard || legacyFinancialCompanyExpenses
            ? ("expensePayments" as const)
            : isFinancialView(snapshotFinancialView)
              ? snapshotFinancialView
              : undefined,
      refundTab:
        legacyRefundView === "customerRefunds"
          ? ("customer" as const)
          : legacyRefundView === "supplierReturns"
            ? ("supplier" as const)
            : undefined,
      // 旧持久值只记了 active === "companyExpenses"（当时的「费用统计」），没有二级视图，
      // 这里补上默认子视图；新持久值带了二级视图就原样收敛保留，不覆盖用户当前所在子视图。
      companyExpenseView: legacyLedgerExpensePages
        ? "companyExpensePayments"
        : legacyCompanyExpenses || legacyInvoices || value.companyExpenseView !== undefined
          ? resolveCompanyExpenseView(legacyInvoices ? "invoices" : value.companyExpenseView)
          : undefined,
      // 票 06 的页签迁移提示；没有命中任何旧值时交给 App 的默认页签。
      // 票 01：命中旧「工资记录」页签的快照已迁到新板块，这里不再把台账组页签带过去。
      companyExpenseTab: legacyPayrollRecordsBoard ? undefined : legacyCompanyExpenseTab,
      // 票 01：公司费用付款管理的页签；旧「工资记录」快照迁到新板块的工资页签。
      expensePaymentTab: legacyPayrollRecordsBoard
        ? ("payroll" as const)
        : legacyFinancialCompanyExpenses
          ? value.companyExpenseTab === "payroll" || value.companyExpenseTab === "payrollRecords"
            ? ("payroll" as const)
            : ("daily" as const)
          : storedExpensePaymentTab,
      active:
        legacyPayrollRecordsBoard || legacyFinancialCompanyExpenses
          ? "financial"
          : legacyLedgerExpensePages || legacyInvoices
          ? "companyExpenses"
          : value.active === "clients" ||
        value.active === "inventory" ||
        value.active === "financial" ||
        value.active === "companyExpenses" ||
        value.active === "companyInfo" ||
        value.active === "users"
          ? value.active
          : legacyBorrowing
            ? "financial"
            : "dashboard",
      selectedId: typeof value.selectedId === "string" ? value.selectedId : "",
      inventoryView:
        typeof value.inventoryView === "string" &&
        (inventoryTabs.some(([key]) => key === value.inventoryView) ||
          value.inventoryView === "devices" ||
          value.inventoryView === "customerReturns" ||
          value.inventoryView === "supplierReturns" ||
          value.inventoryView === "drafts")
          ? value.inventoryView
          : "summary",
      recordTab:
        value.recordTab === "payment" ||
        value.recordTab === "cost" ||
        value.recordTab === "info"
          ? value.recordTab
          : "fee",
    } as {
      active:
        | "dashboard"
        | "clients"
        | "inventory"
        | "financial"
        | "companyExpenses"
        | "companyInfo"
        | "users";
      selectedId: string;
      recordTab: "fee" | "payment" | "cost" | "info";
      inventoryView: string;
      financialView?: FinancialView;
      companyExpenseView?: CompanyExpenseView;
      companyExpenseTab?: "daily" | "payroll";
      refundTab?: "customer" | "supplier";
      expensePaymentTab?: ExpensePaymentTab;
    };
  } catch {
    return fallback;
  }
}

/**
 * `useAppState` 的播种初值：等价于原先 AppContent 里 21 个集合 useState 的初始化函数。
 * 读的 localStorage 键、默认种子与归一化顺序与旧实现逐项一致（只在首次渲染执行一次）。
 */
export function readInitialCollections(): CollectionValues {
  const storedSuppliers = readStored("suppliers", seedSuppliers);
  return {
    clients: readStored("clients", seedClients),
    clientGroups: readStored("clientGroups", seedGroups),
    clientSubgroups: readStored("clientSubgroups", seedSubgroups),
    records: readStored("records", seedRecords).map((record) => ({
      ...record,
      attachments: normalizeAttachments(record.attachments),
    })),
    payments: readStored("payments", []).map((payment) => ({
      ...payment,
      attachments: normalizeAttachments(payment.attachments),
    })),
    costs: readStored("costs", []).map((cost) => ({
      ...cost,
      costType: cost.costType || cost.feeTypes?.[0],
      attachments: normalizeAttachments(cost.attachments),
    })),
    dailyExpenses: readStored("dailyExpenses", []).map((expense) => ({
      ...expense,
      attachments: normalizeAttachments(expense.attachments),
    })),
    companyInfoEntries: withoutCompanyInfoPasswords(readStored("companyInfoEntries", [])),
    customerInfos: readStored("customerInfos", []),
    permissionGroups: readStored("permissionGroups", seedPermissionGroups).map(migratePermissionGroup),
    feeTypes: sortTextValues(readStored("feeTypes", seedFeeTypes)),
    employees: sortTextValues(readStored("employees", seedEmployees)),
    costTypes: readStored("costTypes", seedCostTypes),
    dailyExpenseTypes: sortTextValues(readStored("dailyExpenseTypes", seedDailyExpenseTypes)),
    reimbursers: sortTextValues(readStored("reimbursers", seedReimbursers)),
    suppliers: sortTextValues(storedSuppliers.length ? storedSuppliers : seedSuppliers),
    supplierDetails: normalizeSupplierDetails(readStored("supplierDetails", {})),
    emailSchedule: readStored("emailSchedule", seedEmailSchedule),
    auditLogs: readStored("auditLogs", []),
    users: withoutUserPasswords(readStored("users", seedUsers)),
    regionCatalog: readRegionCatalog(),
  };
}
