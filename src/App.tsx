import { lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoiceTypes } from '../shared/invoice-ledger.mjs';
import { invoiceRequirement } from '../shared/invoice-model.mjs';
import { customerInfoOperator, feeRecordOperator } from './services/customerInfoOperator';
import { costInvoiceSupplierId } from './services/costInvoiceSupplier';
import { NavigationHistoryProvider, navigationRoute, useNavigationHistory, useNavigationSnapshot } from './hooks/useNavigationHistory';
import { DashboardPagination, Modal, ScrollableRecords } from "./components/Common";
import { AppSidebar } from "./components/AppSidebar";
import { inventoryTabs } from './inventoryNavigation';
import { InventorySearchPicker } from './components/PurchaseProductPicker';
import { DashboardFinanceSummary } from './components/DashboardFinanceSummary';
import { DashboardOperatingSummary } from './components/DashboardOperatingSummary';
import type { SettlementJump } from './components/SupplierSettlementDetails';
import { CustomerRefundManagement } from "./components/CustomerRefundManagement";
import { DeferredModule } from './components/DeferredModule';
import { BusinessInvoiceDetails, type BusinessInvoiceSource } from './components/BusinessInvoiceDetails';
import { inventoryPermissionHierarchy, inventoryPagePermission, scopedInventoryPermissions, upgradeInventoryPermissions } from '../shared/inventory-permissions.mjs';
import { fundsSections } from './types/funds';
import { supplierFinancialPermissions } from './types/financialPermissions';
import { PaymentAccountSelect, accountPaymentMethod } from './components/PaymentAccountSelect';
import { paymentInvoiceSources as findPaymentInvoiceSources } from './services/paymentInvoiceSources';
import { readPaymentRecovery } from './services/paymentRecovery';
import { clearCustomerReceiptRecovery, readCustomerReceiptRecovery, writeCustomerReceiptRecovery } from './services/customerReceiptRecovery';
import { fundsDecimalToMinor, fundsMinorToDecimal } from './services/fundsMoney';
import type { CustomerReceiptCommand } from './types/customerReceipt';
import type { FundsAccountsData, FundsSource } from './types/funds';
import { inventoryPermissions } from './types/inventory';
import { ClientsPage, ClientManagementPage, FeeDetailPage, PermissionManagementPage, ExpensesPage, RecordTabs, RecentClientsPanel, RecordPanel, RecordPanelHeader, CustomerDetailHeader, ClientListToolbar, PaymentRecordPanel, RecordSummary, FeeRecordTableHeader, FeeRecordRow, PaymentRecordRow, CostRecordRow, CustomerInfoRow } from "./components/ModulePages";
import { costPaymentSummary, costRemainingAmount, costPaymentStatus } from './costPaymentSummary';
import { CompanyInfoPanel } from "./components/CompanyInfoPanel";
import { DailyExpensePayment } from './components/DailyExpensePayment';
import { DailyExpenseTable } from './components/DailyExpenseTable';
import RecordFilter from './components/RecordFilter';
import { dailyExpenseRevision } from '../shared/daily-expense-model.mjs';
import { payrollPermissions } from './types/payroll';
import { ClientDirectory } from "./components/ClientDirectory";
import { ProfitAnalysisPanel } from "./components/ProfitAnalysisPanel";
import { UnpaidCostsPanel } from "./components/UnpaidCostsPanel";
import { CostRecordGroup } from "./components/ModulePages";
import { PermissionTree } from "./components/PermissionTree";
import { useServerSync } from "./hooks/useServerSync";
import { usePermissionModule } from "./hooks/usePermissionModule";
import { useClientModule } from "./hooks/useClientModule";
import { useClientOperations } from "./hooks/useClientOperations";
import { useFeeModule } from "./hooks/useFeeModule";
import { useFeeOperations } from "./hooks/useFeeOperations";
import { usePaymentModule } from "./hooks/usePaymentModule";
import { usePaymentOperations } from "./hooks/usePaymentOperations";
import { useCostModule } from "./hooks/useCostModule";
import { useCostOperations } from "./hooks/useCostOperations";
import { useDailyExpenseModule } from "./hooks/useDailyExpenseModule";
import { dailyExpenseCsv } from './services/dailyExpenseExport';
import { useDailyExpenseOperations } from "./hooks/useDailyExpenseOperations";
import { useRecordIndexes } from "./hooks/useRecordIndexes";
import { calculateCostProfit, calculateFeeSettlement } from "./services/feeSettlement";
import { useCustomerInfoModule } from "./hooks/useCustomerInfoModule";
import { usePagination } from "./hooks/usePagination";
import { permissionGroupSelection, updatePermissionSelection } from "./services/permissions";
import { withoutCompanyInfoPasswords, withPendingCompanyInfoPasswords, withoutUserPasswords, withPendingUserPasswords } from "./services/userCredentials";
import type { Role, RegionLevel, RegionCatalog, ClientGroup, ClientSubgroup, Client, Attachment, PendingAttachment, RecordItem, PaymentItem, CostItem, CompanyInfoEntry, DailyExpense, CustomerInfo, EmailFrequency, EmailSchedule, EmailServiceStatus, AuditAction, AuditLog, SupplierDetails, PermissionKey, PermissionGroup, User, StoredData } from "./types/domain";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Banknote,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDollarSign,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Filter,
  Mail,
  Paperclip,
  TrendingUp,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Trash2,
  UserRound,
  Users,
  X,
  Eye,
  EyeOff,
} from "lucide-react";

const FundsAccounts = lazy(() => import('./components/FundsAccounts').then(module => ({ default: module.FundsAccounts })));
const InvoiceLedger = lazy(() => import('./components/InvoiceLedger').then(module => ({ default: module.InvoiceLedger })));
const PayrollPanel = lazy(() => import('./components/PayrollPanel').then(module => ({ default: module.PayrollPanel })));
const InventoryPanel = lazy(() => import('./components/InventoryPanel').then(module => ({ default: module.InventoryPanel })));

const companyInfoExternalUrl = (value: string) => {
  const url = value.trim();
  if (!url) return "";
  return /^(https?:\/\/|mailto:|tel:)/i.test(url) ? url : `https://${url}`;
};

function normalizeAttachments(value: unknown): Attachment[] {
  let sourceValue = value;
  if (typeof sourceValue === "string") {
    try {
      const parsed = JSON.parse(sourceValue);
      sourceValue = parsed;
    } catch {
      sourceValue = [sourceValue];
    }
  }
  if (!Array.isArray(sourceValue)) return [];
  return sourceValue.flatMap((item, index) => {
    if (typeof item === "string") {
      const name = item.split("/").pop() || `附件${index + 1}`;
      const id = item.split("/").pop() || `legacy-attachment-${index}`;
      return [
        { id, name, mime: "", size: 0, url: normalizeAttachmentUrl(item, id) },
      ];
    }
    if (!item || typeof item !== "object") return [];
    const source = item as Record<string, unknown>;
    const rawId = String(source.id || source.filename || "").trim();
    const rawName = String(
      source.name || source.fileName || source.filename || "",
    ).trim();
    if (!rawId && !rawName) return [];
    const id = rawId || `legacy-attachment-${index}-${rawName}`;
    const name = rawName || id;
    const rawUrl = String(source.url || "").trim();
    const size = Number(source.size);
    return [
      {
        id,
        name,
        mime: String(source.mime || source.type || ""),
        size: Number.isFinite(size) ? size : 0,
        url: normalizeAttachmentUrl(rawUrl, id),
      },
    ];
  });
}

function normalizeAttachmentUrl(rawUrl: string, id: string) {
  if (rawUrl.startsWith("/uploads/")) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.pathname.startsWith("/uploads/"))
      return `${parsed.pathname}${parsed.search}`;
  } catch {
    // Invalid or legacy URLs fall back to the current site's upload route.
  }
  return `/uploads/${encodeURIComponent(id)}`;
}

const seedClients: Client[] = [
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
const seedGroups: ClientGroup[] = [
  { id: "g1", name: "重点客户" },
  { id: "g2", name: "常规客户" },
];
const seedSubgroups: ClientSubgroup[] = [
  { id: "sg1", groupId: "g1", name: "默认分类" },
  { id: "sg2", groupId: "g2", name: "默认分类" },
];
const defaultProvince = "内蒙古自治区";
const defaultCity = "鄂尔多斯市";
const defaultDistrict = "";
const defaultRegionCatalog: RegionCatalog = {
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
const REGION_CATALOG_STORAGE_KEY = "yunqiao-ledger-regions-v1";
function readRegionCatalog(): RegionCatalog {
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
function migrateClientLocation(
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
const seedRecords: RecordItem[] = [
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
const seedFeeTypes = ["维护费", "加速器", "X管家"];
const seedCostTypes = ["硬件成本", "施工费用", "辅料费用", "差旅报销"];
const seedSuppliers = ["供应商一", "供应商二", "供应商三"];
const seedEmployees = ["乔鹏珍", "王进"];
const seedDailyExpenseTypes = ["办公用品", "差旅费用", "业务招待"];
const seedReimbursers = ["陈思远", "周敏", "刘洋"];
const seedEmailSchedule: EmailSchedule = {
  enabled: false,
  frequency: "daily",
  sendTime: "09:00",
  weekDay: 1,
  monthDay: 1,
  recipients: [],
};
const weekDayOptions = [
  { value: 1, label: "周一" },
  { value: 2, label: "周二" },
  { value: 3, label: "周三" },
  { value: 4, label: "周四" },
  { value: 5, label: "周五" },
  { value: 6, label: "周六" },
  { value: 7, label: "周日" },
];
const monthDayOptions = Array.from({ length: 31 }, (_, index) => index + 1);
const seedUsers: User[] = [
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
const allPermissions: { key: PermissionKey; label: string }[] = [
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
  { key: "costSuppliers", label: "供应商管理" },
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
const clientManagementPermissions: PermissionKey[] = [
  "clientGroups",
  "clientProvince",
  "clientCity",
  "clientDistrict",
  "clientCreate",
  "clientEdit",
  "clientDelete",
  "recentClients",
];
const clientSubPermissions: PermissionKey[] = [...clientManagementPermissions];
const feeSubPermissions: PermissionKey[] = [
  "employees",
  "feeTypes",
  "feeCreate",
  "feeEdit",
  "feePayment",
  "feeDelete",
];
const feePermissions: PermissionKey[] = ["fee", ...feeSubPermissions];
const paymentSubPermissions: PermissionKey[] = [
  "paymentCreate",
  "paymentEdit",
  "paymentDelete",
];
const paymentPermissions: PermissionKey[] = [
  "payment",
  ...paymentSubPermissions,
];
const costSubPermissions: PermissionKey[] = [
  "costTypes",
  "costReimbursers",
  "costSuppliers",
  "costCreate",
  "costEdit",
  "costDelete",
];
const costPermissions: PermissionKey[] = ["cost", ...costSubPermissions];
const infoSubPermissions: PermissionKey[] = [
  "infoCreate",
  "infoEdit",
  "infoDelete",
];
const infoPermissions: PermissionKey[] = ["info", ...infoSubPermissions];
const companyExpenseSubPermissions: PermissionKey[] = [
  "dailyExpenses",
  "companyInfo",
];
const companyInfoSubPermissions: PermissionKey[] = [
  "companyInfoCreate",
  "companyInfoEdit",
  "companyInfoDelete",
  "companyInfoViewPassword",
];
const companyExpensePermissions: PermissionKey[] = [
  "companyExpenses",
  ...companyExpenseSubPermissions,
];
const dailyExpenseSubPermissions: PermissionKey[] = [
  "dailyExpenseTypes",
  "dailyExpenseReimbursers",
  "dailyExpenseCreate",
  "dailyExpenseEdit",
  "dailyExpenseDelete",
  "dailyExpensePay",
];
const dailyExpensePermissions: PermissionKey[] = [
  "dailyExpenses",
  ...dailyExpenseSubPermissions,
];
const seedPermissionGroups: PermissionGroup[] = [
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
    ],
  },
];
function migratePermissionGroup(group: PermissionGroup): PermissionGroup {
  const permissions = new Set<PermissionKey>(upgradeInventoryPermissions(group.permissions) as PermissionKey[]);
  // Legacy退货权限同时覆盖客户退货和供应商退货，避免升级后旧角色失去访问权限。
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
  return permissions.size === group.permissions.length
    ? group
    : { ...group, permissions: [...permissions] };
}

const STORAGE_KEY = "yunqiao-ledger-db-v1";
const SESSION_STORAGE_KEY = "yunqiao-ledger-session-v1";
const SESSION_ACTIVITY_STORAGE_KEY = "yunqiao-ledger-session-activity-v1";
const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const NAVIGATION_STORAGE_KEY = "yunqiao-ledger-navigation-v1";
function readStored<T extends keyof StoredData>(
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
function normalizeSupplierDetails(value: unknown): SupplierDetails {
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
function readSession(): User | null {
  return null;
}

function readNavigationState() {
  const fallback = {
    active: "dashboard" as const,
    selectedId: "",
    recordTab: "fee" as const,
    inventoryView: "summary",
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
        }>)
      : {};
    return {
      active:
        value.active === "clients" ||
        value.active === "inventory" ||
        value.active === "financial" ||
        value.active === "companyExpenses" ||
        value.active === "dailyExpenses" ||
        value.active === "companyInfo" || value.active === 'payroll' ||
        value.active === "users"
          ? value.active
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
        | "dailyExpenses"
        | "companyInfo" | 'payroll'
        | "users";
      selectedId: string;
      recordTab: "fee" | "payment" | "cost" | "info";
      inventoryView: string;
    };
  } catch {
    return fallback;
  }
}

const localDateKey = (value = new Date()) => {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}${month}${day}`;
};

const makeDocId = (_date: string, records: RecordItem[]) => {
  // Document IDs are issued from the current local date and are immutable after creation.
  const prefix = localDateKey();
  const next =
    records
      .filter((record) => record.docId?.startsWith(prefix))
      .reduce(
        (max, record) =>
          Math.max(max, Number(String(record.docId).slice(prefix.length)) || 0),
        0,
      ) + 1;
  return `${prefix}${String(next).padStart(4, "0")}`;
};

const makeDailyExpenseDocId = (_date: string, expenses: DailyExpense[]) => {
  // Issue the ID once from today's local date; the expense date is independent.
  const prefix = localDateKey();
  const next =
    expenses
      .filter((expense) => expense.docId?.startsWith(prefix))
      .reduce(
        (max, expense) =>
          Math.max(max, Number(expense.docId.slice(-4)) || 4999),
        4999,
      ) + 1;
  return `${prefix}${String(Math.max(5000, next)).padStart(4, "0")}`;
};

const toLocalDateTimeInputValue = (value: string | Date = new Date()) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
};

const normalizeLoginIdentifier = (value: string) =>
  value.trim().toLowerCase().replace(/\s+/g, "");
const isPasswordValid = (value: string) => {
  const types = [
    /[a-z]/.test(value),
    /[A-Z]/.test(value),
    /\d/.test(value),
    /[^A-Za-z0-9\s]/.test(value),
  ].filter(Boolean).length;
  return value.length >= 8 && types >= 3;
};
const money = (n: number) =>
  "¥" +
  n.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const MAX_ATTACHMENT_SIZE = 100 * 1024 * 1024;
const MAX_ATTACHMENTS_TOTAL_SIZE = 200 * 1024 * 1024;
const attachmentAccept = "image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt";
const formatFileSize = (size: number) =>
  size < 1024 * 1024
    ? `${Math.max(1, Math.round(size / 1024))} KB`
    : `${(size / 1024 / 1024).toFixed(1)} MB`;
const isSupportedAttachment = (file: File) => {
  const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
  return (
    file.type.startsWith("image/") ||
    [".pdf", ".doc", ".docx", ".xls", ".xlsx", ".txt"].includes(extension)
  );
};
const readFileAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("FILE_READ_FAILED"));
    reader.readAsDataURL(file);
  });
const dispatchAuthExpired = () => {
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event("xinke-auth-expired"));
};
const apiFetch = (input: RequestInfo | URL, init: RequestInit = {}) =>
  fetch(input, { ...init, credentials: "include" }).then((response) => {
    if (response.status === 401) dispatchAuthExpired();
    return response;
  });
const uploadAttachment = async (
  file: File,
  onProgress?: (progress: number) => void,
): Promise<Attachment> => {
  const dataUrl = await readFileAsDataUrl(file);
  onProgress?.(5);
  return await new Promise<Attachment>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/api/uploads");
    request.withCredentials = true;
    request.setRequestHeader("content-type", "application/json");
    request.upload.onprogress = (event) => {
      if (event.lengthComputable)
        onProgress?.(
          Math.min(
            99,
            Math.max(5, Math.round((event.loaded / event.total) * 100)),
          ),
        );
    };
    request.onerror = () => reject(new Error("UPLOAD_FAILED"));
    request.onabort = () => reject(new Error("UPLOAD_ABORTED"));
    request.onload = () => {
      let result: { attachment?: Attachment; error?: string } = {};
      try {
        result = JSON.parse(request.responseText || "{}");
      } catch {
        /* handled by response check */
      }
      if (request.status === 401) dispatchAuthExpired();
      if (request.status < 200 || request.status >= 300 || !result.attachment) {
        reject(
          new Error(
            request.status === 401
              ? "登录已过期，请重新登录"
              : result.error || "UPLOAD_FAILED",
          ),
        );
        return;
      }
      onProgress?.(100);
      resolve(result.attachment);
    };
    request.send(JSON.stringify({ name: file.name, mime: file.type, dataUrl }));
  });
};
const formatClientCreatedAt = (value: string) => {
  if (!value) return "未知";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const datePart = date
    .toLocaleDateString("zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
    .replace(/\//g, "-");
  const timePart = /T\d{2}:\d{2}/.test(value)
    ? date.toLocaleTimeString("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "00:00";
  return `${datePart} ${timePart}`;
};
const customerNameLength = (client: Client) =>
  Array.from(client.company || client.name || "").length;
const sortClientsByNameLength = (items: Client[]) =>
  [...items].sort((a, b) => {
    const lengthDifference = customerNameLength(a) - customerNameLength(b);
    return (
      lengthDifference ||
      (a.company || a.name).localeCompare(b.company || b.name, "zh-CN")
    );
  });
const compareTextLength = (left: string, right: string) => {
  const lengthDifference =
    Array.from(left.trim()).length - Array.from(right.trim()).length;
  return lengthDifference || left.localeCompare(right, "zh-CN");
};
const sortTextValues = (items: string[]) => [...items].sort(compareTextLength);
const monthsBetween = (start: string, end: string) => {
  if (!start || !end) return 0;
  const s = new Date(start),
    e = new Date(end);
  if (e < s) return 0;
  return (
    (e.getFullYear() - s.getFullYear()) * 12 + e.getMonth() - s.getMonth() + 1
  );
};

function AttachmentPanel({
  note,
  inputRef,
  savedAttachments,
  pendingAttachments,
  onChange,
  onRemoveSaved,
  onRemovePending,
}: {
  note: string;
  inputRef: React.RefObject<HTMLInputElement | null>;
  savedAttachments: Attachment[];
  pendingAttachments: PendingAttachment[];
  onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onRemoveSaved: (attachment: Attachment) => void;
  onRemovePending: (id: string) => void;
}) {
  return (
    <div className="record-attachments full">
      <div className="record-attachments-head">
        <div>
          <strong>附件</strong>
          <small>{note}</small>
        </div>
        <button
          type="button"
          className="secondary-btn"
          onClick={() => inputRef.current?.click()}
        >
          <Paperclip size={15} />
          添加附件
        </button>
        <input
          ref={inputRef}
          type="file"
          hidden
          multiple
          accept={attachmentAccept}
          onChange={onChange}
        />
      </div>
      <div className="attachment-list" aria-live="polite">
        {savedAttachments.map((attachment) => (
          <div className="attachment-item" key={attachment.id}>
            <a
              href={attachment.url}
              target="_blank"
              rel="noreferrer"
              title={`在线预览 ${attachment.name}`}
            >
              {attachment.name}
            </a>
            <span>{formatFileSize(attachment.size)}</span>
            <button
              type="button"
              className="icon-btn danger"
              onClick={() => onRemoveSaved(attachment)}
              aria-label={`删除附件${attachment.name}`}
              title={`删除附件${attachment.name}`}
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
        {pendingAttachments.map((attachment) => (
          <div
            className="attachment-item attachment-pending"
            key={attachment.id}
          >
            <a
              href={attachment.previewUrl}
              target="_blank"
              rel="noreferrer"
              title={`预览 ${attachment.name}`}
            >
              {attachment.name}
            </a>
            <div className="attachment-upload-status">
              <span>
                {attachment.status === "error"
                  ? `上传失败：${attachment.error || "请移除后重试"}`
                  : `正在上传 ${attachment.progress}%`}{" "}
                · {formatFileSize(attachment.size)}
              </span>
              {attachment.status === "uploading" && (
                <progress
                  max="100"
                  value={attachment.progress}
                  aria-label={`上传${attachment.name}`}
                />
              )}
            </div>
            <button
              type="button"
              className="icon-btn danger"
              onClick={() => onRemovePending(attachment.id)}
              aria-label={`删除附件${attachment.name}`}
              title={`删除附件${attachment.name}`}
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
        {!savedAttachments.length && !pendingAttachments.length && (
          <span className="attachment-empty">尚未添加凭证附件</span>
        )}
      </div>
    </div>
  );
}

function RegionManagerModal({
  manager,
  items,
  regionCatalog,
  regionLevelLabels,
  regionName,
  editingRegionName,
  canManage,
  onClose,
  onParentChange,
  onNameChange,
  onEdit,
  onRemove,
  onSave,
}: {
  manager: { level: RegionLevel; province: string; city: string };
  items: string[];
  regionCatalog: RegionCatalog;
  regionLevelLabels: Record<RegionLevel, string>;
  regionName: string;
  editingRegionName: string | null;
  canManage: boolean;
  onClose: () => void;
  onParentChange: (field: "province" | "city", value: string) => void;
  onNameChange: (value: string) => void;
  onEdit: (name: string) => void;
  onRemove: (name: string) => void;
  onSave: () => void;
}) {
  const provinces = sortTextValues(Object.keys(regionCatalog));
  const cities = sortTextValues(
    Object.keys(regionCatalog[manager.province] || {}),
  );
  const sortedItems = sortTextValues(items);
  return (
    <Modal
      title={`${regionLevelLabels[manager.level]}管理`}
      onClose={onClose}
      className="region-manager-modal"
    >
      <div className="region-manager-context">
        <strong>独立管理{regionLevelLabels[manager.level]}分类</strong>
        <span>新增或修改后会同步到筛选和客户资料。</span>
      </div>
      {manager.level !== "province" && (
        <label className="region-manager-parent">
          所属省份/直辖市
          <select
            value={manager.province}
            onChange={(event) => onParentChange("province", event.target.value)}
            disabled={!canManage}
          >
            {provinces.map((province) => (
              <option key={province} value={province}>
                {province}
              </option>
            ))}
          </select>
        </label>
      )}
      {manager.level === "district" && (
        <label className="region-manager-parent">
          所属地市
          <select
            value={manager.city}
            onChange={(event) => onParentChange("city", event.target.value)}
            disabled={!canManage}
          >
            {cities.map((city) => (
              <option key={city} value={city}>
                {city}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="region-manager-list">
        {sortedItems.map((item) => (
          <div className="region-manager-row" key={item}>
            <strong>{item}</strong>
            <div className="region-manager-actions">
              <button
                className="icon-btn"
                onClick={() => onEdit(item)}
                disabled={!canManage}
                aria-label={`编辑${item}`}
                title={`编辑${item}`}
              >
                <Edit3 size={15} />
              </button>
              <button
                className="icon-btn danger"
                onClick={() => onRemove(item)}
                disabled={!canManage}
                aria-label={`删除${item}`}
                title={`删除${item}`}
              >
                <Trash2 size={15} />
              </button>
            </div>
          </div>
        ))}
        {!items.length && <div className="empty">暂无分类，请先添加</div>}
      </div>
      <div className="region-manager-add">
        <input
          value={regionName}
          onChange={(event) => onNameChange(event.target.value)}
          disabled={!canManage}
          placeholder={
            editingRegionName
              ? `修改${regionLevelLabels[manager.level]}名称`
              : `新增${regionLevelLabels[manager.level]}名称`
          }
        />
        <button
          className="secondary-btn"
          onClick={onSave}
          disabled={!canManage}
        >
          {editingRegionName ? <Check size={15} /> : <Plus size={15} />}
          {editingRegionName ? "保存修改" : "添加分类"}
        </button>
      </div>
      <div className="modal-actions">
        <button className="primary-btn" onClick={onClose}>
          <Check size={16} />
          完成
        </button>
      </div>
    </Modal>
  );
}

export default function App() {
  return <NavigationHistoryProvider><AppContent /></NavigationHistoryProvider>;
}

function AppContent() {
  const pageHistory = useNavigationHistory();
  const navigation = readNavigationState();
  const [session, setSession] = useState<User | null>(readSession);
  const [login, setLogin] = useState({ identifier: "", password: "" });
  const [loginPasswordVisible, setLoginPasswordVisible] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [authChecking, setAuthChecking] = useState(true);
  const [clients, setClients] = useState<Client[]>(() =>
    readStored("clients", seedClients),
  );
  const [regionCatalog, setRegionCatalog] =
    useState<RegionCatalog>(readRegionCatalog);
  const [clientGroups, setClientGroups] = useState<ClientGroup[]>(() =>
    readStored("clientGroups", seedGroups),
  );
  const [clientSubgroups, setClientSubgroups] = useState<ClientSubgroup[]>(() =>
    readStored("clientSubgroups", seedSubgroups),
  );
  const [records, setRecords] = useState<RecordItem[]>(() =>
    readStored("records", seedRecords).map((record) => ({
      ...record,
      attachments: normalizeAttachments(record.attachments),
    })),
  );
  const [payments, setPayments] = useState<PaymentItem[]>(() =>
    readStored("payments", []).map((payment) => ({
      ...payment,
      attachments: normalizeAttachments(payment.attachments),
    })),
  );
  const [costs, setCosts] = useState<CostItem[]>(() =>
    readStored("costs", []).map((cost) => ({
      ...cost,
      costType: cost.costType || cost.feeTypes?.[0],
      attachments: normalizeAttachments(cost.attachments),
    })),
  );
  const [dailyExpenses, setDailyExpenses] = useState<DailyExpense[]>(() =>
    readStored("dailyExpenses", []).map((expense) => ({
      ...expense,
      attachments: normalizeAttachments(expense.attachments),
    })),
  );
  const [companyInfoEntries, setCompanyInfoEntries] = useState<CompanyInfoEntry[]>(() => withoutCompanyInfoPasswords(readStored("companyInfoEntries", [])));
  const pendingCompanyInfoPasswords = useRef(new Map<string, string>());
  const [revealedCompanyInfoPasswords, setRevealedCompanyInfoPasswords] = useState<Record<string, string>>({});
  const [companyInfoSearch, setCompanyInfoSearch] = useState("");
  const [companyInfoModalOpen, setCompanyInfoModalOpen] = useState(false);
  const [editingCompanyInfoId, setEditingCompanyInfoId] = useState<string | null>(null);
  const [companyInfoForm, setCompanyInfoForm] = useState({ name: "", username: "", password: "", url: "", note: "" });
  const [companyInfoPasswordConfirm, setCompanyInfoPasswordConfirm] = useState("");
  const [customerInfos, setCustomerInfos] = useState<CustomerInfo[]>(() =>
    readStored("customerInfos", []),
  );
  const [permissionGroups, setPermissionGroups] = useState<PermissionGroup[]>(
    () =>
      readStored("permissionGroups", seedPermissionGroups).map(
        migratePermissionGroup,
      ),
  );
  const [feeTypes, setFeeTypes] = useState<string[]>(() =>
    sortTextValues(readStored("feeTypes", seedFeeTypes)),
  );
  const [employees, setEmployees] = useState<string[]>(() =>
    sortTextValues(readStored("employees", seedEmployees)),
  );
  const [costTypes, setCostTypes] = useState<string[]>(() =>
    readStored("costTypes", seedCostTypes),
  );
  const [dailyExpenseTypes, setDailyExpenseTypes] = useState<string[]>(() =>
    sortTextValues(readStored("dailyExpenseTypes", seedDailyExpenseTypes)),
  );
  const [reimbursers, setReimbursers] = useState<string[]>(() =>
    sortTextValues(readStored("reimbursers", seedReimbursers)),
  );
  const [suppliers, setSuppliers] = useState<string[]>(() => {
    const stored = readStored("suppliers", seedSuppliers);
    return sortTextValues(stored.length ? stored : seedSuppliers);
  });
  const [supplierDetails, setSupplierDetails] = useState<SupplierDetails>(() =>
    normalizeSupplierDetails(readStored("supplierDetails", {})),
  );
  const [emailSchedule, setEmailSchedule] = useState<EmailSchedule>(() =>
    readStored("emailSchedule", seedEmailSchedule),
  );
  const [emailRecipientsInput, setEmailRecipientsInput] = useState(() =>
    readStored("emailSchedule", seedEmailSchedule).recipients.join(", "),
  );
  const [emailServiceStatus, setEmailServiceStatus] =
    useState<EmailServiceStatus>({ configured: false, from: null });
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>(() =>
    readStored("auditLogs", []),
  );
  const [users, setUsers] = useState<User[]>(() =>
    withoutUserPasswords(readStored("users", seedUsers)),
  );
  const pendingUserPasswords = useRef(new Map<string, string>());
  const [credentialRevision, setCredentialRevision] = useState(0);
  const recordAttachmentInput = useRef<HTMLInputElement | null>(null);
  const recordDateInput = useRef<HTMLInputElement | null>(null);
  const recordPaymentDateInput = useRef<HTMLInputElement | null>(null);
  const paymentAttachmentInput = useRef<HTMLInputElement | null>(null);
  const costAttachmentInput = useRef<HTMLInputElement | null>(null);
  const dailyExpenseAttachmentInput = useRef<HTMLInputElement | null>(null);
  const recordNewUploadIds = useRef<Set<string>>(new Set());
  const paymentNewUploadIds = useRef<Set<string>>(new Set());
  const paymentDraftId = useRef<string | null>(null);
  const paymentSaveRunning = useRef(false);
  const paymentSaveUnconfirmed = useRef(false);
  const receiptPending = useRef<CustomerReceiptCommand | null>(null);
  const legacyPaymentPending = useRef(false);
  const [receiptRecoveryPending, setReceiptRecoveryPending] = useState(false);
  const [receiptAccounts, setReceiptAccounts] = useState<FundsAccountsData | null>(null);
  const [costAccountId, setCostAccountId] = useState('');
  const costSaveRequest = useRef<import('./types/costPayment').CostPaymentCommand | null>(null);
  const [receiptAccountError, setReceiptAccountError] = useState('');
  const [receiptAccountRevision, setReceiptAccountRevision] = useState(0);
  const [receiptSplits, setReceiptSplits] = useState([{ accountId: '', amount: '' }]);
  const costNewUploadIds = useRef<Set<string>>(new Set());
  const dailyExpenseNewUploadIds = useRef<Set<string>>(new Set());
  const attachmentUploadGeneration = useRef(0);
  const [active, setActive] = useState<
    "dashboard" | "clients" | "inventory" | "financial" | "companyExpenses" | "dailyExpenses" | "companyInfo" | "payroll" | "users"
  >(navigation.active);
  const [dashboardSettlementJump, setDashboardSettlementJump] = useState<SettlementJump | null>(null);
  const [dashboardUnknownCostFilter, setDashboardUnknownCostFilter] = useState<{ start: string; end: string; metric?: 'total' | 'paid' | 'unpaid' } | null>(null);
  const [financialView, setFinancialView] = useState<'funds' | 'invoices' | 'approvals' | 'profit' | 'suppliers' | 'supplierPurchases' | 'supplierReturns' | 'customerPayments' | 'reminders' | 'customerRefunds'>(() => {
    try { const stored = localStorage.getItem('yunqiao-financial-view'); return stored === 'approvals' ? 'funds' : stored === 'funds' || stored === 'invoices' || stored === 'customerRefunds' || stored === 'customerPayments' || stored === 'profit' || stored === 'reminders' || stored === 'supplierPurchases' || stored === 'supplierReturns' ? stored : 'suppliers'; } catch { return 'suppliers'; }
  });
  useEffect(() => { try { localStorage.setItem('yunqiao-financial-view', financialView); } catch { /* Storage may be unavailable. */ } }, [financialView]);
  const [clientsExpanded, setClientsExpanded] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<string[]>([]);
  const [expandedSubgroups, setExpandedSubgroups] = useState<string[]>([]);
  const [directoryCollapsedGroups, setDirectoryCollapsedGroups] = useState<
    string[]
  >(() => readStored("clientGroups", seedGroups).map((group) => group.id));
  const [directoryCollapsedSubgroups, setDirectoryCollapsedSubgroups] =
    useState<string[]>(() =>
      readStored("clientSubgroups", seedSubgroups).map(
        (subgroup) => subgroup.id,
      ),
    );
  const [expandedRegionLevels, setExpandedRegionLevels] = useState<string[]>(
    [],
  );
  const previousClientsExpanded = useRef(clientsExpanded);
  const [selectedId, setSelectedId] = useState(navigation.selectedId);
  const [profitDetailScope, setProfitDetailScope] = useState<{ clientId: string; docId: string; costId?: string } | null>(null);
  useEffect(() => {
    if (profitDetailScope && (selectedId !== profitDetailScope.clientId || active !== "clients")) {
      setProfitDetailScope(null);
    }
  }, [selectedId, active, profitDetailScope]);
  const [search, setSearch] = useState("");
  const [feeRecordSearch, setFeeRecordSearch] = useState("");
  const [regionFilters, setRegionFilters] = useState({
    province: "",
    city: "",
    district: "",
    customerTypeId: "",
  });
  const [clientModal, setClientModal] = useState<Client | "new" | null>(null);
  const [regionManager, setRegionManager] = useState<{
    level: RegionLevel;
    province: string;
    city: string;
  } | null>(null);
  const [regionName, setRegionName] = useState("");
  const [editingRegionName, setEditingRegionName] = useState<string | null>(
    null,
  );
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [feeTypeModalOpen, setFeeTypeModalOpen] = useState(false);
  const [employeeModalOpen, setEmployeeModalOpen] = useState(false);
  const [costTypeModalOpen, setCostTypeModalOpen] = useState(false);
  const [supplierModalOpen, setSupplierModalOpen] = useState(false);
  const [supplierManagerSearch, setSupplierManagerSearch] = useState('');
  const [supplierManagerPage, setSupplierManagerPage] = useState(1);
  const [supplierManagerPageSize, setSupplierManagerPageSize] = useState(10);
  const [recordModal, setRecordModal] = useState<RecordItem | "new" | null>(
    null,
  );
  const [paymentModal, setPaymentModal] = useState(false);
  useEffect(() => {
    paymentSaveUnconfirmed.current = false;
    receiptPending.current = null;
    legacyPaymentPending.current = false;
    setReceiptRecoveryPending(false);
    setReceiptAccounts(null);
    paymentDraftId.current = null;
    setPaymentModal(false);
  }, [session?.id]);
  const [editingPaymentId, setEditingPaymentId] = useState<string | null>(null);
  const [recordTab, setRecordTab] = useState<
    "fee" | "payment" | "cost" | "info"
  >(navigation.recordTab);
  const [customerInfoModal, setCustomerInfoModal] = useState(false);
  const [editingCustomerInfoId, setEditingCustomerInfoId] = useState<
    string | null
  >(null);
  const [userModal, setUserModal] = useState<"new" | User | null>(null);
  const [passwordModal, setPasswordModal] = useState(false);
  const [mustChangeOnFirstLogin, setMustChangeOnFirstLogin] = useState(true);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [accountMenuPinned, setAccountMenuPinned] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [permissionGroupModal, setPermissionGroupModal] = useState(false);
  const [permissionRolesCollapsed, setPermissionRolesCollapsed] =
    useState(false);
  const [permissionAddRoleCollapsed, setPermissionAddRoleCollapsed] =
    useState(false);
  const [permissionChecksCollapsed, setPermissionChecksCollapsed] =
    useState(false);
  const [permissionSaveConfirmOpen, setPermissionSaveConfirmOpen] =
    useState(false);
  const [usersSectionCollapsed, setUsersSectionCollapsed] = useState(true);
  const [emailScheduleCollapsed, setEmailScheduleCollapsed] = useState(true);
  const [auditLogCollapsed, setAuditLogCollapsed] = useState(false);
  const [auditPageSize, setAuditPageSize] = useState(10);
  const [auditPage, setAuditPage] = useState(1);
  const [auditSearch, setAuditSearch] = useState("");
  const [recentClientsCollapsed, setRecentClientsCollapsed] = useState(true);
  const [clientDirectoryCollapsed, setClientDirectoryCollapsed] = useState(true);
  const [remindersCollapsed, setRemindersCollapsed] = useState(false);
  const [profitAnalysisCollapsed, setProfitAnalysisCollapsed] = useState(false);
  const [profitSearch, setProfitSearch] = useState("");
  const [profitArrearsOnly, setProfitArrearsOnly] = useState(false);
  const [profitZeroCostOnly, setProfitZeroCostOnly] = useState(false);
  const [profitFilters, setProfitFilters] = useState({
    startDate: "",
    endDate: "",
    employee: "",
    customerTypeId: "",
    feeType: "",
  });
  const [profitAnalysisPageSize, setProfitAnalysisPageSize] = useState(10);
  const [profitAnalysisPage, setProfitAnalysisPage] = useState(1);
  const [recentClientsPageSize, setRecentClientsPageSize] = useState(10);
  const [recentClientsPage, setRecentClientsPage] = useState(1);
  const [remindersPageSize, setRemindersPageSize] = useState(10);
  const [remindersPage, setRemindersPage] = useState(1);
  const [clientPageSize, setClientPageSize] = useState(10);
  const [clientPage, setClientPage] = useState(1);
  const [detailFeePageSize, setDetailFeePageSize] = useState(10);
  const [detailFeePage, setDetailFeePage] = useState(1);
  const [detailPaymentPageSize, setDetailPaymentPageSize] = useState(10);
  const [detailPaymentPage, setDetailPaymentPage] = useState(1);
  const [detailCostPageSize, setDetailCostPageSize] = useState(10);
  const [detailCostPage, setDetailCostPage] = useState(1);
  const [detailInfoPageSize, setDetailInfoPageSize] = useState(10);
  const [detailInfoPage, setDetailInfoPage] = useState(1);
  const [arrearsCollapsed, setArrearsCollapsed] = useState(true);
  const [formClient, setFormClient] = useState({
    name: "",
    company: "",
    phone: "",
    email: "",
    startDate: "",
    endDate: "",
    province: defaultProvince,
    city: defaultCity,
    district: defaultDistrict,
    customerTypeId: "g1",
    groupId: "g1",
    subgroupId: "",
  });
  const [groupName, setGroupName] = useState("");
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [subgroupName, setSubgroupName] = useState("");
  const [subgroupParentId, setSubgroupParentId] = useState<string | null>(null);
  const [editingSubgroupId, setEditingSubgroupId] = useState<string | null>(
    null,
  );
  const [feeTypeName, setFeeTypeName] = useState("");
  const [editingFeeType, setEditingFeeType] = useState<string | null>(null);
  const [employeeName, setEmployeeName] = useState("");
  const [editingEmployee, setEditingEmployee] = useState<string | null>(null);
  const [costTypeName, setCostTypeName] = useState("");
  const [editingCostType, setEditingCostType] = useState<string | null>(null);
  const [supplierName, setSupplierName] = useState("");
  const [supplierContact, setSupplierContact] = useState("");
  const [supplierPhone, setSupplierPhone] = useState("");
  const [editingSupplier, setEditingSupplier] = useState<string | null>(null);
  const [formRecord, setFormRecord] = useState({
    invoiceStatus: "notRequired" as string,
    start: "",
    end: "",
    recordDate: toLocalDateTimeInputValue().slice(0, 10),
    fee: "0",
    paid: "0",
    paymentDate: toLocalDateTimeInputValue().slice(0, 10),
    method: "",
    feeType: "",
    employee: "",
    projectName: "",
    note: "",
  });
  const [pendingAttachments, setPendingAttachments] = useState<
    PendingAttachment[]
  >([]);
  const [savedAttachments, setSavedAttachments] = useState<Attachment[]>([]);
  const [attachmentsToDelete, setAttachmentsToDelete] = useState<Attachment[]>(
    [],
  );
  const [recordSaving, setRecordSaving] = useState(false);
  const [formPayment, setFormPayment] = useState({
    docId: "",
    paymentDate: toLocalDateTimeInputValue().slice(0, 10),
    expectedPaymentDate: "",
    method: "",
    amount: "",
    note: "",
  });
  const [pendingPaymentAttachments, setPendingPaymentAttachments] = useState<
    PendingAttachment[]
  >([]);
  const [savedPaymentAttachments, setSavedPaymentAttachments] = useState<
    Attachment[]
  >([]);
  const [paymentAttachmentsToDelete, setPaymentAttachmentsToDelete] = useState<
    Attachment[]
  >([]);
  const [paymentSaving, setPaymentSaving] = useState(false);
  const [paymentError, setPaymentError] = useState('');
  const [costModal, setCostModal] = useState<CostItem | "new" | null>(null);
  const [directCostPaymentId, setDirectCostPaymentId] = useState<string | null>(null);
  const rejectedCostPayment = costModal && costModal !== 'new'
    ? costModal.paymentRecords?.find(payment => payment.paymentReview?.status === 'rejected') : undefined;
  const [businessInvoiceSource, setBusinessInvoiceSource] = useState<BusinessInvoiceSource | null>(null);
  const [paymentInvoiceSources, setPaymentInvoiceSources] = useState<RecordItem[] | null>(null);
  const [invoiceSuppliers, setInvoiceSuppliers] = useState<{ id: string; name: string; archived: boolean }[]>([]);
  useEffect(() => {
    if (!costModal) return;
    let active = true;
    setInvoiceSuppliers([]);
    apiFetch('/api/customer-invoice-suppliers')
      .then(response => {
        if (!response.ok) throw new Error('无法加载收票供应商');
        return response.json();
      })
      .then(items => { if (active) setInvoiceSuppliers(items); })
      .catch(() => { if (active) notify('无法加载收票供应商，请关闭后重试'); });
    return () => { active = false; };
  }, [costModal]);
  const [formCost, setFormCost] = useState({
    invoiceStatus: "unknown" as string,
    invoiceSupplierId: "",
    docId: "",
    supplier: "",
    reimburser: "",
    costType: "",
    amount: "",
    paymentStatus: "unpaid" as "paid" | "unpaid" | "",
    note: "",
    createdAt: "",
  });
  const [pendingCostAttachments, setPendingCostAttachments] = useState<
    PendingAttachment[]
  >([]);
  const [savedCostAttachments, setSavedCostAttachments] = useState<
    Attachment[]
  >([]);
  const [costAttachmentsToDelete, setCostAttachmentsToDelete] = useState<
    Attachment[]
  >([]);
  const [costSaving, setCostSaving] = useState(false);
  const [dailyExpenseModal, setDailyExpenseModal] = useState<
    DailyExpense | "new" | null
  >(null);
  const [formDailyExpense, setFormDailyExpense] = useState({
    docId: "",
    recordDate: toLocalDateTimeInputValue().slice(0, 10),
    expenseType: "",
    reimburser: "",
    amount: "",
    note: "",
    accountId: "",
    method: "",
  });
  const dailyExpenseRequest = useRef<{ signature: string; operationId: string } | null>(null);
  const [pendingDailyExpenseAttachments, setPendingDailyExpenseAttachments] =
    useState<PendingAttachment[]>([]);
  const [savedDailyExpenseAttachments, setSavedDailyExpenseAttachments] =
    useState<Attachment[]>([]);
  const [dailyExpenseAttachmentsToDelete, setDailyExpenseAttachmentsToDelete] =
    useState<Attachment[]>([]);
  const [dailyExpenseSaving, setDailyExpenseSaving] = useState(false);
  const [dailyExpensePayment, setDailyExpensePayment] = useState<DailyExpense | null>(null);
  const [dailyExpenseTypeName, setDailyExpenseTypeName] = useState("");
  const [editingDailyExpenseType, setEditingDailyExpenseType] = useState<
    string | null
  >(null);
  const [dailyExpenseTypeManagerOpen, setDailyExpenseTypeManagerOpen] =
    useState(false);
  const [reimburserName, setReimburserName] = useState("");
  const [editingReimburser, setEditingReimburser] = useState<string | null>(
    null,
  );
  const [reimburserManagerOpen, setReimburserManagerOpen] = useState(false);
  const [reimburserManagerScope, setReimburserManagerScope] = useState<
    "daily" | "cost"
  >("daily");
  const [companyExpenseFilters, setCompanyExpenseFilters] = useState({
    startDate: "",
    endDate: "",
    expenseType: "",
    reimburser: "",
  });
  const [dashboardDateRange, setDashboardDateRange] = useState(() => {
    return { start: "", end: "" };
  });
  const [dashboardFilterOpen, setDashboardFilterOpen] = useState(false);
  const [companyExpenseSearch, setCompanyExpenseSearch] = useState("");
  const [companyExpenseDateDescending, setCompanyExpenseDateDescending] =
    useState(true);
  const [companyExpenseCollapsed, setCompanyExpenseCollapsed] = useState(true);
  const [companyExpensesExpanded, setCompanyExpensesExpanded] = useState(false);
  const [companyExpensePageSize, setCompanyExpensePageSize] = useState(10);
  const [companyExpensePage, setCompanyExpensePage] = useState(1);
  const [dailyExpensePageSize, setDailyExpensePageSize] = useState(10);
  const [dailyExpensePage, setDailyExpensePage] = useState(1);
  const [companyInfoPageSize, setCompanyInfoPageSize] = useState(10);
  const [companyInfoPage, setCompanyInfoPage] = useState(1);
  const [dailyExpenseSearch, setDailyExpenseSearch] = useState("");
  const [dailyExpenseFilters, setDailyExpenseFilters] = useState({ startDate: '', endDate: '', expenseType: '', reimburser: '' });
  const [dailyExpenseFilterOpen, setDailyExpenseFilterOpen] = useState(false);
  const [dailyExpenseDateDescending, setDailyExpenseDateDescending] =
    useState(true);
  const [costRecordSelection, setCostRecordSelection] = useState("");
  const [pendingCostRecordSelection, setPendingCostRecordSelection] = useState<{ clientId: string; docId: string; costId: string } | null>(null);
  const [pendingCostId, setPendingCostId] = useState<string | null>(null);
  const [formCustomerInfo, setFormCustomerInfo] = useState({
    name: "",
    note: "",
  });
  const infoAttachmentInput = useRef<HTMLInputElement>(null);
  const [infoAttachments, setInfoAttachments] = useState<Attachment[]>([]);
  const [infoPendingAttachments, setInfoPendingAttachments] = useState<PendingAttachment[]>([]);
  const infoUploadIds = useRef(new Set<string>());
  const infoPendingIds = useRef(new Set<string>());
  const [formUser, setFormUser] = useState({
    name: "",
    username: "",
    email: "",
    phone: "",
    password: "",
    role: "财务" as Role,
  });
  const [permissionGroupName, setPermissionGroupName] = useState("");
  const [editingPermissionGroupId, setEditingPermissionGroupId] = useState<
    string | null
  >(null);
  const [permissionGroupPermissions, setPermissionGroupPermissions] = useState<
    PermissionKey[]
  >(allPermissions.map((item) => item.key));
  const [toast, setToast] = useState("");
  const toastTimeout = useRef<number | null>(null);
  const { canViewCostPaymentStatistics, canCreateCostPayment, canEditCostPayment, canDeleteCostPayment, sessionPermissionGroup, canAccess, canManageClientGroups, canManageClientProvince, canManageClientCity, canManageClientDistrict, canCreateClient, canEditClient, canDeleteClient, canViewDashboard, canViewClients, canViewClientProfitAnalysis, canViewRecentClients, canViewCompanyExpenses, canViewDailyExpenses, canViewCompanyInfo, canCreateCompanyInfo, canEditCompanyInfo, canDeleteCompanyInfo, canViewCompanyInfoPassword, canManageDailyExpenseTypes, canManageDailyExpenseReimbursers, canCreateDailyExpense, canEditDailyExpense, canDeleteDailyExpense, canViewUsers, canViewFee, canViewPayment, canViewInfo, canManageFeeTypes, canManageEmployees, canManageCostTypes, canManageCostReimbursers, canManageCostSuppliers, canManageActiveReimbursers, canCreateFee, canEditFee, canEditFeePayment, canDeleteFee, canCreatePayment, canEditPaymentRecord, canDeletePayment, canViewCost, canCreateCost, canEditCost, canDeleteCost, canCreateInfo, canEditInfoRecord, canDeleteInfo } = usePermissionModule(session, permissionGroups, reimburserManagerScope);
  const canViewInventory = canAccess('inventory');
  const [inventorySourceAsList, setInventorySourceAsList] = useState(false);
  const [inventorySourceId, updateInventorySourceId] = useState<string | undefined>();
  const setInventorySourceId = (value: Parameters<typeof updateInventorySourceId>[0]) => {
    setInventorySourceAsList(false);
    updateInventorySourceId(value);
  };
  const [fundsSourceFocus, setFundsSourceFocus] = useState<{ type: string; id: string } | null>(null);
  const [inventoryView, setInventoryView] = useState(navigation.inventoryView);
  const [inventoryExpanded, setInventoryExpanded] = useState(navigation.active === 'inventory');
  const pageSnapshot = useNavigationSnapshot('app', {
    active: [active, setActive], financialView: [financialView, setFinancialView],
    selectedId: [selectedId, setSelectedId], recordTab: [recordTab, setRecordTab],
    inventoryView: [inventoryView, setInventoryView], inventorySourceId: [inventorySourceId, updateInventorySourceId],
    inventorySourceAsList: [inventorySourceAsList, setInventorySourceAsList],
    profitDetailScope: [profitDetailScope, setProfitDetailScope],
    fundsSourceFocus: [fundsSourceFocus, setFundsSourceFocus],
    search: [search, setSearch], regionFilters: [regionFilters, setRegionFilters],
    feeRecordSearch: [feeRecordSearch, setFeeRecordSearch],
    clientPage: [clientPage, setClientPage], clientPageSize: [clientPageSize, setClientPageSize],
    clientsExpanded: [clientsExpanded, setClientsExpanded], expandedGroups: [expandedGroups, setExpandedGroups],
    expandedSubgroups: [expandedSubgroups, setExpandedSubgroups],
    directoryCollapsedGroups: [directoryCollapsedGroups, setDirectoryCollapsedGroups],
    directoryCollapsedSubgroups: [directoryCollapsedSubgroups, setDirectoryCollapsedSubgroups],
    expandedRegionLevels: [expandedRegionLevels, setExpandedRegionLevels], clientDirectoryCollapsed: [clientDirectoryCollapsed, setClientDirectoryCollapsed],
    detailFeePage: [detailFeePage, setDetailFeePage], detailFeePageSize: [detailFeePageSize, setDetailFeePageSize],
    detailPaymentPage: [detailPaymentPage, setDetailPaymentPage], detailPaymentPageSize: [detailPaymentPageSize, setDetailPaymentPageSize],
    detailCostPage: [detailCostPage, setDetailCostPage], detailCostPageSize: [detailCostPageSize, setDetailCostPageSize],
    detailInfoPage: [detailInfoPage, setDetailInfoPage], detailInfoPageSize: [detailInfoPageSize, setDetailInfoPageSize],
    costRecordSelection: [costRecordSelection, setCostRecordSelection], pendingCostId: [pendingCostId, setPendingCostId],
    profitSearch: [profitSearch, setProfitSearch], profitFilters: [profitFilters, setProfitFilters],
    profitArrearsOnly: [profitArrearsOnly, setProfitArrearsOnly], profitZeroCostOnly: [profitZeroCostOnly, setProfitZeroCostOnly],
    profitAnalysisPage: [profitAnalysisPage, setProfitAnalysisPage], profitAnalysisPageSize: [profitAnalysisPageSize, setProfitAnalysisPageSize],
    profitAnalysisCollapsed: [profitAnalysisCollapsed, setProfitAnalysisCollapsed],
    recentClientsPage: [recentClientsPage, setRecentClientsPage], recentClientsPageSize: [recentClientsPageSize, setRecentClientsPageSize],
    recentClientsCollapsed: [recentClientsCollapsed, setRecentClientsCollapsed],
    remindersPage: [remindersPage, setRemindersPage], remindersPageSize: [remindersPageSize, setRemindersPageSize],
    remindersCollapsed: [remindersCollapsed, setRemindersCollapsed], dashboardDateRange: [dashboardDateRange, setDashboardDateRange],
    companyExpenseFilters: [companyExpenseFilters, setCompanyExpenseFilters], companyExpenseSearch: [companyExpenseSearch, setCompanyExpenseSearch],
    companyExpenseDateDescending: [companyExpenseDateDescending, setCompanyExpenseDateDescending],
    companyExpenseCollapsed: [companyExpenseCollapsed, setCompanyExpenseCollapsed], companyExpensesExpanded: [companyExpensesExpanded, setCompanyExpensesExpanded],
    companyExpensePage: [companyExpensePage, setCompanyExpensePage], companyExpensePageSize: [companyExpensePageSize, setCompanyExpensePageSize],
    dailyExpenseSearch: [dailyExpenseSearch, setDailyExpenseSearch], dailyExpenseDateDescending: [dailyExpenseDateDescending, setDailyExpenseDateDescending],
    dailyExpenseFilters: [dailyExpenseFilters, setDailyExpenseFilters],
    dailyExpensePage: [dailyExpensePage, setDailyExpensePage], dailyExpensePageSize: [dailyExpensePageSize, setDailyExpensePageSize],
    companyInfoSearch: [companyInfoSearch, setCompanyInfoSearch], companyInfoPage: [companyInfoPage, setCompanyInfoPage], companyInfoPageSize: [companyInfoPageSize, setCompanyInfoPageSize],
    auditSearch: [auditSearch, setAuditSearch], auditPage: [auditPage, setAuditPage], auditPageSize: [auditPageSize, setAuditPageSize],
    usersSectionCollapsed: [usersSectionCollapsed, setUsersSectionCollapsed], emailScheduleCollapsed: [emailScheduleCollapsed, setEmailScheduleCollapsed],
    auditLogCollapsed: [auditLogCollapsed, setAuditLogCollapsed], inventoryExpanded: [inventoryExpanded, setInventoryExpanded],
  });
  useEffect(() => {
    if (active === 'inventory') setInventoryExpanded(true);
  }, [active]);
  const canManageRegionLevel = (level: RegionLevel) =>
    level === "province"
      ? canManageClientProvince
      : level === "city"
        ? canManageClientCity
        : canManageClientDistrict;
  const preferredRecordTab: "fee" | "payment" | "cost" | "info" = canViewFee
    ? "fee"
    : canViewPayment
      ? "payment"
      : canViewCost
        ? "cost"
        : "info";
  const visibleRecordTab =
    recordTab === "fee"
      ? canViewFee
        ? recordTab
        : preferredRecordTab
      : recordTab === "payment"
        ? canViewPayment
          ? recordTab
          : preferredRecordTab
        : recordTab === "cost"
          ? canViewCost
            ? recordTab
            : preferredRecordTab
          : canViewInfo
            ? recordTab
            : preferredRecordTab;
  const clientModule = useClientModule(clients, clientGroups, selectedId, search);
  const selected = clientModule.selected;
  const { clientsById, paymentsByDocId, costsByDocId } = useRecordIndexes(clients, payments, costs);
  const detailDocId = profitDetailScope?.clientId === selected?.id ? profitDetailScope?.docId : undefined;
  const detailRecords = useMemo(() => detailDocId ? records.filter((record) => record.docId === detailDocId) : records, [records, detailDocId]);
  const detailCosts = useMemo(() => detailDocId ? costs.filter((cost) => cost.docId === detailDocId) : costs, [costs, detailDocId]);
  const detailPayments = useMemo(() => detailDocId ? payments.filter((payment) => payment.docId === detailDocId) : payments, [payments, detailDocId]);
  const feeModule = useFeeModule(detailRecords, detailPayments, selected?.id, feeRecordSearch);
  const selectedRecords = feeModule.entries;
  const filteredDetailFeeRecords = feeModule.filtered;
  const costModule = useCostModule(detailCosts, detailRecords, selected?.id, costRecordSelection);
  const selectedCosts = costModule.clientCosts;
  const selectedCostRecords = costModule.selectedRecords;
  const selectedCostItems = costModule.selectedCosts;
  const costRecordKey = selectedRecords.map((record) => record.docId).join("|");
  const supplierManagerMatches = useMemo(() => {
    const query = supplierManagerSearch.trim().toLocaleLowerCase();
    return sortTextValues(suppliers.filter(name =>
      [name, supplierDetails[name]?.contact, supplierDetails[name]?.phone]
        .some(value => String(value || '').toLocaleLowerCase().includes(query)),
    ));
  }, [suppliers, supplierDetails, supplierManagerSearch]);
  const supplierManagerPageCount = Math.max(1, Math.ceil(supplierManagerMatches.length / supplierManagerPageSize));
  const supplierManagerCurrentPage = Math.min(supplierManagerPage, supplierManagerPageCount);
  const { entries: supplierManagerEntries } = usePagination(supplierManagerMatches, supplierManagerCurrentPage, supplierManagerPageSize);
  useEffect(() => {
    setSupplierManagerPage(supplierManagerCurrentPage);
  }, [supplierManagerCurrentPage]);
  useEffect(() => {
    if (supplierModalOpen) {
      setSupplierManagerSearch('');
      setSupplierManagerPage(1);
    }
  }, [supplierModalOpen]);
  const selectedCustomerInfos = useCustomerInfoModule(customerInfos, selected?.id);
  const selectedPayments = usePaymentModule(detailPayments, selected?.id).entries;
  const selectedCostRows = useMemo(
    () => selectedCostRecords.flatMap(renderCostRows),
    [selectedCostRecords, selectedCostItems, canEditCost, canDeleteCost, canCreateCost, canViewInventory, pendingCostId],
  );
  const { pageCount: detailFeePageCount, entries: detailFeePageEntries } = usePagination(filteredDetailFeeRecords, detailFeePage, detailFeePageSize);
  const { pageCount: detailPaymentPageCount, entries: detailPaymentPageEntries } = usePagination(selectedPayments, detailPaymentPage, detailPaymentPageSize);
  const { pageCount: detailCostPageCount, entries: detailCostPageEntries } = usePagination(selectedCostRows, detailCostPage, detailCostPageSize);
  const { pageCount: detailInfoPageCount, entries: detailInfoPageEntries } = usePagination(selectedCustomerInfos, detailInfoPage, detailInfoPageSize);
  useEffect(() => {
    if (pageSnapshot.restoring) return;
    setCostRecordSelection("");
  }, [selected?.id, costRecordKey]);
  useEffect(() => {
    if (!pendingCostRecordSelection || selected?.id !== pendingCostRecordSelection.clientId) return;
    if (!selectedRecords.some((record) => record.docId === pendingCostRecordSelection.docId)) return;
    setRecordTab("cost");
    setCostRecordSelection(pendingCostRecordSelection.docId);
    setPendingCostId(pendingCostRecordSelection.costId);
    setPendingCostRecordSelection(null);
  }, [pendingCostRecordSelection, selected?.id, selectedRecords]);
  function costAmountForRecord(docId: string) {
    return selectedCostItems
      .filter((cost) => cost.docId === docId)
      .reduce((sum, cost) => sum + cost.amount, 0);
  }
  const paidFor = (record: RecordItem) => calculateFeeSettlement(record, paymentsByDocId.get(record.docId) || []).received;
  const refundedFor = (record: RecordItem) => (paymentsByDocId.get(record.docId) || []).filter(item => item.clientId === record.clientId && item.amount < 0).reduce((sum, item) => sum - item.amount, 0);
  const dashboardRecords = useMemo(
    () => records.filter((record) => {
      const date = record.recordDate || record.start;
      return (!dashboardDateRange.start || date >= dashboardDateRange.start) &&
        (!dashboardDateRange.end || date <= dashboardDateRange.end);
    }),
    [records, dashboardDateRange],
  );
  const dashboardDailyExpenses = useMemo(
    () => dailyExpenses.filter((expense) =>
      (!dashboardDateRange.start || expense.recordDate >= dashboardDateRange.start) &&
      (!dashboardDateRange.end || expense.recordDate <= dashboardDateRange.end),
    ),
    [dailyExpenses, dashboardDateRange],
  );
  const dashboardCosts = useMemo(
    () => costs.filter((cost) => {
      const date = cost.createdAt?.slice(0, 10) || "";
      return (!dashboardDateRange.start || date >= dashboardDateRange.start) &&
        (!dashboardDateRange.end || date <= dashboardDateRange.end);
    }),
    [costs, dashboardDateRange],
  );
  const totals = useMemo(
    () => ({
      total: dashboardRecords.reduce((s, r) => s + r.fee, 0),
      paid: dashboardRecords.reduce((s, r) => s + paidFor(r), 0),
    }),
    [dashboardRecords, payments],
  );
  const reminderRecords = useMemo(
    () =>
      records
        .filter((record) => !record.reversed && record.fee > paidFor(record))
        .sort((a, b) => (a.paymentDate || '9999-12-31').localeCompare(b.paymentDate || '9999-12-31') || (a.docId || a.id).localeCompare(b.docId || b.id)),
    [records, payments],
  );
  const latestClients = useMemo(
    () =>
      [...clients]
        .sort((a, b) => {
          const dateDifference =
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
          return (
            (Number.isNaN(dateDifference) ? 0 : dateDifference) ||
            a.company.localeCompare(b.company, "zh-CN")
          );
        })
        .slice(0, 100),
    [clients],
  );
  const { pageCount: recentClientsPageCount, entries: recentClientsPageEntries } = usePagination(latestClients, recentClientsPage, recentClientsPageSize);
  const { pageCount: remindersPageCount, entries: remindersPageEntries } = usePagination(reminderRecords, remindersPage, remindersPageSize);
  const profitAnalysisEmployees = useMemo(
    () =>
      sortTextValues([
        ...new Set(
          records.map((record) => record.employee).filter(Boolean) as string[],
        ),
      ]),
    [records],
  );
  const profitAnalysisClients = useMemo(
    () =>
      [...clients].sort((left, right) =>
        left.company.localeCompare(right.company, "zh-CN"),
      ),
    [clients],
  );
  const profitAnalysisRows = useMemo(
    () =>
      records
        .filter((record) => {
          const date = record.recordDate || record.start;
          return (
            (!profitFilters.startDate || date >= profitFilters.startDate) &&
            (!profitFilters.endDate || date <= profitFilters.endDate) &&
            (!profitFilters.employee ||
              record.employee === profitFilters.employee) &&
            (!profitFilters.customerTypeId ||
              (clientsById.get(record.clientId)?.customerTypeId || clientsById.get(record.clientId)?.groupId) === profitFilters.customerTypeId) &&
            (!profitFilters.feeType ||
              record.feeType === profitFilters.feeType)
          );
        })
        .map((record) => {
          const { revenue, cost, profit, arrears } = calculateFeeSettlement(
            record,
            paymentsByDocId.get(record.docId) || [],
            costsByDocId.get(record.docId) || [],
          );
          return {
            id: record.id,
            clientId: record.clientId,
            docId: record.docId,
            startDate: record.recordDate || record.start,
            endDate: record.end || "",
            client:
              clientsById.get(record.clientId)?.company || "未知客户",
            feeType: record.feeType || "未设置",
            employee: record.employee || "未设置",
            note: record.note || "",
            revenue,
            cost,
            profit,
            arrears,
          };
        })
        .filter((row) => {
          const keyword = profitSearch.trim().toLocaleLowerCase();
          const matchesSearch =
            !keyword ||
            [
              row.docId,
              row.client,
              row.feeType,
              row.employee,
              row.startDate,
              row.endDate,
            ].some((value) => value.toLocaleLowerCase().includes(keyword));
          return matchesSearch && (!profitArrearsOnly || row.arrears > 0) &&
            (!profitZeroCostOnly || row.cost === 0);
        })
        .sort((left, right) => right.startDate.localeCompare(left.startDate)),
    [
      records,
      costs,
      payments,
      clientsById,
      paymentsByDocId,
      costsByDocId,
      profitFilters,
      profitSearch,
      profitArrearsOnly,
      profitZeroCostOnly,
    ],
  );
  const profitAnalysisSummary = useMemo(
    () =>
      profitAnalysisRows.reduce(
        (summary, row) => ({
          revenue: summary.revenue + row.revenue,
          cost: summary.cost + row.cost,
          profit: summary.profit + row.profit,
          arrears: summary.arrears + row.arrears,
        }),
        { revenue: 0, cost: 0, profit: 0, arrears: 0 },
      ),
    [profitAnalysisRows],
  );
  const { pageCount: profitAnalysisPageCount, entries: profitAnalysisPageEntries } = usePagination(profitAnalysisRows, profitAnalysisPage, profitAnalysisPageSize);
  useEffect(() => {
    if (pageSnapshot.restoring) return;
    setProfitAnalysisPage(1);
  }, [profitFilters, profitSearch, profitArrearsOnly, profitZeroCostOnly]);
  useEffect(() => {
    setProfitAnalysisPage((current) =>
      Math.min(current, profitAnalysisPageCount),
    );
  }, [profitAnalysisPageCount]);
  const companyExpenseRows = useMemo(
    () =>
      dailyExpenses
        .filter(
          (expense) =>
            (!companyExpenseFilters.startDate ||
              expense.recordDate >= companyExpenseFilters.startDate) &&
            (!companyExpenseFilters.endDate ||
              expense.recordDate <= companyExpenseFilters.endDate) &&
            (!companyExpenseFilters.expenseType ||
              expense.expenseType === companyExpenseFilters.expenseType) &&
            (!companyExpenseFilters.reimburser ||
              expense.reimburser === companyExpenseFilters.reimburser) &&
            (!companyExpenseSearch.trim() ||
              [
                expense.recordDate,
                expense.expenseType,
                expense.reimburser,
                expense.docId,
                expense.note,
              ].some((value) =>
                String(value || "")
                  .toLowerCase()
                  .includes(companyExpenseSearch.trim().toLowerCase()),
              )),
        )
        .sort(
          (left, right) =>
            (companyExpenseDateDescending ? -1 : 1) *
              (left.recordDate.localeCompare(right.recordDate) ||
                left.docId.localeCompare(right.docId)),
        ),
    [
      dailyExpenses,
      companyExpenseFilters,
      companyExpenseSearch,
      companyExpenseDateDescending,
    ],
  );
  const companyExpenseTotal = useMemo(
    () =>
      companyExpenseRows.reduce(
        (sum, expense) => sum + Number(expense.amount || 0),
        0,
      ),
    [companyExpenseRows],
  );
  const { pageCount: companyExpensePageCount, entries: companyExpensePageEntries } = usePagination(companyExpenseRows, companyExpensePage, companyExpensePageSize);
  useEffect(() => {
    if (pageSnapshot.restoring) return;
    setCompanyExpensePage(1);
  }, [companyExpenseFilters]);
  useEffect(() => {
    setCompanyExpensePage((current) =>
      Math.min(current, companyExpensePageCount),
    );
  }, [companyExpensePageCount]);
  const dailyExpenseRows = useDailyExpenseModule(dailyExpenses, dailyExpenseSearch, dailyExpenseDateDescending, dailyExpenseFilters).entries.filter(item => fundsSourceFocus?.type !== 'dailyExpensePayment' || item.id === fundsSourceFocus.id);
  function exportDailyExpenses() {
    if (!canViewDailyExpenses || !dailyExpenseRows.length) return;
    const url = URL.createObjectURL(new Blob([dailyExpenseCsv(dailyExpenseRows)], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = '日常费用.csv';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const { pageCount: dailyExpensePageCount, entries: dailyExpensePageEntries } = usePagination(dailyExpenseRows, dailyExpensePage, dailyExpensePageSize);
  const filteredCompanyInfoEntries = useMemo(() => {
    const keyword = companyInfoSearch.trim().toLowerCase();
    if (!keyword) return companyInfoEntries;
    return companyInfoEntries.filter((entry) =>
      [entry.name, entry.username, entry.password, entry.url, entry.note].some(
        (value) => String(value || "").toLowerCase().includes(keyword),
      ),
    );
  }, [companyInfoEntries, companyInfoSearch]);
  const { pageCount: companyInfoPageCount, entries: companyInfoPageEntries } = usePagination(filteredCompanyInfoEntries, companyInfoPage, companyInfoPageSize);
  useEffect(() => {
    setCompanyInfoPage((current) => Math.min(current, companyInfoPageCount));
  }, [companyInfoPageCount]);
  useEffect(() => {
    if (pageSnapshot.restoring) return;
    setCompanyInfoPage(1);
  }, [companyInfoSearch]);
  useEffect(() => {
    setDailyExpensePage((current) => Math.min(current, dailyExpensePageCount));
  }, [dailyExpensePageCount]);
  useEffect(() => {
    if (pageSnapshot.restoring) return;
    setDailyExpensePage(1);
  }, [dailyExpenseSearch, dailyExpenseDateDescending, dailyExpenseFilters]);
  const searchActive = search.trim().length > 0;
  const searchFilteredClients = clientModule.filtered;
  const {
    cityFilterClients,
    districtFilterClients,
    typeFilterClients,
    regionProvinceOptions,
    regionCityOptions,
    regionDistrictOptions,
    regionTypeOptions,
  } = useMemo(() => {
    const cityClients = searchFilteredClients.filter(
      (client) => !regionFilters.province || client.province === regionFilters.province,
    );
    const districtClients = cityClients.filter(
      (client) => !regionFilters.city || client.city === regionFilters.city,
    );
    const typeClients = districtClients.filter(
      (client) => !regionFilters.district || client.district === regionFilters.district,
    );
    const uniqueValues = (values: Array<string | undefined>) =>
      sortTextValues([...new Set(values.filter((value): value is string => Boolean(value)))]);
    const availableTypes = new Set(
      typeClients.map((client) => client.customerTypeId || client.groupId),
    );
    return {
      cityFilterClients: cityClients,
      districtFilterClients: districtClients,
      typeFilterClients: typeClients,
      regionProvinceOptions: uniqueValues([
        ...Object.keys(regionCatalog),
        ...searchFilteredClients.map((client) => client.province),
      ]),
      regionCityOptions: uniqueValues([
        ...Object.keys(regionCatalog[regionFilters.province] || {}),
        ...cityClients.map((client) => client.city),
      ]),
      regionDistrictOptions: uniqueValues([
        ...(regionCatalog[regionFilters.province]?.[regionFilters.city] || []),
        ...districtClients.map((client) => client.district),
      ]),
      regionTypeOptions: clientGroups
        .filter((type) => availableTypes.has(type.id))
        .sort((a, b) => compareTextLength(a.name, b.name)),
    };
  }, [searchFilteredClients, regionFilters, regionCatalog, clientGroups]);
  const managedRegionItems = getManagedRegionItems(regionManager);
  const filteredClients = typeFilterClients.filter(
    (client) =>
      !regionFilters.customerTypeId ||
      (client.customerTypeId || client.groupId) ===
        regionFilters.customerTypeId,
  );
  const sortedClientRows = [...filteredClients].sort((a, b) => {
    const typeName = (client: Client) =>
      clientGroups.find(
        (group) => group.id === (client.customerTypeId || client.groupId),
      )?.name || "未设置客户类型";
    const left = [
      a.province || "未设置省份",
      a.city || "未设置地市",
      a.district || "未设置区县",
      typeName(a),
      a.company || a.name,
    ];
    const right = [
      b.province || "未设置省份",
      b.city || "未设置地市",
      b.district || "未设置区县",
      typeName(b),
      b.company || b.name,
    ];
    for (let index = 0; index < left.length; index += 1) {
      const difference = compareTextLength(left[index], right[index]);
      if (difference) return difference;
    }
    return a.id.localeCompare(b.id);
  });
  const { pageCount: clientPageCount, entries: clientPageEntries } = usePagination(sortedClientRows, clientPage, clientPageSize);
  const notify = (message: string) => {
    if (toastTimeout.current !== null) window.clearTimeout(toastTimeout.current);
    setToast(message);
    toastTimeout.current = window.setTimeout(() => {
      setToast("");
      toastTimeout.current = null;
    }, 8000);
  };
  const openCompanyInfoCreate = () => {
    setCompanyInfoForm({ name: "", username: "", password: "", url: "", note: "" });
    setCompanyInfoPasswordConfirm("");
    setEditingCompanyInfoId(null);
    setCompanyInfoModalOpen(true);
  };
  const openCompanyInfoEdit = (entry: CompanyInfoEntry) => {
    setEditingCompanyInfoId(entry.id);
    setCompanyInfoForm({ name: entry.name, username: entry.username, password: "", url: entry.url, note: entry.note });
    setCompanyInfoPasswordConfirm("");
    setCompanyInfoModalOpen(true);
  };
  const removeCompanyInfo = (id: string) => {
    pendingCompanyInfoPasswords.current.delete(id);
    const next = companyInfoEntries.filter((item) => item.id !== id);
    setCompanyInfoEntries(next);
  };
  const saveCompanyInfo = () => {
    const name = companyInfoForm.name.trim();
    if (!name) return notify("请填写名称");
    if (companyInfoForm.password && companyInfoForm.password !== companyInfoPasswordConfirm) return notify("两次密码输入不一致");
    if (!editingCompanyInfoId && companyInfoForm.password !== companyInfoPasswordConfirm) return notify("请确认密码");
    const { password, ...fields } = companyInfoForm;
    const entry = { id: editingCompanyInfoId || crypto.randomUUID(), ...fields, password: "", name };
    if (password) pendingCompanyInfoPasswords.current.set(entry.id, password);
    const next = editingCompanyInfoId
      ? companyInfoEntries.map((item) => item.id === editingCompanyInfoId ? entry : item)
      : [...companyInfoEntries, entry];
    setCompanyInfoEntries(next);
    setCredentialRevision((revision) => revision + 1);
    setCompanyInfoModalOpen(false);
    setEditingCompanyInfoId(null);
    setCompanyInfoPasswordConfirm("");
  };
  const updateDashboardStart = (value: string) =>
    setDashboardDateRange((current) => ({ ...current, start: value }));
  const updateDashboardEnd = (value: string) =>
    setDashboardDateRange((current) => ({ ...current, end: value }));
  const updateCompanyInfoField = (field: keyof CompanyInfoEntry, value: string) =>
    setCompanyInfoForm((current) => ({ ...current, [field]: value }));
  const closeCompanyInfoModal = () => {
    setCompanyInfoModalOpen(false);
    setEditingCompanyInfoId(null);
    setCompanyInfoPasswordConfirm("");
  };
  const openDailyExpenseTypeManager = () => {
    closeReimburserManager();
    setDailyExpenseTypeManagerOpen(true);
  };
  const openDailyExpenseReimburserManager = () => {
    closeDailyExpenseTypeManager();
    setReimburserManagerScope("daily");
    setReimburserManagerOpen(true);
  };
  const toggleDailyExpenseDateSort = () =>
    setDailyExpenseDateDescending((current) => !current);
  const recordAudit = (
    action: AuditAction,
    entity: string,
    summary: string,
    entityId?: string,
  ) => {
    if (!session) return;
    setAuditLogs((current) =>
      [
        {
          id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          userId: session.id,
          username: session.username || session.name,
          action,
          entity,
          entityId,
          summary,
          createdAt: new Date().toISOString(),
        },
        ...current,
      ].slice(0, 1000),
    );
  };
  const deletedClientIds = useRef<string[]>([]);
  const inventoryClientClosed = useRef<(() => void) | null>(null);
  const inventoryClientCreated = useRef<((client: Client) => void) | null>(null);
  const { saveClient, removeClient } = useClientOperations({
    clients, clientModal, formClient,
    canCreateClient, canEditClient, canDeleteClient,
    setClients, setSelectedId, setClientModal,
    deleteOnServer: (id) => serverSync.deleteCustomer(id),
    confirmAction: (message) => window.confirm(message), recordAudit, notify,
    onCreated: client => { inventoryClientCreated.current?.(client); inventoryClientCreated.current = null; inventoryClientClosed.current = null; },
  });
  const feeOperations = useFeeOperations({ setRecords, setPayments, setCosts, actor: session });
  const paymentOperations = usePaymentOperations({ setRecords, setPayments });
  const costOperations = useCostOperations(setCosts);
  const dailyExpenseOperations = useDailyExpenseOperations(setDailyExpenses);
  const getDataSnapshot = (): StoredData => ({
    deletedClientIds: deletedClientIds.current,
    clients,
    clientGroups,
    clientSubgroups,
    records,
    payments,
    costs,
    companyInfoEntries: withoutCompanyInfoPasswords(companyInfoEntries),
    dailyExpenses,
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
    users: withoutUserPasswords(users),
    regionCatalog,
  });
  const applyServerData = (data: Partial<StoredData>) => {
    if (data.deletedClientIds) deletedClientIds.current = data.deletedClientIds;
    if (data.clients)
      setClients(
        data.clients.map((client) =>
          migrateClientLocation(
            client,
            data.clientGroups || clientGroups,
            data.clientSubgroups || clientSubgroups,
          ),
        ),
      );
    if (data.clientGroups) setClientGroups(data.clientGroups);
    if (data.clientSubgroups) setClientSubgroups(data.clientSubgroups);
    if (data.records)
      setRecords(
        data.records.map((record) => ({
          ...record,
          attachments: normalizeAttachments(record.attachments),
        })),
      );
    if (data.payments)
      setPayments(
        data.payments.map((payment) => ({
          ...payment,
          attachments: normalizeAttachments(payment.attachments),
        })),
      );
    if (data.costs)
      setCosts(
        data.costs.map((cost) => ({
          ...cost,
          attachments: normalizeAttachments(cost.attachments),
        })),
      );
    if (data.dailyExpenses)
      setDailyExpenses(
        data.dailyExpenses.map((expense) => ({
          ...expense,
          attachments: normalizeAttachments(expense.attachments),
        })),
      );
    if (data.companyInfoEntries) setCompanyInfoEntries(withoutCompanyInfoPasswords(data.companyInfoEntries));
    if (data.customerInfos) setCustomerInfos(data.customerInfos);
    if (data.permissionGroups)
      setPermissionGroups(data.permissionGroups.map(migratePermissionGroup));
    if (data.feeTypes) setFeeTypes(sortTextValues(data.feeTypes));
    if (data.employees) setEmployees(sortTextValues(data.employees));
    if (data.costTypes) setCostTypes(data.costTypes);
    if (data.dailyExpenseTypes)
      setDailyExpenseTypes(
        sortTextValues(
          data.dailyExpenseTypes.length
            ? data.dailyExpenseTypes
            : seedDailyExpenseTypes,
        ),
      );
    if (data.reimbursers)
      setReimbursers(
        sortTextValues(
          data.reimbursers.length ? data.reimbursers : seedReimbursers,
        ),
      );
    if (data.suppliers)
      setSuppliers(
        sortTextValues(data.suppliers.length ? data.suppliers : seedSuppliers),
      );
    if (data.supplierDetails)
      setSupplierDetails(normalizeSupplierDetails(data.supplierDetails));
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
  };
  const serverSync = useServerSync({
    apiFetch,
    sessionId: session?.id,
    data: getDataSnapshot(),
    apply: applyServerData,
    notify,
    pendingRevision: credentialRevision,
    hasPending: pendingUserPasswords.current.size > 0 || pendingCompanyInfoPasswords.current.size > 0,
    preparePayload: (candidate) => withPendingCompanyInfoPasswords(withPendingUserPasswords(candidate, pendingUserPasswords.current), pendingCompanyInfoPasswords.current),
    onSaved: (sent) => {
      for (const user of sent.users) {
        if (user.password && pendingUserPasswords.current.get(user.id) === user.password)
          pendingUserPasswords.current.delete(user.id);
      }
      for (const entry of sent.companyInfoEntries) {
        if (entry.password && pendingCompanyInfoPasswords.current.get(entry.id) === entry.password)
          pendingCompanyInfoPasswords.current.delete(entry.id);
      }
      setCredentialRevision((revision) => revision + 1);
    },
  });
  const serverHydrated = serverSync.hydrated;
  useEffect(() => {
    if (!serverHydrated || !session?.id || costSaveRequest.current) return;
    const raw = sessionStorage.getItem(`yunqiao-paid-cost:${session.id}`);
    if (!raw) return;
    try {
      const command = JSON.parse(raw) as import('./types/costPayment').CostPaymentCommand;
      if (!command.cost || !command.operationId || !command.costIds?.includes(command.cost.id) || !command.funds) throw new Error('恢复数据不完整');
      costSaveRequest.current = command;
      setSelectedId(command.cost.clientId);
      const cost = command.cost;
      setFormCost({ invoiceStatus: cost.invoiceRequirement?.status === 'required' ? cost.invoiceRequirement.invoiceType || 'required' : cost.invoiceRequirement?.status || 'unknown', invoiceSupplierId: cost.invoiceSupplierId || '', docId: cost.docId, supplier: cost.supplier || '', reimburser: cost.reimburser || '', costType: cost.costType || '', amount: String(cost.amount), paymentStatus: cost.paymentStatus || '', note: cost.note, createdAt: toLocalDateTimeInputValue(cost.createdAt).slice(0, 10) });
      setCostModal(command.expectedCost || 'new');
      setCostAccountId(command.funds.splits[0]?.accountId || '');
      setSavedCostAttachments(command.attachments);
      notify('有成本保存结果尚未确认，请点击保存成本费用重试原请求');
    } catch { notify('成本保存恢复信息异常，请先核对记录，勿重复登记'); }
  }, [serverHydrated, session?.id]);
  const paymentRecoverySession = useRef<string | null>(null);
  useEffect(() => {
    if (!paymentModal && !costModal) return;
    let active = true;
    setReceiptAccounts(null);
    setReceiptAccountError('');
    void apiFetch('/api/funds/accounts').then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || '无法加载资金账户');
      if (active) setReceiptAccounts(body);
    }).catch(error => { if (active) setReceiptAccountError(error instanceof Error ? error.message : '无法加载资金账户'); });
    return () => { active = false; };
  }, [paymentModal, costModal, editingPaymentId, receiptAccountRevision, session?.id]);
  useEffect(() => {
    if (!session?.id) { paymentRecoverySession.current = null; return; }
    if (!serverHydrated || paymentRecoverySession.current === session.id) return;
    paymentRecoverySession.current = session.id;
    try {
      const receipt = readCustomerReceiptRecovery(window.sessionStorage, session.id);
      const recovery = readPaymentRecovery(window.localStorage, session.id);
      if (receipt && recovery) throw new Error('存在多条未确认回款');
      if (receipt) {
        receiptPending.current = receipt;
        setReceiptRecoveryPending(true);
        paymentSaveUnconfirmed.current = true;
        paymentDraftId.current = receipt.payment.id;
        if (!canViewClients || !canViewPayment || !(receipt.reviewVersion === undefined ? canCreatePayment : canEditPaymentRecord) || !clients.some(client => client.id === receipt.payment.clientId) || !records.some(record => record.clientId === receipt.payment.clientId && record.docId === receipt.payment.docId)) {
          notify('原回款关联业务或权限不可访问，请核实原回款，勿重复新建');
          return;
        }
        setSelectedId(receipt.payment.clientId);
        setActive('clients'); setRecordTab('payment'); setEditingPaymentId(receipt.reviewVersion === undefined ? null : receipt.payment.id);
        setFormPayment({ docId: receipt.payment.docId, paymentDate: receipt.payment.paymentDate, expectedPaymentDate: receipt.payment.expectedPaymentDate || '', method: receipt.payment.method, amount: String(receipt.payment.amount), note: receipt.payment.note });
        setSavedPaymentAttachments(receipt.payment.attachments);
        setPendingPaymentAttachments([]); setPaymentAttachmentsToDelete([]);
        setReceiptSplits(receipt.funds.splits.map(split => ({ accountId: split.accountId, amount: fundsMinorToDecimal(split.amountMinor) })));
        notify('存在未确认回款，请在回款明细中打开原窗口处理，勿重复登记');
        return;
      }
      if (!recovery) return;
      const pending = recovery.payment;
      paymentSaveUnconfirmed.current = true;
      legacyPaymentPending.current = true;
      paymentDraftId.current = pending.id;
      if (!canViewClients || !canViewPayment || (recovery.editing ? !canEditPaymentRecord : !canCreatePayment)) {
        notify('当前权限无法恢复原回款，请联系管理员核实，勿重复新建');
        return;
      }
      if (!clients.some(client => client.id === pending.clientId) || !records.some(record => record.clientId === pending.clientId && record.docId === pending.docId)) {
        notify('原回款关联业务暂不可访问，请核实原回款，勿重复新建');
        return;
      }
      setSelectedId(pending.clientId);
      setActive('clients');
      setRecordTab('payment');
      setEditingPaymentId(recovery.editing ? pending.id : null);
      setFormPayment({ docId: pending.docId, paymentDate: pending.paymentDate, expectedPaymentDate: pending.expectedPaymentDate || '', method: pending.method, amount: String(pending.amount), note: pending.note });
      setSavedPaymentAttachments(pending.attachments || []);
      setPendingPaymentAttachments([]);
      setPaymentAttachmentsToDelete([]);
      notify('存在未确认回款，请在回款明细中打开原窗口核实，勿重复登记');
    } catch {
      paymentSaveUnconfirmed.current = true;
      notify('未确认回款恢复信息无法读取，请核实原回款，勿重复新建');
    }
  }, [session?.id, serverHydrated, clients, records, canViewClients, canViewPayment, canEditPaymentRecord, canCreatePayment]);
  const currentRoute = navigationRoute(active, selectedId, recordTab, inventoryView, financialView, inventorySourceId, profitDetailScope?.docId);
  useLayoutEffect(() => {
    if (authChecking || (session && !serverHydrated)) return;
    const timer = setTimeout(() => pageHistory?.commit(session?.id || '', currentRoute), 0);
    return () => clearTimeout(timer);
  });
  const parseRecipients = (value: string) => [
    ...new Set(
      value
        .split(/[;,\s]+/)
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
  const openReminderDraft = async () => {
    const recipients = parseRecipients(emailRecipientsInput);
    if (!recipients.length) {
      notify("请先填写至少一个邮箱地址");
      return;
    }
    if (recipients.some((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
      notify("请输入正确的邮箱地址");
      return;
    }
    try {
      const response = await apiFetch("/api/email/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ recipients }),
      });
      const result = (await response.json()) as {
        error?: string;
        sent?: boolean;
      };
      if (!response.ok || !result.sent) {
        notify(result.error || "邮件发送失败");
        return;
      }
      setEmailSchedule((current) => ({
        ...current,
        recipients,
        lastTestAt: new Date().toISOString(),
      }));
      recordAudit(
        "send",
        "收款提醒邮件",
        `测试发送收款提醒至：${recipients.join(", ")}`,
      );
      notify("测试邮件已发送");
    } catch {
      notify("邮件服务暂时不可用，请检查服务器SMTP配置");
    }
  };
  const saveEmailSchedule = () => {
    const recipients = parseRecipients(emailRecipientsInput);
    if (recipients.some((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
      notify("请输入正确的邮箱地址");
      return;
    }
    setEmailSchedule((current) => ({ ...current, recipients }));
    setEmailRecipientsInput(recipients.join(", "));
    recordAudit(
      "update",
      "定时邮件设置",
      `修改定时邮件设置：${emailSchedule.frequency}，${recipients.length} 个收件邮箱`,
    );
    notify("定时邮件设置已保存");
  };
  const setPermissionEnabled = (permission: PermissionKey, enabled: boolean) =>
    setPermissionGroupPermissions((current) => {
      return updatePermissionSelection(current, permission, enabled, {
        clientSubPermissions, feeSubPermissions, paymentSubPermissions,
        costSubPermissions, infoSubPermissions, companyExpensePermissions,
        dailyExpenseSubPermissions, companyInfoSubPermissions,
      });
    });
  const closeAccountMenu = () => {
    setAccountMenuOpen(false);
    setAccountMenuPinned(false);
  };
  const handleAccountMenuEnter = () => {
    if (!accountMenuPinned) setAccountMenuOpen(true);
  };
  const handleAccountMenuLeave = () => {
    if (!accountMenuPinned) setAccountMenuOpen(false);
  };
  const toggleAccountMenu = () => {
    if (accountMenuPinned) {
      closeAccountMenu();
      return;
    }
    setAccountMenuOpen(true);
    setAccountMenuPinned(true);
  };
  const logout = () => {
    void apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    pendingUserPasswords.current.clear();
    pendingCompanyInfoPasswords.current.clear();
    setSession(null);
  };

  useEffect(() => {
    const handleAuthExpired = () => {
      attachmentUploadGeneration.current += 1;
      pendingUserPasswords.current.clear();
      pendingCompanyInfoPasswords.current.clear();
      setSession(null);
      setAuthChecking(false);
    };
    window.addEventListener("xinke-auth-expired", handleAuthExpired);
    return () =>
      window.removeEventListener("xinke-auth-expired", handleAuthExpired);
  }, []);

  useEffect(() => {
    let cancelled = false;
    apiFetch("/api/auth/me", { headers: { accept: "application/json" } })
      .then(async (response) => {
        if (!response.ok) throw new Error("unauthenticated");
        return response.json() as Promise<{ user: User }>;
      })
      .then((result) => {
        if (!cancelled) setSession(result.user);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setAuthChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    apiFetch("/api/email/status", { headers: { accept: "application/json" } })
      .then((response) => (response.ok ? response.json() : null))
      .then((status) => {
        if (status?.configured !== undefined)
          setEmailServiceStatus(status as EmailServiceStatus);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    try {
      const data: StoredData = {
        clients,
        clientGroups,
        clientSubgroups,
        records,
        payments,
        costs,
        companyInfoEntries: withoutCompanyInfoPasswords(companyInfoEntries),
        dailyExpenses,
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
        users: withoutUserPasswords(users),
        regionCatalog,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      window.localStorage.removeItem("companyInfoEntries");
    } catch {
      // Storage can be unavailable in private browsing or when quota is exceeded.
    }
  }, [
    clients,
    clientGroups,
    clientSubgroups,
    records,
    payments,
    costs,
    companyInfoEntries,
    dailyExpenses,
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
  ]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        REGION_CATALOG_STORAGE_KEY,
        JSON.stringify(regionCatalog),
      );
    } catch {
      // Region categories remain available for the current session when storage is unavailable.
    }
  }, [regionCatalog]);

  useEffect(() => {
    setClients((current) => {
      const migrated = current.map((client) =>
        migrateClientLocation(client, clientGroups, clientSubgroups),
      );
      return migrated.some(
        (client, index) =>
          JSON.stringify(client) !== JSON.stringify(current[index]),
      )
        ? migrated
        : current;
    });
  }, [clientGroups, clientSubgroups]);

  useEffect(() => {
    setDirectoryCollapsedGroups((current) => [
      ...new Set([...current, ...clientGroups.map((group) => group.id)]),
    ]);
  }, [clientGroups]);

  useEffect(() => {
    setDirectoryCollapsedSubgroups((current) => [
      ...new Set([
        ...current,
        ...clientSubgroups.map((subgroup) => subgroup.id),
      ]),
    ]);
  }, [clientSubgroups]);

  useEffect(() => {
    if (!serverHydrated) return;
    if (!session) {
      void apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
      window.localStorage.removeItem(SESSION_ACTIVITY_STORAGE_KEY);
      return;
    }
    const currentUser = users.find((user) => user.id === session.id);
    if (!currentUser || currentUser.status === "停用") {
      setSession(null);
      return;
    }
    window.localStorage.setItem(
      SESSION_STORAGE_KEY,
      JSON.stringify(currentUser),
    );
    if (!window.localStorage.getItem(SESSION_ACTIVITY_STORAGE_KEY))
      window.localStorage.setItem(
        SESSION_ACTIVITY_STORAGE_KEY,
        String(Date.now()),
      );
    // State hydration creates fresh user objects on every response. Compare the
    // user data instead of object identity so hydration does not restart in a
    // loop and prevent local edits from reaching the server.
    if (JSON.stringify(currentUser) !== JSON.stringify(session))
      setSession(currentUser);
  }, [session, users, serverHydrated]);

  useEffect(() => {
    if (!session) return;
    let lastRecordedActivity =
      Number(window.localStorage.getItem(SESSION_ACTIVITY_STORAGE_KEY)) ||
      Date.now();
    let idleTimer: number | null = null;
    const logoutForIdle = () => {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
      window.localStorage.removeItem(SESSION_ACTIVITY_STORAGE_KEY);
      logout();
      notify("登录已超时，请重新登录");
    };
    const scheduleLogout = () => {
      if (idleTimer !== null) window.clearTimeout(idleTimer);
      const elapsed = Date.now() - lastRecordedActivity;
      if (elapsed >= SESSION_IDLE_TIMEOUT_MS) logoutForIdle();
      else
        idleTimer = window.setTimeout(
          logoutForIdle,
          SESSION_IDLE_TIMEOUT_MS - elapsed,
        );
    };
    const recordActivity = () => {
      const now = Date.now();
      if (now - lastRecordedActivity < 1000) return;
      lastRecordedActivity = now;
      window.localStorage.setItem(SESSION_ACTIVITY_STORAGE_KEY, String(now));
      scheduleLogout();
    };
    const activityEvents: Array<keyof WindowEventMap> = [
      "pointerdown",
      "keydown",
      "touchstart",
      "scroll",
      "mousemove",
    ];
    activityEvents.forEach((event) =>
      window.addEventListener(event, recordActivity, { passive: true }),
    );
    const syncActivity = () => {
      const storedActivity = Number(
        window.localStorage.getItem(SESSION_ACTIVITY_STORAGE_KEY),
      );
      if (
        Number.isFinite(storedActivity) &&
        storedActivity > lastRecordedActivity
      ) {
        lastRecordedActivity = storedActivity;
        scheduleLogout();
      }
    };
    window.addEventListener("storage", syncActivity);
    scheduleLogout();
    return () => {
      if (idleTimer !== null) window.clearTimeout(idleTimer);
      activityEvents.forEach((event) =>
        window.removeEventListener(event, recordActivity),
      );
      window.removeEventListener("storage", syncActivity);
    };
  }, [session?.id]);

  useEffect(() => {
    if (session?.mustChangePassword) setPasswordModal(true);
  }, [session?.id, session?.mustChangePassword]);

  useEffect(() => {
    if (userModal === "new") setMustChangeOnFirstLogin(true);
  }, [userModal]);

  useEffect(() => {
    setAuditPage((current) =>
      Math.min(
        current,
        Math.max(1, Math.ceil(auditLogs.length / auditPageSize)),
      ),
    );
  }, [auditLogs.length, auditPageSize]);

  useEffect(() => {
    setRecentClientsPage((current) =>
      Math.min(current, recentClientsPageCount),
    );
  }, [recentClientsPageCount]);

  useEffect(() => {
    setRemindersPage((current) => Math.min(current, remindersPageCount));
  }, [remindersPageCount]);

  useEffect(() => {
    if (pageSnapshot.restoring) return;
    setClientPage(1);
  }, [search, regionFilters, clientPageSize]);

  useEffect(() => {
    setClientPage((current) => Math.min(current, clientPageCount));
  }, [clientPageCount]);

  useEffect(() => {
    if (pageSnapshot.restoring) return;
    setDetailFeePage(1);
    setDetailPaymentPage(1);
    setDetailCostPage(1);
    setDetailInfoPage(1);
  }, [selected?.id, feeRecordSearch]);

  const focusedPaymentIds = selectedPayments.map(item => item.id).join('|');
  useEffect(() => {
    if (pageSnapshot.restoring || fundsSourceFocus?.type !== 'customerReceipt' && fundsSourceFocus?.type !== 'customerRefund') return;
    const index = selectedPayments.findIndex(item => item.id === fundsSourceFocus.id);
    if (index >= 0) setDetailPaymentPage(Math.floor(index / detailPaymentPageSize) + 1);
  }, [fundsSourceFocus?.type, fundsSourceFocus?.id, focusedPaymentIds, detailPaymentPageSize, selected?.id, feeRecordSearch]);

  useEffect(() => {
    if (pageSnapshot.restoring) return;
    setFeeRecordSearch("");
  }, [selected?.id]);

  useEffect(() => {
    setDetailFeePage((current) => Math.min(current, detailFeePageCount));
  }, [detailFeePageCount]);
  useEffect(() => {
    setDetailPaymentPage((current) =>
      Math.min(current, detailPaymentPageCount),
    );
  }, [detailPaymentPageCount]);
  useEffect(() => {
    if (pageSnapshot.restoring) return;
    setDetailCostPage(1);
  }, [costRecordSelection]);
  useEffect(() => {
    setDetailCostPage((current) => Math.min(current, detailCostPageCount));
  }, [detailCostPageCount]);
  useEffect(() => {
    setDetailInfoPage((current) => Math.min(current, detailInfoPageCount));
  }, [detailInfoPageCount]);

  useEffect(() => {
    if (!session || !serverHydrated) return;
    if (
      (recordTab === "fee" && !canViewFee) ||
      (recordTab === "payment" && !canViewPayment) ||
      (recordTab === "cost" && !canViewCost) ||
      (recordTab === "info" && !canViewInfo)
    )
      setRecordTab(preferredRecordTab);
  }, [session, serverHydrated, recordTab, canViewFee, canViewPayment, canViewCost, canViewInfo, preferredRecordTab]);

  useEffect(() => {
    if (!session) return;
    if (active === 'financial' && financialView === 'approvals') {
      setFinancialView('funds');
      return;
    }
    const canStay =
      active === "dashboard"
        ? canViewDashboard
        : active === 'financial' ? (financialView === 'funds' ? (canAccess('fundsView') || canAccess('fundsHistoryView')) : financialView === 'invoices' ? canAccess('invoiceLedgerView') : financialView === 'approvals' ? canAccess('financeApprovalView') : financialView === 'customerRefunds' ? canAccess('customerRefunds') : financialView === 'reminders' ? canAccess('financialCustomerReminders') : financialView === 'profit' ? canViewClientProfitAnalysis : financialView === 'customerPayments' ? canViewCostPaymentStatistics : canViewInventory && canAccess('inventoryCost') && canAccess(financialView === 'supplierPurchases' ? 'supplierPurchaseView' : financialView === 'supplierReturns' ? 'supplierReturnView' : 'financialSupplierAccounting')) : active === 'inventory' ? canViewInventory : active === "clients"
          ? canViewClients
          : active === "companyExpenses"
            ? canViewCompanyExpenses
            : active === "dailyExpenses"
              ? canViewDailyExpenses
              : active === "companyInfo"
                ? canViewCompanyInfo
                : active === 'payroll' ? canAccess('payroll') || canAccess('payrollOwn')
              : canViewUsers;
    if (!canStay && (canAccess('fundsView') || canAccess('fundsHistoryView'))) {
      setFinancialView('funds'); setActive('financial'); return;
    }
    if (!canStay && canAccess('customerRefunds') && !canViewDashboard && !canViewClients) {
      setFinancialView('customerRefunds');
      setActive('financial');
      return;
    }
    if (!canStay)
      setActive(
        canViewDashboard
          ? "dashboard"
          : canViewClients
            ? "clients"
            : canViewCompanyExpenses
              ? "companyExpenses"
              : canViewDailyExpenses
                ? "dailyExpenses"
                : canViewCompanyInfo
                  ? "companyInfo"
                : canAccess('payroll') || canAccess('payrollOwn') ? 'payroll' : "users",
      );
  }, [
    session?.id,
    session?.permissionGroupId,
    permissionGroups,
    active,
    financialView,
    canViewClientProfitAnalysis,
    canViewCostPaymentStatistics,
    canViewDashboard,
    canViewClients,
    canViewInventory,
    canViewCompanyExpenses,
    canViewDailyExpenses,
    canViewUsers,
  ]);

  useEffect(() => {
    if (!session) return;
    setClientsExpanded(false);
    setCompanyExpensesExpanded(false);
  }, [session?.id]);

  // 认证恢复完成后重置导航折叠状态，避免刷新时沿用旧页面状态。
  useEffect(() => {
    if (!authChecking && session) {
      setClientsExpanded(false);
      setCompanyExpensesExpanded(false);
    }
  }, [authChecking, session?.id]);

  useEffect(() => {
    if (!paymentModal || !formPayment.docId) return;
    const record = selectedRecords.find(
      (item) => item.docId === formPayment.docId,
    );
    if (record && !formPayment.expectedPaymentDate) {
      setFormPayment((current) => ({
        ...current,
        expectedPaymentDate: record.paymentDate || "",
      }));
    }
  }, [
    paymentModal,
    formPayment.docId,
    selectedRecords,
    formPayment.expectedPaymentDate,
  ]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        NAVIGATION_STORAGE_KEY,
        JSON.stringify({ active, selectedId, recordTab, inventoryView }),
      );
    } catch {
      // Navigation restoration is optional when browser storage is unavailable.
    }
  }, [active, selectedId, recordTab, inventoryView]);

  useEffect(() => {
    if (pageSnapshot.restoring) { previousClientsExpanded.current = clientsExpanded; return; }
    if (
      active !== "clients" ||
      clientsExpanded !== previousClientsExpanded.current
    )
      setSelectedId("");
    if (!clientsExpanded) {
      setExpandedGroups([]);
      setExpandedSubgroups([]);
    }
    previousClientsExpanded.current = clientsExpanded;
  }, [active, clientsExpanded]);

  useEffect(() => {
    if (!supplierModalOpen) return;
    const details = editingSupplier
      ? supplierDetails[editingSupplier]
      : undefined;
    setSupplierContact(details?.contact || "");
    setSupplierPhone(details?.phone || "");
  }, [supplierModalOpen, editingSupplier, supplierDetails]);

  useEffect(() => {
    const title = document.querySelector(".topbar h2");
    if (active === "clients" && title)
      title.textContent = selected ? "客户详情" : "客户管理";
    if (active === "users" && title) title.textContent = "权限管理";
    if (active === "companyExpenses" && title)
      title.textContent = "公司台账管理";
    if (active === "dailyExpenses" && title) title.textContent = "日常费用管理";
    if (active === "companyInfo" && title) title.textContent = "公司信息管理";
  }, [active, selected]);

  useEffect(() => {
    const permissionClasses = [
      "no-permission-dashboard",
      "no-permission-clients",
      "no-permission-users",
      "no-permission-fee",
      "no-permission-payment",
      "no-permission-cost",
      "no-permission-info",
    ];
    permissionClasses.forEach((className) =>
      document.body.classList.remove(className),
    );
    if (session) {
      if (!canViewDashboard)
        document.body.classList.add("no-permission-dashboard");
      if (!canViewClients) document.body.classList.add("no-permission-clients");
      if (!canViewUsers) document.body.classList.add("no-permission-users");
      if (!canViewFee) document.body.classList.add("no-permission-fee");
      if (!canViewPayment) document.body.classList.add("no-permission-payment");
      if (!canViewCost) document.body.classList.add("no-permission-cost");
    }
    return () =>
      permissionClasses.forEach((className) =>
        document.body.classList.remove(className),
      );
  }, [
    session?.id,
    canViewDashboard,
    canViewClients,
    canViewUsers,
    canViewFee,
    canViewPayment,
    canViewCost,
    canViewInfo,
  ]);

  const auditSearchEntries = useMemo(() => {
    const query = auditSearch.trim().toLocaleLowerCase();
    if (!query) return auditLogs;
    const actionLabels: Record<AuditAction, string> = {
      create: "新增",
      update: "修改",
      delete: "删除",
      security: "安全操作",
      send: "发送",
    };
    return auditLogs.filter((log) =>
      [
        log.createdAt,
        new Date(log.createdAt).toLocaleString("zh-CN", { hour12: false }),
        log.username,
        actionLabels[log.action],
        log.entity,
        log.summary,
      ].some((value) => value.toLocaleLowerCase().includes(query)),
    );
  }, [auditLogs, auditSearch]);
  const { pageCount: auditPageCount, entries: auditPageEntries } = usePagination(
    auditSearchEntries,
    auditPage,
    auditPageSize,
  );
  const auditPagination = (
    <DashboardPagination
      total={auditSearchEntries.length}
      page={auditPage}
      pageSize={auditPageSize}
      pageCount={auditPageCount}
      onPageChange={setAuditPage}
      onPageSizeChange={setAuditPageSize}
    />
  );
  useEffect(() => {
    setAuditPage((current) => Math.min(current, auditPageCount));
  }, [auditPageCount]);

  if (authChecking) return null;

  if (!session)
    return (
      <div className="login-page">
        <div className="login-panel">
          <div className="login-brand">
            <div className="brand-mark">
              <CircleDollarSign size={22} />
            </div>
            <div>
              <strong>OA帮</strong>
              <span>费用客户管理系统</span>
            </div>
          </div>
          <div className="login-copy">
            <p className="eyebrow">SECURE WORKSPACE</p>
            <h1>
              让每一笔维护费
              <br />
              <em>清晰可追溯</em>
            </h1>
            <p>集中管理客户、服务周期与收款记录，实时掌握应收余额。</p>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const response = await apiFetch("/api/auth/login", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    identifier: login.identifier,
                    password: login.password,
                  }),
                });
                const result = (await response.json()) as {
                  user?: User;
                  error?: string;
                };
                if (!response.ok || !result.user) {
                  setLoginError("登录信息或密码不正确");
                  return;
                }
                setLoginError("");
                setLogin({ identifier: "", password: "" });
                pageHistory?.reset();
                setActive("dashboard");
                setSelectedId("");
                setClientsExpanded(false);
                setCompanyExpensesExpanded(false);
                setInventoryExpanded(false);
                setExpandedGroups([]);
                setExpandedSubgroups([]);
                setMobileNavOpen(false);
                closeAccountMenu();
                setSession(result.user);
              } catch {
                setLoginError("登录服务暂时不可用");
              }
            }}
          >
            <label>
              用户名
              <input
                type="text"
                value={login.identifier}
                placeholder="用户名 / 邮箱 / 手机号"
                autoComplete="username"
                onChange={(e) => {
                  setLogin({ ...login, identifier: e.target.value });
                  setLoginError("");
                }}
              />
            </label>
            <label>
              登录密码
              <div className="login-password-field">
                <input
                  type={loginPasswordVisible ? "text" : "password"}
                  value={login.password}
                  autoComplete="current-password"
                  onChange={(e) => {
                    setLogin({ ...login, password: e.target.value });
                    setLoginError("");
                  }}
                />
                <button
                  type="button"
                  className="login-password-toggle"
                  onClick={() => setLoginPasswordVisible((current) => !current)}
                  aria-label={loginPasswordVisible ? "隐藏密码" : "显示密码"}
                  title={loginPasswordVisible ? "隐藏密码" : "显示密码"}
                >
                  {loginPasswordVisible ? (
                    <EyeOff size={17} />
                  ) : (
                    <Eye size={17} />
                  )}
                </button>
              </div>
            </label>
            {loginError && (
              <div className="login-error" role="alert">
                {loginError}
              </div>
            )}
            <button className="primary-btn login-btn">
              <ShieldCheck size={17} />
              进入工作台
            </button>
          </form>
          <div className="login-foot">支持使用用户名、邮箱或手机号登录</div>
        </div>
        <div className="login-aside" aria-hidden="true" />
      </div>
    );

  function openClient(c: Client | "new") {
    if (c === "new" ? !canCreateClient : !canEditClient) {
      notify("当前角色没有此操作权限");
      return;
    }
    const customerTypeId =
      c === "new" ? (clientGroups[0]?.id ?? "") : c.customerTypeId || c.groupId;
    setClientModal(c);
    setFormClient(
      c === "new"
        ? {
            name: "",
            company: "",
            phone: "",
            email: "",
            startDate: "",
            endDate: "",
            province: defaultProvince,
            city: defaultCity,
            district: defaultDistrict,
            customerTypeId,
            groupId: customerTypeId,
            subgroupId: "",
          }
        : {
            name: c.name,
            company: c.company,
            phone: c.phone,
            email: c.email,
            startDate: c.startDate,
            endDate: c.endDate,
            province: c.province || "",
            city: c.city || "",
            district: c.district || "",
            customerTypeId,
            groupId: customerTypeId,
            subgroupId: c.subgroupId || "",
          },
    );
  }
  function addGroup() {
    if (!canManageClientGroups) {
      notify("当前角色没有分组管理权限");
      return;
    }
    const name = groupName.trim();
    if (!name || clientGroups.some((group) => group.name === name)) return;
    const id = "g" + Date.now();
    setClientGroups((current) =>
      current.some((group) => group.name === name)
        ? current
        : [...current, { id, name }],
    );
    setGroupName("");
    recordAudit("create", "客户分组", `新增分组：${name}`, id);
    notify("客户分组已添加");
  }
  function saveGroupEdit() {
    if (!canManageClientGroups) {
      notify("当前角色没有分组管理权限");
      return;
    }
    const name = groupName.trim();
    if (
      !editingGroupId ||
      !name ||
      clientGroups.some(
        (group) => group.id !== editingGroupId && group.name === name,
      )
    )
      return;
    setClientGroups((current) =>
      current.map((group) =>
        group.id === editingGroupId ? { ...group, name } : group,
      ),
    );
    setGroupName("");
    recordAudit("update", "客户分组", `修改分组：${name}`, editingGroupId);
    setEditingGroupId(null);
    notify("客户分组已更新");
  }
  function openGroupManager() {
    if (!canManageClientGroups) {
      notify("当前角色没有分组管理权限");
      return;
    }
    setEditingGroupId(null);
    setGroupName("");
    setGroupModalOpen(true);
  }
  function removeGroup(id: string) {
    if (!canManageClientGroups) {
      notify("当前角色没有分组管理权限");
      return;
    }
    if (clients.some((client) => client.groupId === id)) {
      notify("该分组有客户信息，不能删除");
      return;
    }
    if (clientSubgroups.some((subgroup) => subgroup.groupId === id)) {
      notify("该分组有二级分类，不能删除");
      return;
    }
    if (!confirm("确定删除该客户分类吗？")) return;
    const name = clientGroups.find((group) => group.id === id)?.name ?? id;
    setClientGroups((current) => current.filter((group) => group.id !== id));
    if (editingGroupId === id) {
      setEditingGroupId(null);
      setGroupName("");
    }
    recordAudit("delete", "客户分组", `删除分组：${name}`, id);
    notify("客户分组已删除");
  }
  function openSubgroupEditor(groupId: string, subgroup?: ClientSubgroup) {
    setSubgroupParentId(groupId);
    setEditingSubgroupId(subgroup?.id ?? null);
    setSubgroupName(subgroup?.name ?? "");
  }
  function saveSubgroup() {
    if (!canManageClientGroups || !subgroupParentId) {
      notify("当前角色没有分组管理权限");
      return;
    }
    const name = subgroupName.trim();
    if (
      !name ||
      clientSubgroups.some(
        (subgroup) =>
          subgroup.groupId === subgroupParentId &&
          subgroup.id !== editingSubgroupId &&
          subgroup.name === name,
      )
    ) {
      notify("请输入不重复的二级分类名称");
      return;
    }
    if (editingSubgroupId) {
      setClientSubgroups((current) =>
        current.map((subgroup) =>
          subgroup.id === editingSubgroupId ? { ...subgroup, name } : subgroup,
        ),
      );
      recordAudit(
        "update",
        "客户二级分类",
        `修改二级分类：${name}`,
        editingSubgroupId,
      );
      notify("二级分类已更新");
    } else {
      const id = "sg" + Date.now();
      setClientSubgroups((current) => [
        ...current,
        { id, groupId: subgroupParentId, name },
      ]);
      recordAudit("create", "客户二级分类", `新增二级分类：${name}`, id);
      notify("二级分类已添加");
    }
    setSubgroupName("");
    setSubgroupParentId(null);
    setEditingSubgroupId(null);
  }
  function moveSubgroup(id: string, direction: -1 | 1) {
    if (!canManageClientGroups) return;
    setClientSubgroups((current) => {
      const item = current.find((subgroup) => subgroup.id === id);
      if (!item) return current;
      const positions = current
        .map((subgroup, index) =>
          subgroup.groupId === item.groupId ? index : -1,
        )
        .filter((index) => index >= 0);
      const index = positions.findIndex(
        (position) => current[position].id === id,
      );
      const target = index + direction;
      if (index < 0 || target < 0 || target >= positions.length) return current;
      const next = [...current];
      [next[positions[index]], next[positions[target]]] = [
        next[positions[target]],
        next[positions[index]],
      ];
      return next;
    });
    recordAudit(
      "update",
      "客户二级分类",
      `调整二级分类排序：${clientSubgroups.find((item) => item.id === id)?.name ?? id}`,
      id,
    );
  }
  function removeSubgroup(subgroup: ClientSubgroup) {
    if (!canManageClientGroups) {
      notify("当前角色没有分组管理权限");
      return;
    }
    if (clients.some((client) => client.subgroupId === subgroup.id)) {
      notify("该二级分类有客户信息，不能删除");
      return;
    }
    if (!confirm(`确定删除二级分类“${subgroup.name}”吗？`)) return;
    setClientSubgroups((current) =>
      current.filter((item) => item.id !== subgroup.id),
    );
    if (editingSubgroupId === subgroup.id) {
      setSubgroupName("");
      setSubgroupParentId(null);
      setEditingSubgroupId(null);
    }
    recordAudit(
      "delete",
      "客户二级分类",
      `删除二级分类：${subgroup.name}`,
      subgroup.id,
    );
    notify("二级分类已删除");
  }
  const regionLevelLabels: Record<RegionLevel, string> = {
    province: "省份/直辖市",
    city: "地市",
    district: "区/县",
  };
  function openRegionManager(level: RegionLevel) {
    if (!canManageRegionLevel(level)) {
      notify(`当前角色没有${regionLevelLabels[level]}分类管理权限`);
      return;
    }
    const province =
      regionFilters.province || Object.keys(regionCatalog)[0] || "";
    const city =
      regionFilters.city || Object.keys(regionCatalog[province] || {})[0] || "";
    setRegionManager({ level, province, city });
    setRegionName("");
    setEditingRegionName(null);
  }
  function getManagedRegionItems(
    manager: { level: RegionLevel; province: string; city: string } | null,
  ) {
    if (!manager) return [];
    if (manager.level === "province") return Object.keys(regionCatalog);
    if (manager.level === "city")
      return Object.keys(regionCatalog[manager.province] || {});
    return regionCatalog[manager.province]?.[manager.city] || [];
  }
  function updateRegionManagerParent(
    field: "province" | "city",
    value: string,
  ) {
    if (!regionManager) return;
    if (field === "province") {
      setRegionManager({
        ...regionManager,
        province: value,
        city: Object.keys(regionCatalog[value] || {})[0] || "",
      });
    } else {
      setRegionManager({ ...regionManager, city: value });
    }
    setRegionName("");
    setEditingRegionName(null);
  }
  function saveRegionCategory() {
    if (!regionManager || !canManageRegionLevel(regionManager.level)) return;
    const name = regionName.trim();
    if (!name) {
      notify(`请输入${regionLevelLabels[regionManager.level]}名称`);
      return;
    }
    const items = getManagedRegionItems(regionManager);
    if (items.some((item) => item !== editingRegionName && item === name)) {
      notify("分类名称已存在");
      return;
    }
    const oldName = editingRegionName;
    setRegionCatalog((current) => {
      const next = JSON.parse(JSON.stringify(current)) as RegionCatalog;
      if (regionManager.level === "province") {
        if (oldName) {
          next[name] = next[oldName] || {};
          delete next[oldName];
        } else next[name] = {};
      } else if (regionManager.level === "city") {
        next[regionManager.province] = {
          ...(next[regionManager.province] || {}),
        };
        if (oldName) {
          next[regionManager.province][name] =
            next[regionManager.province][oldName] || [];
          delete next[regionManager.province][oldName];
        } else next[regionManager.province][name] = [];
      } else {
        next[regionManager.province] = {
          ...(next[regionManager.province] || {}),
        };
        next[regionManager.province][regionManager.city] = [
          ...(next[regionManager.province][regionManager.city] || []),
        ];
        if (oldName)
          next[regionManager.province][regionManager.city] = next[
            regionManager.province
          ][regionManager.city].map((item) => (item === oldName ? name : item));
        else next[regionManager.province][regionManager.city].push(name);
      }
      return next;
    });
    if (oldName) {
      const managedProvince = regionManager.province;
      const managedCity = regionManager.city;
      setClients((current) =>
        current.map((client) => {
          const matches =
            regionManager.level === "province"
              ? client.province === oldName
              : regionManager.level === "city"
                ? client.province === managedProvince && client.city === oldName
                : client.province === managedProvince &&
                  client.city === managedCity &&
                  client.district === oldName;
          return matches
            ? {
                ...client,
                ...(regionManager.level === "province"
                  ? { province: name }
                  : regionManager.level === "city"
                    ? { city: name }
                    : { district: name }),
              }
            : client;
        }),
      );
      setRegionFilters((current) => ({
        ...current,
        ...(regionManager.level === "province" && current.province === oldName
          ? { province: name, city: "", district: "" }
          : {}),
        ...(regionManager.level === "city" &&
        current.province === managedProvince &&
        current.city === oldName
          ? { city: name, district: "" }
          : {}),
        ...(regionManager.level === "district" &&
        current.province === managedProvince &&
        current.city === managedCity &&
        current.district === oldName
          ? { district: name }
          : {}),
      }));
      setRegionManager((current) => {
        if (!current) return current;
        if (
          regionManager.level === "city" &&
          current.level === "city" &&
          current.province === managedProvince &&
          current.city === oldName
        )
          return { ...current, city: name };
        if (
          regionManager.level === "province" &&
          current.level === "province" &&
          current.province === oldName
        )
          return { ...current, province: name };
        return current;
      });
      notify(`${regionLevelLabels[regionManager.level]}已修改`);
    } else notify(`${regionLevelLabels[regionManager.level]}已添加`);
    setRegionName("");
    setEditingRegionName(null);
  }
  function removeRegionCategory(name: string) {
    if (!regionManager || !canManageRegionLevel(regionManager.level)) return;
    const inUse = clients.some((client) =>
      regionManager.level === "province"
        ? client.province === name
        : regionManager.level === "city"
          ? client.province === regionManager.province && client.city === name
          : client.province === regionManager.province &&
            client.city === regionManager.city &&
            client.district === name,
    );
    if (inUse) {
      notify("该地区分类已有客户使用，不能删除");
      return;
    }
    if (
      !confirm(`确定删除${regionLevelLabels[regionManager.level]}“${name}”吗？`)
    )
      return;
    setRegionCatalog((current) => {
      const next = JSON.parse(JSON.stringify(current)) as RegionCatalog;
      if (regionManager.level === "province") delete next[name];
      else if (regionManager.level === "city") {
        if (next[regionManager.province])
          delete next[regionManager.province][name];
      } else if (next[regionManager.province]?.[regionManager.city])
        next[regionManager.province][regionManager.city] = next[
          regionManager.province
        ][regionManager.city].filter((item) => item !== name);
      return next;
    });
    if (editingRegionName === name) {
      setEditingRegionName(null);
      setRegionName("");
    }
    notify(`${regionLevelLabels[regionManager.level]}已删除`);
  }
  function openRecord(record: RecordItem | "new") {
    attachmentUploadGeneration.current += 1;
    recordNewUploadIds.current.clear();
    if (record === "new") {
      setFormRecord({
        invoiceStatus: "notRequired",
        start: selected?.startDate ?? "",
        end: toLocalDateTimeInputValue().slice(0, 10),
        recordDate: toLocalDateTimeInputValue().slice(0, 10),
        fee: "0",
        paid: "0",
        paymentDate: toLocalDateTimeInputValue().slice(0, 10),
        method: "",
        feeType: "",
        employee: "",
        projectName: "",
        note: "",
      });
      setSavedAttachments([]);
    } else {
      setFormRecord({
        invoiceStatus: record.invoiceRequirement?.status === 'required' ? record.invoiceRequirement.invoiceType || 'required' : record.invoiceRequirement?.status || "unknown",
        start: record.start,
        end: record.end,
        recordDate: record.recordDate || record.start,
        fee: String(record.fee),
        paid: String(record.paid),
        paymentDate: record.paymentDate,
        method: record.method,
        feeType: record.feeType || feeTypes[0] || "",
        employee: record.employee || employees[0] || "",
        projectName: record.projectName || "",
        note: record.note,
      });
      setSavedAttachments(normalizeAttachments(record.attachments));
    }
    setPendingAttachments([]);
    setAttachmentsToDelete([]);
    setRecordModal(record);
  }
  function closeRecordModal() {
    attachmentUploadGeneration.current += 1;
    pendingAttachments.forEach((attachment) =>
      URL.revokeObjectURL(attachment.previewUrl),
    );
    void Promise.all(
      [...recordNewUploadIds.current].map((id) =>
        apiFetch(`/api/uploads/${encodeURIComponent(id)}`, {
          method: "DELETE",
        }).catch(() => null),
      ),
    );
    recordNewUploadIds.current.clear();
    setPendingAttachments([]);
    setSavedAttachments([]);
    setAttachmentsToDelete([]);
    setRecordModal(null);
  }
  function collectPendingAttachments(
    event: React.ChangeEvent<HTMLInputElement>,
    existingAttachments: Array<Attachment | PendingAttachment>,
  ) {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    if (!files.length) return [];
    const unsupported = files.find((file) => !isSupportedAttachment(file));
    if (unsupported) {
      notify(
        `不支持上传 ${unsupported.name}，请选择图片、PDF、Word、Excel 或文本文件`,
      );
      return [];
    }
    const oversized = files.find((file) => file.size > MAX_ATTACHMENT_SIZE);
    if (oversized) {
      notify(`附件 ${oversized.name} 超过 100 MB，无法上传`);
      return [];
    }
    const totalSize =
      existingAttachments.reduce(
        (total, attachment) => total + attachment.size,
        0,
      ) + files.reduce((total, file) => total + file.size, 0);
    if (totalSize > MAX_ATTACHMENTS_TOTAL_SIZE) {
      notify("单条记录的附件总大小不能超过 200 MB");
      return [];
    }
    return files.map((file, index) => ({
      id: `pending-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      previewUrl: URL.createObjectURL(file),
      name: file.name,
      size: file.size,
      progress: 0,
      status: "uploading" as const,
    }));
  }
  function uploadSelectedAttachments(
    attachments: PendingAttachment[],
    setPending: React.Dispatch<React.SetStateAction<PendingAttachment[]>>,
    setSaved: React.Dispatch<React.SetStateAction<Attachment[]>>,
    newUploadIds: React.MutableRefObject<Set<string>>,
  ) {
    const generation = attachmentUploadGeneration.current;
    void Promise.all(
      attachments.map(async (pending) => {
        try {
          const uploaded = await uploadAttachment(pending.file, (progress) =>
            setPending((current) =>
              current.map((item) =>
                item.id === pending.id ? { ...item, progress } : item,
              ),
            ),
          );
          if (generation !== attachmentUploadGeneration.current) {
            await apiFetch(`/api/uploads/${encodeURIComponent(uploaded.id)}`, {
              method: "DELETE",
            }).catch(() => null);
            URL.revokeObjectURL(pending.previewUrl);
            return;
          }
          newUploadIds.current.add(uploaded.id);
          URL.revokeObjectURL(pending.previewUrl);
          setPending((current) =>
            current.filter((item) => item.id !== pending.id),
          );
          setSaved((current) => [...current, uploaded]);
        } catch (error) {
          setPending((current) =>
            current.map((item) =>
              item.id === pending.id
                ? {
                    ...item,
                    status: "error",
                    error: error instanceof Error ? error.message : "上传失败",
                  }
                : item,
            ),
          );
        }
      }),
    );
  }
  function handleRecordAttachments(event: React.ChangeEvent<HTMLInputElement>) {
    const attachments = collectPendingAttachments(event, [
      ...savedAttachments,
      ...pendingAttachments,
    ]);
    if (attachments.length) {
      setPendingAttachments((current) => [...current, ...attachments]);
      uploadSelectedAttachments(
        attachments,
        setPendingAttachments,
        setSavedAttachments,
        recordNewUploadIds,
      );
    }
  }
  function removePendingAttachment(id: string) {
    setPendingAttachments((current) => {
      const removed = current.find((attachment) => attachment.id === id);
      if (removed) URL.revokeObjectURL(removed.previewUrl);
      if (removed?.uploadedId)
        void apiFetch(
          `/api/uploads/${encodeURIComponent(removed.uploadedId)}`,
          { method: "DELETE" },
        ).catch(() => null);
      return current.filter((attachment) => attachment.id !== id);
    });
  }
  function removeSavedAttachment(attachment: Attachment) {
    setSavedAttachments((current) =>
      current.filter((item) => item.id !== attachment.id),
    );
    setAttachmentsToDelete((current) =>
      current.some((item) => item.id === attachment.id)
        ? current
        : [...current, attachment],
    );
  }
  async function saveRecord() {
    const fee = Number(formRecord.fee) || 0,
      paid = Number(formRecord.paid) || 0;
    // Date inputs can update their DOM value before React receives the change event.
    // Read the live values at submit time so edits are never lost.
    const recordDate = String(
      recordDateInput.current
        ? recordDateInput.current.value
        : formRecord.recordDate || "",
    ).trim();
    const paymentDate = String(
      recordPaymentDateInput.current
        ? recordPaymentDateInput.current.value
        : formRecord.paymentDate || "",
    ).trim();
    if (!selected) {
      notify("请先选择客户");
      return;
    }
    if (!fee || fee <= 0) {
      notify("请输入大于 0 的费用金额");
      return;
    }
    if (!recordDate) {
      notify("请选择开始时间");
      return;
    }
    if (formRecord.end && formRecord.end < recordDate) {
      notify("结束时间不能早于开始时间");
      return;
    }
    if (!formRecord.employee) {
      notify("请选择业务经理");
      return;
    }
    if (!formRecord.feeType) {
      notify("请选择费用类型");
      return;
    }
    if (pendingAttachments.length) {
      notify("请等待附件上传完成");
      return;
    }
    setRecordSaving(true);
    try {
      const attachments = [...savedAttachments];
      const details = {
        start: recordDate,
        end: formRecord.end || recordDate,
        recordDate,
        fee,
        paid,
        paymentDate,
        method: formRecord.method,
        feeType: formRecord.feeType,
        employee: formRecord.employee,
        projectName: formRecord.projectName.trim(),
        ...(!(recordModal && recordModal !== "new" && recordModal.sourceId)
          && (formRecord.invoiceStatus !== "unknown" || recordModal && recordModal !== "new" && recordModal.invoiceRequirement)
          ? { invoiceRequirement: invoiceRequirement(formRecord.invoiceStatus) } : {}),
        note: formRecord.note.trim(),
        attachments,
      };
      if (recordModal === "new") {
        const id = "r" + Date.now();
        const docId = makeDocId(recordDate, records);
        feeOperations.addRecord({ id, docId, clientId: selected.id, ...details });
        recordAudit(
          "create",
          "费用明细",
          `新增费用明细：${selected.company}，单据ID ${docId}，${money(fee)}`,
          id,
        );
        notify("费用明细已添加");
      } else if (recordModal) {
        const changes: string[] = [];
        const addChange = (label: string, before: unknown, after: unknown) => {
          const oldValue = String(before ?? '').trim() || '未填写';
          const newValue = String(after ?? '').trim() || '未填写';
          if (oldValue !== newValue) changes.push(`${label}：${oldValue} → ${newValue}`);
        };
        addChange('开始时间', recordModal.recordDate || recordModal.start, details.recordDate);
        addChange('结束时间', recordModal.end, details.end);
        addChange('费用金额', recordModal.fee, details.fee);
        addChange('费用类型', recordModal.feeType, details.feeType);
        addChange('业务经理', recordModal.employee, details.employee);
        addChange('项目名称', recordModal.projectName, details.projectName);
        addChange('备注', recordModal.note, details.note);
        if ('invoiceRequirement' in details) {
          const invoiceLabel = (value?: { status: string; invoiceType?: string | null }) =>
            value?.status === 'required' ? (value.invoiceType || '需要发票') : value?.status === 'notRequired' ? '不需要发票' : '未选择';
          addChange('客户发票要求', invoiceLabel(recordModal.invoiceRequirement), invoiceLabel(details.invoiceRequirement));
        }
        const oldAttachments = recordModal.attachments || [];
        const added = attachments.filter((item) => !oldAttachments.some((old) => old.id === item.id));
        const removed = oldAttachments.filter((item) => !attachments.some((current) => current.id === item.id));
        if (added.length) changes.push(`新增附件：${added.map((item) => item.name).join('、')}`);
        if (removed.length) changes.push(`移除附件：${removed.map((item) => item.name).join('、')}`);
        feeOperations.updateRecord(recordModal.id, details);
        recordAudit(
          "update",
          "费用明细",
          `修改费用明细：${selected.company}，单据ID ${recordModal.docId}；${changes.length ? changes.join('；') : '未检测到字段变化'}`,
          recordModal.id,
        );
        notify("费用明细已更新");
      }
      const deletionResults = await Promise.all(
        attachmentsToDelete.map((attachment) =>
          apiFetch(`/api/uploads/${encodeURIComponent(attachment.id)}`, {
            method: "DELETE",
          }).catch(() => null),
        ),
      );
      if (
        deletionResults.some(
          (response) => response && !response.ok && response.status !== 404,
        )
      )
        notify("费用明细已保存，但部分旧附件删除失败");
      recordNewUploadIds.current.clear();
      closeRecordModal();
    } catch {
      notify("附件上传失败，请检查文件后重试");
    } finally {
      setRecordSaving(false);
    }
  }
  function openPaymentModal(docId?: string) {
    setPaymentError('');
    if (paymentSaveUnconfirmed.current) {
      notify("上一笔回款保存结果尚未确认，请在原窗口重试保存");
      setPaymentModal(true);
      return;
    }
    paymentDraftId.current = crypto.randomUUID();
    setReceiptSplits([{ accountId: '', amount: '' }]);
    attachmentUploadGeneration.current += 1;
    paymentNewUploadIds.current.clear();
    setEditingPaymentId(null);
    const unpaidRecord = docId
      ? selectedRecords.find(
          (record) => record.docId === docId && record.fee > paidFor(record),
        )
      : selectedRecords.find((record) => record.fee > paidFor(record));
    setFormPayment({
      docId: unpaidRecord?.docId ?? "",
      paymentDate: toLocalDateTimeInputValue().slice(0, 10),
      expectedPaymentDate: unpaidRecord?.paymentDate ?? "",
      method: "",
      amount: "",
      note: "",
    });
    setPendingPaymentAttachments([]);
    setSavedPaymentAttachments([]);
    setPaymentAttachmentsToDelete([]);
    setPaymentModal(true);
  }
  function openPaymentEdit(payment: PaymentItem) {
    setPaymentError('');
    if (paymentSaveUnconfirmed.current) {
      notify("存在未确认回款，请先点击“处理未确认回款”核实原请求，再编辑本条记录");
      return;
    }
    paymentDraftId.current = payment.id;
    attachmentUploadGeneration.current += 1;
    paymentNewUploadIds.current.clear();
    setEditingPaymentId(payment.id);
    setReceiptSplits([{ accountId: payment.receiptReview?.accountId || '', amount: String(payment.amount) }]);
    const linkedRecord = selectedRecords.find(
      (record) => record.docId === payment.docId,
    );
    setFormPayment({
      docId: payment.docId,
      paymentDate: payment.paymentDate,
      expectedPaymentDate:
        payment.expectedPaymentDate || linkedRecord?.paymentDate || "",
      method: payment.method,
      amount: String(payment.amount),
      note: payment.note,
    });
    setPendingPaymentAttachments([]);
    setSavedPaymentAttachments(
      Array.isArray(payment.attachments) ? payment.attachments : [],
    );
    setPaymentAttachmentsToDelete([]);
    setPaymentModal(true);
  }
  function closePaymentModal() {
    if (paymentSaveRunning.current) return;
    if (paymentSaveUnconfirmed.current) {
      // Preserve the pending request and uploads when hiding an uncertain save.
      setPaymentModal(false);
      notify("窗口已关闭，待确认回款已保留，重新打开可继续处理");
      return;
    }
    attachmentUploadGeneration.current += 1;
    pendingPaymentAttachments.forEach((attachment) =>
      URL.revokeObjectURL(attachment.previewUrl),
    );
    void Promise.all(
      [...paymentNewUploadIds.current].map((id) =>
        apiFetch(`/api/uploads/${encodeURIComponent(id)}`, {
          method: "DELETE",
        }).catch(() => null),
      ),
    );
    paymentNewUploadIds.current.clear();
    setPendingPaymentAttachments([]);
    setSavedPaymentAttachments([]);
    setPaymentAttachmentsToDelete([]);
    setPaymentModal(false);
    setEditingPaymentId(null);
  }
  function handlePaymentAttachments(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const attachments = collectPendingAttachments(event, [
      ...savedPaymentAttachments,
      ...pendingPaymentAttachments,
    ]);
    if (attachments.length) {
      setPendingPaymentAttachments((current) => [...current, ...attachments]);
      uploadSelectedAttachments(
        attachments,
        setPendingPaymentAttachments,
        setSavedPaymentAttachments,
        paymentNewUploadIds,
      );
    }
  }
  function removePendingPaymentAttachment(id: string) {
    setPendingPaymentAttachments((current) => {
      const removed = current.find((attachment) => attachment.id === id);
      if (removed) URL.revokeObjectURL(removed.previewUrl);
      if (removed?.uploadedId)
        void apiFetch(
          `/api/uploads/${encodeURIComponent(removed.uploadedId)}`,
          { method: "DELETE" },
        ).catch(() => null);
      return current.filter((attachment) => attachment.id !== id);
    });
  }
  function removeSavedPaymentAttachment(attachment: Attachment) {
    setSavedPaymentAttachments((current) =>
      current.filter((item) => item.id !== attachment.id),
    );
    setPaymentAttachmentsToDelete((current) =>
      current.some((item) => item.id === attachment.id)
        ? current
        : [...current, attachment],
    );
  }
  async function useSavedPayment() {
    if (paymentSaveRunning.current || !paymentDraftId.current || !selected?.id || !legacyPaymentPending.current) return;
    if (!confirm('使用服务器已保存的原回款，放弃本窗口尚未保存的修改？不会新增收款或改变账户余额。')) return;
    paymentSaveRunning.current = true;
    setPaymentSaving(true);
    try {
      await serverSync.restoreSavedPayment(paymentDraftId.current, selected.id);
      paymentSaveUnconfirmed.current = false;
      legacyPaymentPending.current = false;
      setPaymentError('');
      setPaymentModal(false);
      notify('已保留服务器原回款，未确认状态已解除，未新增收款');
    } catch (error) {
      setPaymentError(error instanceof Error ? error.message : '无法读取原回款，待确认内容已保留');
    } finally {
      paymentSaveRunning.current = false;
      setPaymentSaving(false);
    }
  }
  async function savePayment(openInvoices = false) {
    if (paymentSaveRunning.current) return;
    setPaymentError('');
    const reportPaymentError = (message: string) => {
      setPaymentError(message);
      notify(message);
    };
    if (receiptPending.current) {
      if (!session?.id || !(receiptPending.current.reviewVersion === undefined ? canCreatePayment : canEditPaymentRecord)) { reportPaymentError('当前权限无法重试原回款'); return; }
      const command = receiptPending.current;
      setPaymentSaving(true); paymentSaveRunning.current = true;
      try {
        await serverSync.receivePayment(command);
        clearCustomerReceiptRecovery(window.sessionStorage, session.id, command.operationId);
        receiptPending.current = null; setReceiptRecoveryPending(false);
        paymentSaveUnconfirmed.current = false;
        paymentSaveRunning.current = false;
        closePaymentModal();
        notify('回款已保存');
        if (openInvoices && canAccess('invoiceLedgerView')) {
          const sources = findPaymentInvoiceSources(records, { clientId: command.payment.clientId, docId: command.payment.docId });
          if (sources.length === 1) setBusinessInvoiceSource({ sourceType: 'fee', sourceId: sources[0].id, documentId: sources[0].docId });
          else setPaymentInvoiceSources(sources);
        }
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status === 400 || status === 409) {
          try {
            clearCustomerReceiptRecovery(window.sessionStorage, session.id, command.operationId);
            receiptPending.current = null; setReceiptRecoveryPending(false); paymentSaveUnconfirmed.current = false;
            setReceiptAccountRevision(value => value + 1);
          } catch { /* Keep the original request locked if cleanup fails. */ }
        }
        reportPaymentError(error instanceof Error ? error.message : '回款结果尚未确认，请重试原请求');
      } finally { paymentSaveRunning.current = false; setPaymentSaving(false); }
      return;
    }
    const record = selectedRecords.find(
      (item) => item.docId === formPayment.docId,
    );
    const amount = Number(formPayment.amount) || 0;
    const missing: string[] = [];
    if (!record) {
      reportPaymentError("请选择欠款单据");
      return;
    }
    const clientId = selected?.id;
    const clientCompany = selected?.company ?? "";
    if (!clientId) {
      reportPaymentError("请先选择客户");
      return;
    }
    if (!formPayment.paymentDate) missing.push("收款时间");
    if (!formPayment.expectedPaymentDate) missing.push("预计支付时间");
    if (!formPayment.method) missing.push("收款方式");
    if (!amount) missing.push("收款金额");
    if (!formPayment.note.trim()) missing.push("备注信息");
    if (missing.length) {
      reportPaymentError(`请填写：${missing.join("、")}`);
      return;
    }
    if (pendingPaymentAttachments.length) {
      reportPaymentError("请等待附件上传完成");
      return;
    }
    const editingPayment = paymentDraftId.current
      ? payments.find((payment) => payment.id === paymentDraftId.current)
      : undefined;
    const remaining =
      record.fee -
      (paidFor(record) -
        (editingPayment?.docId === record.docId ? editingPayment.amount : 0));
    if (amount > remaining) {
      reportPaymentError(`回款金额不能超过欠款 ${money(remaining)}`);
      return;
    }
    let funds: CustomerReceiptCommand['funds'] | undefined;
    if (!legacyPaymentPending.current && formPayment.method !== '来往顶账') {
      try {
        const amountMinor = fundsDecimalToMinor(formPayment.amount);
        const available = receiptAccounts?.accounts.filter(account => account.enabled && account.effectiveRights?.includes('post')) || [];
        if (!receiptAccounts || !available.length) throw new Error(receiptAccountError || '没有可收款资金账户，请先配置账户及入账权限');
        const splits = [{ accountId: receiptSplits[0]?.accountId || '', amountMinor }];
        if (amountMinor <= 0 || splits.some(split => !available.some(account => account.id === split.accountId))) throw new Error('请选择可收款资金账户并填写大于0的收款金额');
        funds = { version: receiptAccounts.version, splits };
      } catch (error) { reportPaymentError(error instanceof Error ? error.message : '收款账户不正确'); return; }
    }
    setPaymentSaving(true);
    paymentSaveRunning.current = true;
    try {
      const attachments = [...savedPaymentAttachments];
      const id = editingPaymentId || paymentDraftId.current || crypto.randomUUID();
      paymentDraftId.current = id;
      if (funds) {
        if (!session?.id) throw new Error('登录状态已变更');
        const command: CustomerReceiptCommand = { operationId: editingPaymentId ? crypto.randomUUID() : id, ...(editingPaymentId ? { reviewVersion: editingPayment?.receiptReview?.version || 0 } : {}), payment: { id, clientId, docId: record.docId, paymentDate: formPayment.paymentDate, expectedPaymentDate: formPayment.expectedPaymentDate, method: formPayment.method, amount, note: formPayment.note.trim(), attachments }, funds };
        writeCustomerReceiptRecovery(window.sessionStorage, session.id, command);
        receiptPending.current = command; setReceiptRecoveryPending(true);
        paymentNewUploadIds.current.clear();
        paymentSaveUnconfirmed.current = true;
        try { await serverSync.receivePayment(command); }
        catch (error) {
          const status = (error as { status?: number }).status;
          if (status === 400 || status === 409) {
            clearCustomerReceiptRecovery(window.sessionStorage, session.id, command.operationId);
            receiptPending.current = null; setReceiptRecoveryPending(false); paymentSaveUnconfirmed.current = false;
            setReceiptAccountRevision(value => value + 1);
          }
          throw error;
        }
        clearCustomerReceiptRecovery(window.sessionStorage, session.id, command.operationId);
        receiptPending.current = null; setReceiptRecoveryPending(false);
      } else {
        paymentNewUploadIds.current.clear();
        paymentSaveUnconfirmed.current = true;
        await serverSync.savePayment({ ...editingPayment, ...formPayment, id, clientId, docId: record.docId, note: formPayment.note.trim(), amount, attachments }, !!editingPaymentId);
      }
      paymentSaveUnconfirmed.current = false;
      legacyPaymentPending.current = false;
      if (editingPaymentId) {
        recordAudit(
          "update",
          "回款明细",
          `修改回款：${clientCompany}，单据ID ${formPayment.docId}，${money(amount)}`,
          editingPaymentId,
        );
        notify("回款明细已更新");
      } else {
        recordAudit(
          "create",
          "回款明细",
          `新增回款：${clientCompany}，单据ID ${formPayment.docId}，${money(amount)}`,
          id,
        );
        notify("回款已添加");
      }
      await Promise.all(
        paymentAttachmentsToDelete.map((attachment) =>
          apiFetch(`/api/uploads/${encodeURIComponent(attachment.id)}`, {
            method: "DELETE",
          }).catch(() => null),
        ),
      );
      setSelectedId(clientId);
      setActive("clients");
      setRecordTab("payment");
      paymentNewUploadIds.current.clear();
      paymentSaveRunning.current = false;
      closePaymentModal();
      if (openInvoices && canAccess('invoiceLedgerView')) {
        const sources = findPaymentInvoiceSources(records, { clientId, docId: record.docId });
        if (sources.length === 1) setBusinessInvoiceSource({ sourceType: 'fee', sourceId: sources[0].id, documentId: sources[0].docId });
        else setPaymentInvoiceSources(sources);
      }
    } catch (error) {
      reportPaymentError(error instanceof Error ? error.message : '回款保存结果尚未确认，请重试，勿重复新建回款');
    } finally {
      paymentSaveRunning.current = false;
      setPaymentSaving(false);
    }
  }
  async function removePayment(id: string) {
    if (!confirm("确定删除这条回款明细吗？")) return;
    const payment = payments.find((item) => item.id === id);
    paymentOperations.removePayment(id, payments);
    const deletionResults = await Promise.all(
      (payment?.attachments || []).map((attachment) =>
        apiFetch(`/api/uploads/${encodeURIComponent(attachment.id)}`, {
          method: "DELETE",
        }).catch(() => null),
      ),
    );
    recordAudit(
      "delete",
      "回款明细",
      `删除回款：${selected?.company ?? ""}，单据ID ${payment?.docId ?? id}`,
      id,
    );
    notify(
      deletionResults.some(
        (response) => response && !response.ok && response.status !== 404,
      )
        ? "回款明细已删除，但部分附件删除失败"
        : "回款明细已删除",
    );
  }
  function openCostModal(cost: CostItem | "new", docId?: string) {
    if (costSaveRequest.current) { notify('成本保存结果尚未确认，请重试原请求'); return; }
    const rejectedPayment = cost !== 'new' ? cost.paymentRecords?.find(payment => payment.paymentReview?.status === 'rejected') : undefined;
    setCostAccountId(rejectedPayment?.paymentReview?.accountId || '');
    attachmentUploadGeneration.current += 1;
    costNewUploadIds.current.clear();
    if (cost === "new") {
      setFormCost({
        invoiceStatus: "unknown",
        invoiceSupplierId: "",
        docId:
          docId ??
          selectedCostRecords[0]?.docId ??
          selectedRecords[0]?.docId ??
          "",
        supplier: suppliers[0] ?? "",
        reimburser: reimbursers[0] ?? "",
        costType: costTypes[0] ?? "",
        amount: "",
        paymentStatus: "unpaid",
        note: "",
        createdAt: toLocalDateTimeInputValue().slice(0, 10),
      });
      setSavedCostAttachments([]);
    } else {
      const record = selectedRecords.find((item) => item.docId === cost.docId);
      setFormCost({
        invoiceStatus: cost.invoiceRequirement?.status === 'required' ? cost.invoiceRequirement.invoiceType || 'required' : cost.invoiceRequirement?.status || "unknown",
        invoiceSupplierId: cost.invoiceSupplierId || "",
        docId: cost.docId,
        supplier: cost.supplier || suppliers[0] || "",
        reimburser: cost.reimburser || reimbursers[0] || "",
        costType: cost.costType || cost.feeTypes?.[0] || costTypes[0] || "",
        amount: String(cost.amount),
        paymentStatus: rejectedPayment ? 'paid' : cost.paymentStatus || "",
        note: cost.note,
        createdAt: toLocalDateTimeInputValue(cost.createdAt).slice(0, 10),
      });
      setSavedCostAttachments(
        Array.isArray(cost.attachments) ? cost.attachments : [],
      );
    }
    setPendingCostAttachments([]);
    setCostAttachmentsToDelete([]);
    setCostModal(cost);
  }
  function closeCostModal() {
    if (costSaving) return;
    if (costSaveRequest.current) { notify('成本保存结果尚未确认，请重试原请求'); return; }
    attachmentUploadGeneration.current += 1;
    pendingCostAttachments.forEach((attachment) =>
      URL.revokeObjectURL(attachment.previewUrl),
    );
    void Promise.all(
      [...costNewUploadIds.current].map((id) =>
        apiFetch(`/api/uploads/${encodeURIComponent(id)}`, {
          method: "DELETE",
        }).catch(() => null),
      ),
    );
    costNewUploadIds.current.clear();
    setPendingCostAttachments([]);
    setSavedCostAttachments([]);
    setCostAttachmentsToDelete([]);
    setCostModal(null);
  }
  function handleCostAttachments(event: React.ChangeEvent<HTMLInputElement>) {
    const attachments = collectPendingAttachments(event, [
      ...savedCostAttachments,
      ...pendingCostAttachments,
    ]);
    if (attachments.length) {
      setPendingCostAttachments((current) => [...current, ...attachments]);
      uploadSelectedAttachments(
        attachments,
        setPendingCostAttachments,
        setSavedCostAttachments,
        costNewUploadIds,
      );
    }
  }
  function removePendingCostAttachment(id: string) {
    setPendingCostAttachments((current) => {
      const removed = current.find((attachment) => attachment.id === id);
      if (removed) URL.revokeObjectURL(removed.previewUrl);
      if (removed?.uploadedId)
        void apiFetch(
          `/api/uploads/${encodeURIComponent(removed.uploadedId)}`,
          { method: "DELETE" },
        ).catch(() => null);
      return current.filter((attachment) => attachment.id !== id);
    });
  }
  function removeSavedCostAttachment(attachment: Attachment) {
    setSavedCostAttachments((current) =>
      current.filter((item) => item.id !== attachment.id),
    );
    setCostAttachmentsToDelete((current) =>
      current.some((item) => item.id === attachment.id)
        ? current
        : [...current, attachment],
    );
  }
  async function saveCost() {
    if (costSaveRequest.current) {
      setCostSaving(true);
      try {
        await serverSync.payCosts(costSaveRequest.current);
        sessionStorage.removeItem(`yunqiao-paid-cost:${session?.id}`);
        costSaveRequest.current = null;
        costNewUploadIds.current.clear();
        closeCostModal();
      } catch (error) {
        if ([400, 403, 409].includes((error as { status?: number }).status || 0)) {
          sessionStorage.removeItem(`yunqiao-paid-cost:${session?.id}`);
          costSaveRequest.current = null;
          setReceiptAccountRevision(value => value + 1);
        }
        notify(error instanceof Error ? error.message : '保存结果未确认，请重试原请求');
      } finally { setCostSaving(false); }
      return;
    }
    const amount = Number(formCost.amount) || 0;
    const record = selectedRecords.find(
      (item) => item.docId === formCost.docId,
    );
    if (
      !selected ||
      !record ||
      !formCost.supplier ||
      !formCost.reimburser ||
      !formCost.costType ||
      amount <= 0 ||
      !formCost.note.trim()
    ) {
      notify("请选择费用单据、供应商、报销人、费用类型并完整填写成本和备注");
      return;
    }
    if (pendingCostAttachments.length) {
      notify("请等待附件上传完成");
      return;
    }
    const invoiceSupplierId = costInvoiceSupplierId(formCost.supplier, invoiceSuppliers, costModal && costModal !== 'new' ? costModal : undefined);
    if (invoiceRequirement(formCost.invoiceStatus).status === 'required' && !invoiceSupplierId
      && !(costModal && costModal !== 'new' && costModal.sourceId)) {
      notify('当前供应商未匹配到唯一有效的供应商档案，请先完善供应商资料');
      return;
    }
    if (formCost.paymentStatus !== "unpaid" && !savedCostAttachments.length && !(costModal && costModal !== "new" && costModal.paymentRecords?.some(record => record.attachments.length))) {
      notify("请先添加至少一个附件作为成本凭证");
      return;
    }
    setCostSaving(true);
    try {
      const attachments = [...savedCostAttachments];
      const createdAt = new Date(formCost.createdAt);
      const details = {
        docId: record.docId,
        clientId: selected.id,
        supplier: formCost.supplier,
        ...(!(costModal && costModal !== "new" && costModal.sourceId)
          && (formCost.invoiceStatus !== "unknown" || costModal && costModal !== "new" && costModal.invoiceRequirement)
          ? { invoiceSupplierId, invoiceRequirement: invoiceRequirement(formCost.invoiceStatus) } : {}),
        reimburser: formCost.reimburser,
        costType: formCost.costType,
        paymentStatus: formCost.paymentStatus || undefined,
        amount,
        note: formCost.note.trim(),
        createdAt: Number.isNaN(createdAt.getTime())
          ? new Date().toISOString()
          : createdAt.toISOString(),
        attachments,
      };
      if (rejectedCostPayment || formCost.paymentStatus === 'paid' && (costModal === 'new' || costModal && !costModal.paymentRecords?.length && !costModal.sourceId)) {
        if (rejectedCostPayment && !canEditCostPayment) throw new Error('当前角色没有修改成本付款权限');
        const account = receiptAccounts?.accounts.find(item => item.id === costAccountId && item.enabled && item.effectiveRights?.includes('post'));
        if (!account || !receiptAccounts) throw new Error(receiptAccountError || '请选择付款账户');
        const cost = { ...(costModal !== 'new' && costModal ? costModal : {}), id: costModal !== 'new' && costModal ? costModal.id : crypto.randomUUID(), ...details };
        const paymentAmount = rejectedCostPayment?.totalAmount ?? amount;
        const command = { operationId: crypto.randomUUID(), costIds: rejectedCostPayment?.costIds || [cost.id], amount: paymentAmount, paymentDate: rejectedCostPayment?.paymentDate || formCost.createdAt.slice(0, 10), attachments, cost, ...(costModal !== 'new' && costModal ? { expectedCost: costModal } : {}), ...(rejectedCostPayment ? { paymentId: rejectedCostPayment.id, reviewVersion: rejectedCostPayment.paymentReview?.version } : {}), funds: { version: receiptAccounts.version, method: accountPaymentMethod(account), splits: [{ accountId: account.id, amountMinor: Math.round(paymentAmount * 100) }] } };
        sessionStorage.setItem(`yunqiao-paid-cost:${session?.id}`, JSON.stringify(command));
        costSaveRequest.current = command;
        await serverSync.payCosts(command);
        sessionStorage.removeItem(`yunqiao-paid-cost:${session?.id}`);
        costSaveRequest.current = null;
      } else if (costModal === "new") {
        const id = "co" + Date.now();
        costOperations.addCost({ id, ...details });
        recordAudit(
          "create",
          "成本明细",
          `新增成本：${selected.company}，单据ID ${record.docId}，${money(amount)}`,
          id,
        );
        notify("成本已添加");
      } else if (costModal) {
        costOperations.updateCost(costModal.id, details);
        recordAudit(
          "update",
          "成本明细",
          `修改成本：${selected.company}，单据ID ${record.docId}，${money(amount)}`,
          costModal.id,
        );
        notify("成本明细已更新");
      }
      await Promise.all(
        costAttachmentsToDelete.map((attachment) =>
          apiFetch(`/api/uploads/${encodeURIComponent(attachment.id)}`, {
            method: "DELETE",
          }).catch(() => null),
        ),
      );
      costNewUploadIds.current.clear();
      closeCostModal();
    } catch (error) {
      if ([400, 403, 409].includes((error as { status?: number }).status || 0)) {
        sessionStorage.removeItem(`yunqiao-paid-cost:${session?.id}`);
        costSaveRequest.current = null;
        setReceiptAccountRevision(value => value + 1);
      }
      notify(error instanceof Error ? error.message : '成本保存失败，请重试');
    } finally {
      setCostSaving(false);
    }
  }
  async function removeCost(id: string) {
    if (!canDeleteCost) {
      notify("当前角色没有删除成本费用权限");
      return;
    }
    if (!confirm("确定删除这条成本明细吗？")) return;
    const cost = costs.find((item) => item.id === id);
    costOperations.removeCost(id);
    const deletionResults = await Promise.all(
      (cost?.attachments || []).map((attachment) =>
        apiFetch(`/api/uploads/${encodeURIComponent(attachment.id)}`, {
          method: "DELETE",
        }).catch(() => null),
      ),
    );
    recordAudit(
      "delete",
      "成本明细",
      `删除成本：${selected?.company ?? ""}，单据ID ${cost?.docId ?? id}`,
      id,
    );
    notify(
      deletionResults.some(
        (response) => response && !response.ok && response.status !== 404,
      )
        ? "成本明细已删除，但部分附件删除失败"
        : "成本明细已删除",
    );
  }
  function openDailyExpenseModal(expense: DailyExpense | "new") {
    dailyExpenseRequest.current = null;
    attachmentUploadGeneration.current += 1;
    dailyExpenseNewUploadIds.current.clear();
    if (expense === "new" ? !canCreateDailyExpense : !canEditDailyExpense) {
      notify(
        expense === "new"
          ? "当前角色没有添加日常费用权限"
          : "当前角色没有修改日常费用权限",
      );
      return;
    }
    if (expense === "new") {
      setFormDailyExpense({
        docId: makeDailyExpenseDocId("", dailyExpenses),
        recordDate: toLocalDateTimeInputValue().slice(0, 10),
        expenseType: dailyExpenseTypes[0] || "",
        reimburser: reimbursers[0] || "",
        amount: "",
        note: "",
        accountId: "",
        method: "",
      });
      setSavedDailyExpenseAttachments([]);
    } else {
      setFormDailyExpense({
        docId: expense.docId,
        recordDate: expense.recordDate,
        expenseType: expense.expenseType,
        reimburser: expense.reimburser,
        amount: String(expense.amount),
        note: expense.note,
        accountId: expense.accountId || "",
        method: expense.method || "",
      });
      setSavedDailyExpenseAttachments(
        Array.isArray(expense.attachments) ? expense.attachments : [],
      );
    }
    setPendingDailyExpenseAttachments([]);
    setDailyExpenseAttachmentsToDelete([]);
    setDailyExpenseModal(expense);
  }
  function closeDailyExpenseModal() {
    attachmentUploadGeneration.current += 1;
    pendingDailyExpenseAttachments.forEach((attachment) =>
      URL.revokeObjectURL(attachment.previewUrl),
    );
    void Promise.all(
      [...dailyExpenseNewUploadIds.current].map((id) =>
        apiFetch(`/api/uploads/${encodeURIComponent(id)}`, {
          method: "DELETE",
        }).catch(() => null),
      ),
    );
    dailyExpenseNewUploadIds.current.clear();
    setPendingDailyExpenseAttachments([]);
    setSavedDailyExpenseAttachments([]);
    setDailyExpenseAttachmentsToDelete([]);
    setDailyExpenseModal(null);
  }
  function handleDailyExpenseAttachments(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const attachments = collectPendingAttachments(event, [
      ...savedDailyExpenseAttachments,
      ...pendingDailyExpenseAttachments,
    ]);
    if (attachments.length) {
      setPendingDailyExpenseAttachments((current) => [
        ...current,
        ...attachments,
      ]);
      uploadSelectedAttachments(
        attachments,
        setPendingDailyExpenseAttachments,
        setSavedDailyExpenseAttachments,
        dailyExpenseNewUploadIds,
      );
    }
  }
  function removePendingDailyExpenseAttachment(id: string) {
    setPendingDailyExpenseAttachments((current) => {
      const removed = current.find((item) => item.id === id);
      if (removed) URL.revokeObjectURL(removed.previewUrl);
      if (removed?.uploadedId)
        void apiFetch(
          `/api/uploads/${encodeURIComponent(removed.uploadedId)}`,
          { method: "DELETE" },
        ).catch(() => null);
      return current.filter((item) => item.id !== id);
    });
  }
  function removeSavedDailyExpenseAttachment(attachment: Attachment) {
    setSavedDailyExpenseAttachments((current) =>
      current.filter((item) => item.id !== attachment.id),
    );
    setDailyExpenseAttachmentsToDelete((current) =>
      current.some((item) => item.id === attachment.id)
        ? current
        : [...current, attachment],
    );
  }
  async function saveDailyExpense() {
    if (
      dailyExpenseModal === "new"
        ? !canCreateDailyExpense
        : !canEditDailyExpense
    ) {
      notify(
        dailyExpenseModal === "new"
          ? "当前角色没有添加日常费用权限"
          : "当前角色没有修改日常费用权限",
      );
      return;
    }
    const amount = Number(formDailyExpense.amount) || 0;
    if (!formDailyExpense.recordDate) {
      notify("请选择费用日期");
      return;
    }
    if (!formDailyExpense.expenseType) {
      notify("请选择费用类型");
      return;
    }
    if (!formDailyExpense.reimburser) {
      notify("请选择报销人");
      return;
    }
    if (amount <= 0) {
      notify("请输入大于 0 的费用金额");
      return;
    }
    if (!formDailyExpense.accountId) {
      notify("请选择付款账户");
      return;
    }
    if (pendingDailyExpenseAttachments.length) {
      notify("请等待附件上传完成");
      return;
    }
    if (!savedDailyExpenseAttachments.length) {
      notify("请先添加至少一个附件作为费用凭证");
      return;
    }
    setDailyExpenseSaving(true);
    try {
      const attachments = [...savedDailyExpenseAttachments];
      const details = {
        recordDate: formDailyExpense.recordDate,
        expenseType: formDailyExpense.expenseType,
        reimburser: formDailyExpense.reimburser,
        amount: formDailyExpense.amount,
        note: formDailyExpense.note.trim(),
        attachments,
        accountId: formDailyExpense.accountId,
        method: formDailyExpense.method,
      };
      const data = { ...details, ...(dailyExpenseModal && dailyExpenseModal !== 'new' ? { id: dailyExpenseModal.id, revision: dailyExpenseRevision(dailyExpenseModal) } : {}) };
      const signature = JSON.stringify(data);
      if (dailyExpenseRequest.current?.signature !== signature) dailyExpenseRequest.current = { signature, operationId: crypto.randomUUID() };
      const response = await apiFetch('/api/inventory/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'dailyExpense.save', operationId: dailyExpenseRequest.current.operationId, data }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error === 'FORBIDDEN' ? '没有日常费用登记或付款权限' : result.error || '保存日常费用失败');
      await serverSync.pollNow();
      notify("日常费用已保存，已提交资金核实待核实");
      await Promise.all(
        dailyExpenseAttachmentsToDelete.map((attachment) =>
          apiFetch(`/api/uploads/${encodeURIComponent(attachment.id)}`, {
            method: "DELETE",
          }).catch(() => null),
        ),
      );
      dailyExpenseNewUploadIds.current.clear();
      closeDailyExpenseModal();
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "保存日常费用失败");
    } finally {
      setDailyExpenseSaving(false);
    }
  }
  async function removeDailyExpense(id: string) {
    if (!canDeleteDailyExpense) {
      notify("当前角色没有删除日常费用权限");
      return;
    }
    if (!confirm("确定删除这条日常费用吗？")) return;
    const expense = dailyExpenses.find((item) => item.id === id);
    dailyExpenseOperations.removeExpense(id);
    const deletionResults = await Promise.all(
      (expense?.attachments || []).map((attachment) =>
        apiFetch(`/api/uploads/${encodeURIComponent(attachment.id)}`, {
          method: "DELETE",
        }).catch(() => null),
      ),
    );
    recordAudit(
      "delete",
      "日常费用",
      `删除日常费用：${expense?.docId ?? id}`,
      id,
    );
    notify(
      deletionResults.some(
        (response) => response && !response.ok && response.status !== 404,
      )
        ? "日常费用已删除，但部分附件删除失败"
        : "日常费用已删除",
    );
  }
  function saveDailyExpenseListValue(kind: "type" | "reimburser") {
    if (
      kind === "type"
        ? !canManageDailyExpenseTypes
        : !canManageActiveReimbursers
    ) {
      notify(
        kind === "type"
          ? "当前角色没有费用类型管理权限"
          : "当前角色没有报销人管理权限",
      );
      return;
    }
    const isType = kind === "type";
    const value = (isType ? dailyExpenseTypeName : reimburserName).trim();
    const items = isType ? dailyExpenseTypes : reimbursers;
    const editing = isType ? editingDailyExpenseType : editingReimburser;
    if (!value || items.some((item) => item === value && item !== editing)) {
      notify("请输入不重复的名称");
      return;
    }
    if (editing) {
      const setter = isType ? setDailyExpenseTypes : setReimbursers;
      setter((current) =>
        sortTextValues(
          current.map((item) => (item === editing ? value : item)),
        ),
      );
      recordAudit(
        "update",
        isType ? "日常费用类型" : "报销人",
        `修改${isType ? "费用类型" : "报销人"}：${editing} -> ${value}`,
        editing,
      );
    } else {
      const setter = isType ? setDailyExpenseTypes : setReimbursers;
      setter((current) => sortTextValues([...current, value]));
      recordAudit(
        "create",
        isType ? "日常费用类型" : "报销人",
        `新增${isType ? "费用类型" : "报销人"}：${value}`,
        value,
      );
    }
    if (isType) {
      setDailyExpenseTypeName("");
      setEditingDailyExpenseType(null);
    } else {
      setReimburserName("");
      setEditingReimburser(null);
    }
  }
  function removeDailyExpenseListValue(
    kind: "type" | "reimburser",
    value: string,
  ) {
    if (
      kind === "type"
        ? !canManageDailyExpenseTypes
        : !canManageActiveReimbursers
    ) {
      notify(
        kind === "type"
          ? "当前角色没有费用类型管理权限"
          : "当前角色没有报销人管理权限",
      );
      return;
    }
    const isType = kind === "type";
    const used = dailyExpenses.some(
      (item) => (isType ? item.expenseType : item.reimburser) === value,
    );
    if (used) {
      notify("该分类已有日常费用记录，不能删除");
      return;
    }
    if (!confirm(`确定删除“${value}”吗？`)) return;
    (isType ? setDailyExpenseTypes : setReimbursers)((current) =>
      current.filter((item) => item !== value),
    );
    recordAudit(
      "delete",
      isType ? "日常费用类型" : "报销人",
      `删除${isType ? "费用类型" : "报销人"}：${value}`,
      value,
    );
  }
  function closeDailyExpenseTypeManager() {
    setDailyExpenseTypeManagerOpen(false);
    setEditingDailyExpenseType(null);
    setDailyExpenseTypeName("");
  }
  function closeReimburserManager() {
    setReimburserManagerOpen(false);
    setEditingReimburser(null);
    setReimburserName("");
  }
  function openCustomerInfoModal() {
    setInfoAttachments([]);
    setInfoPendingAttachments([]);
    setEditingCustomerInfoId(null);
    setFormCustomerInfo({ name: "", note: "" });
    setCustomerInfoModal(true);
  }
  function openCustomerInfoEdit(info: CustomerInfo) {
    setInfoAttachments(info.attachments || []);
    setInfoPendingAttachments([]);
    setEditingCustomerInfoId(info.id);
    setFormCustomerInfo({ name: info.name, note: info.note });
    setCustomerInfoModal(true);
  }
  function closeCustomerInfoModal() {
    infoPendingIds.current.clear();
    infoPendingAttachments.forEach(item => URL.revokeObjectURL(item.previewUrl));
    for (const id of infoUploadIds.current) {
      void apiFetch(`/api/uploads/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
    }
    infoUploadIds.current.clear();
    setInfoPendingAttachments([]);
    setInfoAttachments([]);
    setCustomerInfoModal(false);
    setEditingCustomerInfoId(null);
  }
  function handleInfoAttachments(event: React.ChangeEvent<HTMLInputElement>) {
    const pending = collectPendingAttachments(event, [...infoAttachments, ...infoPendingAttachments]);
    pending.forEach(item => infoPendingIds.current.add(item.id));
    setInfoPendingAttachments(current => [...current, ...pending]);
    pending.forEach(async item => {
      try {
        const uploaded = await uploadAttachment(item.file, progress => {
          setInfoPendingAttachments(current => current.map(file => file.id === item.id ? { ...file, progress } : file));
        });
        if (!infoPendingIds.current.delete(item.id)) {
          await apiFetch(`/api/uploads/${encodeURIComponent(uploaded.id)}`, { method: "DELETE" }).catch(() => null);
          return;
        }
        infoUploadIds.current.add(uploaded.id);
        setInfoAttachments(current => [...current, uploaded]);
        setInfoPendingAttachments(current => current.filter(file => file.id !== item.id));
      } catch (error) {
        setInfoPendingAttachments(current => current.map(file => file.id === item.id ? { ...file, status: "error", error: error instanceof Error ? error.message : "上传失败" } : file));
      } finally {
        URL.revokeObjectURL(item.previewUrl);
      }
    });
  }
  function saveCustomerInfo() {
    if (!session) return;
    if (infoPendingAttachments.length) { notify("请等待附件上传完成，或移除上传失败的附件"); return; }
    if (!selected || !formCustomerInfo.name.trim()) {
      notify("请填写运维资料名称");
      return;
    }
    const details = {
      name: formCustomerInfo.name.trim(),
      note: formCustomerInfo.note.trim(),
      attachments: infoAttachments,
      operatorId: session.id,
      operatorName: session.name || session.username,
      operatorUpdatedAt: new Date().toISOString(),
    };
    if (editingCustomerInfoId) {
      setCustomerInfos((current) =>
        current.map((info) =>
          info.id === editingCustomerInfoId ? { ...info, ...details } : info,
        ),
      );
      recordAudit(
        "update",
        "运维资料",
        `修改运维资料：${selected.company}，${details.name}`,
        editingCustomerInfoId,
      );
      notify("运维资料已更新");
    } else {
      const id = "ci" + Date.now();
      setCustomerInfos((current) => [
        { id, clientId: selected.id, ...details },
        ...current,
      ]);
      recordAudit(
        "create",
        "运维资料",
        `新增运维资料：${selected.company}，${details.name}`,
        id,
      );
      notify("运维资料已添加");
    }
    infoUploadIds.current.clear();
    setCustomerInfoModal(false);
    setEditingCustomerInfoId(null);
  }
  function removeCustomerInfo(id: string) {
    if (!confirm("确定删除这条运维资料吗？")) return;
    const info = customerInfos.find((item) => item.id === id);
    setCustomerInfos((current) => current.filter((info) => info.id !== id));
    recordAudit(
      "delete",
      "运维资料",
      `删除运维资料：${selected?.company ?? ""}，${info?.name ?? id}`,
      id,
    );
    notify("运维资料已删除");
  }
  async function removeRecord(id: string) {
    if (!canDeleteFee) {
      notify("当前角色没有删除记录权限");
      return;
    }
    const record = records.find((item) => item.id === id);
    if (!confirm("确定删除这条费用明细吗？")) return;
    const relatedCosts = record?.docId
      ? costs.filter((cost) => cost.docId === record.docId)
      : [];
    const relatedPayments = record?.docId
      ? payments.filter((payment) => payment.docId === record.docId)
      : [];
    feeOperations.removeRecordAndRelated(id, record?.docId);
    const attachments = [
      ...(record?.attachments || []),
      ...relatedCosts.flatMap((cost) => cost.attachments || []),
      ...relatedPayments.flatMap((payment) => payment.attachments || []),
    ];
    const deletionResults = await Promise.all(
      attachments.map((attachment) =>
        fetch(`/api/uploads/${encodeURIComponent(attachment.id)}`, {
          method: "DELETE",
        }).catch(() => null),
      ),
    );
    recordAudit(
      "delete",
      "费用明细",
      `删除费用明细：${selected?.company ?? ""}，单据ID ${record?.docId ?? id}`,
      id,
    );
    notify(
      deletionResults.some(
        (response) => response && !response.ok && response.status !== 404,
      )
        ? "记录已删除，但部分附件删除失败"
        : "记录已删除",
    );
  }
  function addFeeType() {
    if (!canManageFeeTypes) {
      notify("当前角色没有费用类型管理权限");
      return;
    }
    const name = feeTypeName.trim();
    if (!name || feeTypes.includes(name)) return;
    const id = `fee-type-${Date.now()}`;
    setFeeTypes((current) =>
      current.includes(name) ? current : sortTextValues([...current, name]),
    );
    setFeeTypeName("");
    recordAudit("create", "费用类型", `新增费用类型：${name}`, id);
    notify("费用类型已添加");
  }
  function saveFeeTypeEdit() {
    if (!canManageFeeTypes) {
      notify("当前角色没有费用类型管理权限");
      return;
    }
    const name = feeTypeName.trim();
    if (
      !editingFeeType ||
      !name ||
      (feeTypes.includes(name) && name !== editingFeeType)
    )
      return;
    setFeeTypes((current) =>
      sortTextValues(
        current.map((type) => (type === editingFeeType ? name : type)),
      ),
    );
    setRecords((current) =>
      current.map((record) =>
        record.feeType === editingFeeType
          ? { ...record, feeType: name }
          : record,
      ),
    );
    recordAudit(
      "update",
      "费用类型",
      `修改费用类型：${editingFeeType} -> ${name}`,
      editingFeeType,
    );
    setFeeTypeName("");
    setEditingFeeType(null);
    notify("费用类型已更新");
  }
  function removeFeeType(type: string) {
    if (!canManageFeeTypes) {
      notify("当前角色没有费用类型管理权限");
      return;
    }
    if (records.some((record) => record.feeType === type)) {
      notify("该费用类型已有记录，不能删除");
      return;
    }
    if (!confirm("确定删除该费用类型吗？")) return;
    setFeeTypes((current) => current.filter((item) => item !== type));
    if (editingFeeType === type) {
      setEditingFeeType(null);
      setFeeTypeName("");
    }
    recordAudit("delete", "费用类型", `删除费用类型：${type}`, type);
    notify("费用类型已删除");
  }
  function addEmployee() {
    if (!canManageEmployees) {
      notify("当前角色没有员工管理权限");
      return;
    }
    const name = employeeName.trim();
    if (!name || employees.includes(name)) return;
    const id = `employee-${Date.now()}`;
    setEmployees((current) => sortTextValues([...current, name]));
    setEmployeeName("");
    recordAudit("create", "员工", `新增员工：${name}`, id);
    notify("员工已添加");
  }
  function saveEmployeeEdit() {
    if (!canManageEmployees) {
      notify("当前角色没有员工管理权限");
      return;
    }
    const name = employeeName.trim();
    if (
      !editingEmployee ||
      !name ||
      (employees.includes(name) && name !== editingEmployee)
    )
      return;
    setEmployees((current) =>
      sortTextValues(
        current.map((employee) =>
          employee === editingEmployee ? name : employee,
        ),
      ),
    );
    setRecords((current) =>
      current.map((record) =>
        record.employee === editingEmployee
          ? { ...record, employee: name }
          : record,
      ),
    );
    recordAudit(
      "update",
      "员工",
      `修改员工：${editingEmployee} -> ${name}`,
      editingEmployee,
    );
    setEmployeeName("");
    setEditingEmployee(null);
    notify("员工已更新");
  }
  function removeEmployee(employee: string) {
    if (!canManageEmployees) {
      notify("当前角色没有员工管理权限");
      return;
    }
    if (records.some((record) => record.employee === employee)) {
      notify("该员工已有费用明细，不能删除");
      return;
    }
    if (!confirm("确定删除该员工吗？")) return;
    setEmployees((current) => current.filter((item) => item !== employee));
    if (editingEmployee === employee) {
      setEditingEmployee(null);
      setEmployeeName("");
    }
    recordAudit("delete", "员工", `删除员工：${employee}`, employee);
    notify("员工已删除");
  }
  function addCostType() {
    if (!canManageCostTypes) {
      notify("当前角色没有成本明细费用类型管理权限");
      return;
    }
    const name = costTypeName.trim();
    if (!name || costTypes.includes(name)) return;
    const id = `cost-type-${Date.now()}`;
    setCostTypes((current) => [...current, name]);
    setCostTypeName("");
    recordAudit("create", "成本明细费用类型", `新增费用类型：${name}`, id);
    notify("成本明细费用类型已添加");
  }
  function saveCostTypeEdit() {
    if (!canManageCostTypes) {
      notify("当前角色没有成本明细费用类型管理权限");
      return;
    }
    const name = costTypeName.trim();
    if (
      !editingCostType ||
      !name ||
      (costTypes.includes(name) && name !== editingCostType)
    )
      return;
    setCostTypes((current) =>
      current.map((type) => (type === editingCostType ? name : type)),
    );
    setCosts((current) =>
      current.map((cost) =>
        cost.costType === editingCostType ? { ...cost, costType: name } : cost,
      ),
    );
    recordAudit(
      "update",
      "利润分析表费用类型",
      `修改费用类型：${editingCostType} -> ${name}`,
      editingCostType,
    );
    setCostTypeName("");
    setEditingCostType(null);
    notify("成本明细费用类型已更新");
  }
  function removeCostType(type: string) {
    if (!canManageCostTypes) {
      notify("当前角色没有成本明细费用类型管理权限");
      return;
    }
    if (costs.some((cost) => cost.costType === type)) {
      notify("该费用类型已有利润分析记录，不能删除");
      return;
    }
    if (!confirm("确定删除该成本明细费用类型吗？")) return;
    setCostTypes((current) => current.filter((item) => item !== type));
    if (editingCostType === type) {
      setEditingCostType(null);
      setCostTypeName("");
    }
    recordAudit("delete", "成本明细费用类型", `删除费用类型：${type}`, type);
    notify("成本明细费用类型已删除");
  }
  function addSupplier() {
    if (!canManageCostSuppliers) {
      notify("当前角色没有供应商管理权限");
      return;
    }
    const name = supplierName.trim();
    if (!name || suppliers.includes(name)) return;
    const id = `supplier-${Date.now()}`;
    setSuppliers((current) => sortTextValues([...current, name]));
    setSupplierDetails((current) => ({
      ...current,
      [name]: { contact: supplierContact.trim(), phone: supplierPhone.trim() },
    }));
    setSupplierName("");
    setSupplierContact("");
    setSupplierPhone("");
    recordAudit("create", "供应商", `新增供应商：${name}`, id);
    notify("供应商已添加");
  }
  function saveSupplierEdit() {
    if (!canManageCostSuppliers) {
      notify("当前角色没有供应商管理权限");
      return;
    }
    const name = supplierName.trim();
    if (
      !editingSupplier ||
      !name ||
      (suppliers.includes(name) && name !== editingSupplier)
    )
      return;
    setSuppliers((current) =>
      sortTextValues(
        current.map((item) => (item === editingSupplier ? name : item)),
      ),
    );
    setCosts((current) =>
      current.map((cost) =>
        !cost.sourceId && cost.supplier === editingSupplier ? { ...cost, supplier: name } : cost,
      ),
    );
    setSupplierDetails((current) => {
      const next = { ...current };
      delete next[editingSupplier];
      next[name] = {
        contact: supplierContact.trim(),
        phone: supplierPhone.trim(),
      };
      return next;
    });
    recordAudit(
      "update",
      "供应商",
      `修改供应商：${editingSupplier} -> ${name}`,
      editingSupplier,
    );
    setSupplierName("");
    setSupplierContact("");
    setSupplierPhone("");
    setEditingSupplier(null);
    notify("供应商已更新");
  }
  function removeSupplier(name: string) {
    if (!canManageCostSuppliers) {
      notify("当前角色没有供应商管理权限");
      return;
    }
    if (costs.some((cost) => cost.supplier === name)) {
      notify("该供应商已有成本明细，不能删除");
      return;
    }
    if (!confirm(`确定删除供应商“${name}”吗？`)) return;
    setSuppliers((current) => current.filter((item) => item !== name));
    setSupplierDetails((current) => {
      const next = { ...current };
      delete next[name];
      return next;
    });
    if (editingSupplier === name) {
      setEditingSupplier(null);
      setSupplierName("");
      setSupplierContact("");
      setSupplierPhone("");
    }
    recordAudit("delete", "供应商", `删除供应商：${name}`, name);
    notify("供应商已删除");
  }
  function addPermissionGroup() {
    const name = permissionGroupName.trim();
    if (!name || permissionGroups.some((group) => group.name === name)) {
      notify("请输入不重复的角色名称");
      return;
    }
    const id = "pg" + Date.now();
    setPermissionGroups((current) => [
      ...current,
      { id, name, permissions: permissionGroupPermissions },
    ]);
    recordAudit("create", "角色", `新增角色：${name}`, id);
    setPermissionGroupName("");
    setPermissionGroupPermissions(allPermissions.map((item) => item.key));
    notify("角色已添加");
  }
  function openPermissionGroupEdit(group: PermissionGroup) {
    setEditingPermissionGroupId(group.id);
    setPermissionGroupName(group.name);
    setPermissionGroupPermissions(permissionGroupSelection(group, users, allPermissions.map(item => item.key)));
  }
  function savePermissionGroupEdit() {
    const name = permissionGroupName.trim();
    if (
      !editingPermissionGroupId ||
      !name ||
      permissionGroups.some(
        (group) => group.id !== editingPermissionGroupId && group.name === name,
      )
    ) {
      notify("请输入不重复的角色名称");
      return;
    }
    setPermissionSaveConfirmOpen(true);
  }
  function completePermissionGroupModal() {
    if (editingPermissionGroupId) {
      savePermissionGroupEdit();
      return;
    }
    setPermissionGroupModal(false);
    setPermissionGroupName("");
  }
  function confirmPermissionGroupSave() {
    const name = permissionGroupName.trim();
    if (!editingPermissionGroupId || !name) {
      setPermissionSaveConfirmOpen(false);
      return;
    }
    setPermissionGroups((current) =>
      current.map((group) =>
        group.id === editingPermissionGroupId
          ? { ...group, name, permissions: permissionGroupPermissions }
          : group,
      ),
    );
    recordAudit(
      "update",
      "角色",
      `修改角色权限：${name}`,
      editingPermissionGroupId,
    );
    setPermissionGroupName("");
    setEditingPermissionGroupId(null);
    setPermissionGroupPermissions(allPermissions.map((item) => item.key));
    setPermissionSaveConfirmOpen(false);
    setPermissionGroupModal(false);
    notify("角色已更新");
  }
  function removePermissionGroup(id: string) {
    if (users.some((user) => user.permissionGroupId === id)) {
      notify("该角色已有成员，不能删除");
      return;
    }
    if (!confirm("确定删除该角色吗？")) return;
    const group = permissionGroups.find((item) => item.id === id);
    setPermissionGroups((current) =>
      current.filter((group) => group.id !== id),
    );
    recordAudit("delete", "角色", `删除角色：${group?.name ?? id}`, id);
    notify("角色已删除");
  }
  function openUserEdit(user: User) {
    setFormUser({
      name: user.name,
      username: user.username || "",
      email: user.email,
      phone: user.phone || "",
      password: "",
      role: user.role,
    });
    setUserModal(user);
  }
  function saveUser() {
    if (
      !formUser.name.trim() ||
      !formUser.username.trim() ||
      !formUser.email.trim() ||
      !formUser.phone.trim()
    ) {
      notify("请完整填写成员信息");
      return;
    }
    if (userModal === "new" && !formUser.password) {
      notify("请设置成员初始密码");
      return;
    }
    if (formUser.password && !isPasswordValid(formUser.password)) {
      notify("密码至少8位，且需包含四类字符中的至少三类");
      return;
    }
    const roleGroupId = permissionGroups.find(
      (group) => group.name === formUser.role,
    )?.id;
    const { password, ...userFields } = formUser;
    if (userModal === "new") {
      const id = "u" + Date.now();
      pendingUserPasswords.current.set(id, password);
      setUsers((current) => [
        {
          id,
          ...userFields,
          mustChangePassword: mustChangeOnFirstLogin,
          permissionGroupId: roleGroupId,
          status: "正常",
        },
        ...current,
      ]);
      recordAudit(
        "create",
        "成员",
        `新增成员：${formUser.name}（${formUser.username}）`,
        id,
      );
      notify("成员已添加");
    } else if (userModal) {
      if (password) pendingUserPasswords.current.set(userModal.id, password);
      setUsers((current) =>
        current.map((user) =>
          user.id === userModal.id
            ? {
                ...user,
                ...userFields,
                mustChangePassword: formUser.password
                  ? true
                  : user.mustChangePassword,
                permissionGroupId: roleGroupId ?? user.permissionGroupId,
              }
            : user,
        ),
      );
      recordAudit(
        "update",
        "成员",
        `修改成员：${formUser.name}（${formUser.username}）`,
        userModal.id,
      );
      notify("成员资料已更新");
    }
    setCredentialRevision((revision) => revision + 1);
    setUserModal(null);
    setFormUser({
      name: "",
      username: "",
      email: "",
      phone: "",
      password: "",
      role: "财务",
    });
  }
  function saveOwnPassword() {
    if (!isPasswordValid(newPassword)) {
      notify("密码至少8位，且需包含大写、小写、数字、特殊符号中的至少三类");
      return;
    }
    if (newPassword !== confirmPassword) {
      notify("两次输入的密码不一致");
      return;
    }
    if (!session) return;
    void apiFetch("/api/auth/password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: newPassword }),
    })
      .then(async (response) => {
        if (!response.ok) {
          notify("密码更新失败，请稍后重试");
          return;
        }
        const result = (await response.json()) as { user?: User };
        if (result.user) {
          setUsers((current) =>
            current.map((user) =>
              user.id === result.user?.id ? (result.user as User) : user,
            ),
          );
          setSession(result.user);
        }
        recordAudit("security", "密码", "用户修改了自己的登录密码", session.id);
        setPasswordModal(false);
        setNewPassword("");
        setConfirmPassword("");
        notify("密码已更新");
      })
      .catch(() => notify("密码服务暂时不可用"));
  }
  function resetUserPassword(user: User) {
    if (session?.role !== "管理员") return;
    const password = window.prompt(
      `请输入${user.name}的新密码（至少8位，含三类字符）`,
      "TempA1!change",
    );
    if (!password) return;
    if (!isPasswordValid(password)) {
      notify("密码至少8位，且需包含三类字符");
      return;
    }
    void apiFetch(`/api/users/${encodeURIComponent(user.id)}/reset-password`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    })
      .then(async (response) => {
        if (!response.ok) {
          notify("密码重置失败");
          return;
        }
        const result = (await response.json()) as { user?: User };
        if (result.user)
          setUsers((current) =>
            current.map((item) =>
              item.id === result.user?.id ? (result.user as User) : item,
            ),
          );
        recordAudit(
          "security",
          "密码",
          `管理员重置成员密码：${user.name}`,
          user.id,
        );
        notify("密码已重置，用户下次登录需修改密码");
      })
      .catch(() => notify("密码服务暂时不可用"));
  }
  function toggleUserStatus(user: User) {
    if (session?.role !== "管理员") return;
    const nextStatus = user.status === "正常" ? "停用" : "正常";
    setUsers((current) =>
      current.map((item) =>
        item.id === user.id ? { ...item, status: nextStatus } : item,
      ),
    );
    recordAudit(
      "update",
      "成员",
      `${nextStatus === "正常" ? "启用" : "停用"}成员：${user.name}`,
      user.id,
    );
  }
  function removeUser(user: User) {
    if (session?.role !== "管理员" || user.id === session.id) return;
    if (!confirm(`确定删除成员“${user.name}”吗？`)) return;
    setUsers((current) => current.filter((item) => item.id !== user.id));
    recordAudit(
      "delete",
      "成员",
      `删除成员：${user.name}（${user.username || "未设置用户名"}）`,
      user.id,
    );
    notify("成员已删除");
  }
  function renderClientGroup(group: ClientGroup) {
    const groupClients = filteredClients.filter(
      (client) => client.groupId === group.id,
    );
    const subgroups = clientSubgroups.filter(
      (subgroup) => subgroup.groupId === group.id,
    );
    const expanded = searchActive || expandedGroups.includes(group.id);
    const renderClient = (client: Client) => (
      <button
        className={
          "sub-client " +
          (selected?.id === client.id && active === "clients" ? "active" : "")
        }
        key={client.id}
        onClick={() => {
          setSelectedId(client.id);
          setActive("clients");
          setMobileNavOpen(false);
        }}
      >
        <span>
          <strong>{client.company}</strong>
        </span>
      </button>
    );
    return (
      <div className="client-group" key={group.id}>
        <button
          className="group-label"
          onClick={() => {
            setExpandedGroups((current) =>
              expanded
                ? current.filter((id) => id !== group.id)
                : [...current, group.id],
            );
            if (expanded)
              setExpandedSubgroups((current) =>
                current.filter(
                  (id) => !subgroups.some((subgroup) => subgroup.id === id),
                ),
              );
          }}
          aria-expanded={expanded}
        >
          {group.name}
          <span>{groupClients.length}</span>
        </button>
        {expanded &&
          (subgroups.length
            ? subgroups.map((subgroup) => {
                const subgroupClients = sortClientsByNameLength(
                  groupClients.filter(
                    (client) => client.subgroupId === subgroup.id,
                  ),
                );
                const subgroupExpanded =
                  searchActive || expandedSubgroups.includes(subgroup.id);
                return (
                  <div className="sub-client-group" key={subgroup.id}>
                    <button
                      className="sub-client-group-label"
                      onClick={() =>
                        setExpandedSubgroups((current) =>
                          subgroupExpanded
                            ? current.filter((id) => id !== subgroup.id)
                            : [...current, subgroup.id],
                        )
                      }
                      aria-expanded={subgroupExpanded}
                    >
                      {subgroup.name}
                      <span>{subgroupClients.length}</span>
                    </button>
                    {subgroupExpanded && subgroupClients.map(renderClient)}
                  </div>
                );
              })
            : sortClientsByNameLength(groupClients).map(renderClient))}
      </div>
    );
  }
  function renderRegionDirectoryFilters() {
    const updateRegionFilter = (
      key: keyof typeof regionFilters,
      value: string,
    ) => {
      if (key === "province")
        setRegionFilters({
          province: value,
          city: "",
          district: "",
          customerTypeId: "",
        });
      else if (key === "city")
        setRegionFilters((current) => ({
          ...current,
          city: value,
          district: "",
          customerTypeId: "",
        }));
      else if (key === "district")
        setRegionFilters((current) => ({
          ...current,
          district: value,
          customerTypeId: "",
        }));
      else
        setRegionFilters((current) => ({ ...current, customerTypeId: value }));
    };
    const filterSelect = (
      label: string,
      placeholder: string,
      value: string,
      options: string[],
      key: keyof typeof regionFilters,
      level: RegionLevel,
    ) => (
      <label className="region-filter">
        <span className="region-filter-label">
          <span>{label}</span>
          <button
            type="button"
            className="region-manage-btn"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              openRegionManager(level);
            }}
            disabled={!canManageRegionLevel(level)}
            aria-label={`管理${label}分类`}
            title={`管理${label}分类`}
          >
            <Settings size={13} />
          </button>
        </span>
        <select
          value={value}
          onChange={(event) => updateRegionFilter(key, event.target.value)}
        >
          <option value="">{placeholder}</option>
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
    );
    const hasRegionFilters = Object.values(regionFilters).some(Boolean);
    return (
      <div className={"client-directory region-directory panel " + (clientDirectoryCollapsed ? "is-collapsed" : "")}>
        <div className="directory-head directory-filter-head">
          <button
            className="panel-collapse-head"
            type="button"
            onClick={() => setClientDirectoryCollapsed((current) => !current)}
            aria-expanded={!clientDirectoryCollapsed}
          >
          <div>
            <h3>客户目录</h3>
            <span>按地区与客户类型快速筛选客户</span>
          </div>
          <ChevronDown size={17} />
          </button>
          <div className="search-wrap directory-search">
            <Search size={15} />
            <input
              placeholder="搜索客户、地区或客户类型"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="directory-head-actions">
            <button
              className="primary-btn small"
              onClick={() => openClient("new")}
              disabled={!canCreateClient}
            >
              <Plus size={15} />
              添加客户
            </button>
            <span>{filteredClients.length} 位客户</span>
            <button
              className="text-btn"
              onClick={() =>
                setRegionFilters({
                  province: "",
                  city: "",
                  district: "",
                  customerTypeId: "",
                })
              }
              disabled={!hasRegionFilters}
            >
              清除筛选
            </button>
          </div>
        </div>
        <div className="region-filter-bar">
          {filterSelect(
            "省份/直辖市",
            "请选择省份/直辖市",
            regionFilters.province,
            regionProvinceOptions,
            "province",
            "province",
          )}
          {filterSelect(
            "地市",
            "请选择地市",
            regionFilters.city,
            regionCityOptions,
            "city",
            "city",
          )}
          {filterSelect(
            "区/县",
            "请选择区/县",
            regionFilters.district,
            regionDistrictOptions,
            "district",
            "district",
          )}
          <label className="region-filter">
            <span className="region-filter-label">
              <span>客户类型</span>
              <button
                type="button"
                className="region-manage-btn"
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  openGroupManager();
                }}
                disabled={!canManageClientGroups}
                aria-label="管理客户类型分类"
                title="管理客户类型分类"
              >
                <Settings size={13} />
              </button>
            </span>
            <select
              value={regionFilters.customerTypeId}
              onChange={(event) =>
                updateRegionFilter("customerTypeId", event.target.value)
              }
            >
              <option value="">请选择客户类型</option>
              {regionTypeOptions.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.name}
                </option>
              ))}
            </select>
          </label>
          <span className="region-filter-count">
            当前显示 {filteredClients.length} 位
          </span>
        </div>
        <div className="region-client-grid">
          {clientPageEntries.map((client) => {
            const type =
              clientGroups.find(
                (group) =>
                  group.id === (client.customerTypeId || client.groupId),
              )?.name || "未设置客户类型";
            return (
              <div className="directory-client" key={client.id}>
                <button
                  className="directory-client-main"
                  onClick={() => {
                    setSelectedId(client.id);
                    setActive("clients");
                  }}
                >
                  <span className="client-avatar">
                    {client.name.slice(0, 1)}
                  </span>
                  <span>
                    <strong>{client.company}</strong>
                    <small>
                      {client.name} · {client.phone || "未设置电话"}
                    </small>
                    <small>
                      {client.province || "未设置省份"} ·{" "}
                      {client.city || "未设置地市"} ·{" "}
                      {client.district || "未设置区县"} · {type}
                    </small>
                  </span>
                </button>
                <div className="directory-client-actions">
                  <button
                    className="icon-btn"
                    onClick={() => {
                      setSelectedId(client.id);
                      setActive("clients");
                    }}
                    aria-label={`查看${client.name}`}
                    title="查看客户详情"
                  >
                    <ChevronRight size={15} />
                  </button>
                  <button
                    className="icon-btn"
                    onClick={() => openClient(client)}
                    disabled={!canEditClient}
                    aria-label={`编辑${client.name}`}
                    title="编辑客户"
                  >
                    <Edit3 size={15} />
                  </button>
                  <button
                    className="icon-btn danger"
                    onClick={() => removeClient(client.id)}
                    disabled={!canDeleteClient || serverSync.deletingCustomer}
                    data-deletion-pending={canDeleteClient && serverSync.deletingCustomer || undefined}
                    aria-label={`删除${client.name}`}
                    title="删除客户"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            );
          })}
          {!filteredClients.length && <div className="empty">暂无匹配客户</div>}
        </div>
        <DashboardPagination
          total={filteredClients.length}
          page={clientPage}
          pageSize={clientPageSize}
          pageCount={clientPageCount}
          onPageChange={setClientPage}
          onPageSizeChange={setClientPageSize}
        />
      </div>
    );
  }
  function renderRegionDirectory() {
    return (
      <ClientDirectory
        clients={filteredClients}
        clientTypes={new Map(clientGroups.map((group) => [group.id, group.name]))}
        canEdit={canEditClient}
        canDelete={canDeleteClient && !serverSync.deletingCustomer}
        onSelect={(clientId) => { setSelectedId(clientId); setActive("clients"); }}
        onEdit={openClient}
        onDelete={removeClient}
      />
    );
  }
  const permissionHierarchy: {
    parent: PermissionKey;
    children: PermissionKey[];
  }[] = [
    { parent: "clients", children: ["clientGroups", "recentClients"] },
    { parent: "supplierPurchaseView", children: ["supplierPaymentCreate", "supplierPaymentDelete"] },
    { parent: "supplierReturnView", children: ["supplierRefundCreate", "supplierRefundDelete"] },
    { parent: "dashboard", children: ["financialCustomerReminders", "clientProfitAnalysis", "financialSupplierAccounting"] },
    { parent: "financial", children: ["fundsView", "customerRefunds", "supplierPurchaseView", "supplierReturnView", "costPaymentStatistics", "invoiceLedgerView"] },
    { parent: 'fundsView', children: fundsSections.filter(item => item.key !== 'fundsHistoryView').map(item => item.key) },
    { parent: 'invoiceLedgerView', children: ['invoiceLedgerCreate', 'invoiceLedgerEdit', 'invoiceLedgerVoid', 'invoiceLedgerDelete'] },
    { parent: "customerRefunds", children: ["customerRefundCreate", "customerRefundEdit", "customerRefundDelete"] },
    { parent: "clientDetailManagement", children: ["fee", "payment", "cost", "info"] },
    { parent: "clientGroups", children: ["clientProvince", "clientCity", "clientDistrict", "clientCreate", "clientEdit", "clientDelete"] },
    { parent: "costPaymentStatistics", children: ["costPaymentCreate", "costPaymentEdit", "costPaymentDelete"] },
    { parent: 'inventory', children: inventoryPermissionHierarchy.map(item => item.parent) },
    ...inventoryPermissionHierarchy.filter(item => item.children.length > 0),
    { parent: "fee", children: feeSubPermissions },
    { parent: "payment", children: paymentSubPermissions },
    { parent: "cost", children: costSubPermissions },
    { parent: "info", children: infoSubPermissions },
    { parent: "companyExpenses", children: [...companyExpenseSubPermissions, 'payrollAccess'] },
    { parent: 'payrollAccess', children: payrollPermissions.filter(item => item.key !== 'payrollAccess').map(item => item.key) },
    { parent: "companyInfo", children: companyInfoSubPermissions },
    { parent: "dailyExpenses", children: dailyExpenseSubPermissions },
  ];
  const sortedUsers = [...users].sort(
    (a, b) => Number(b.role === "管理员") - Number(a.role === "管理员"),
  );
  const renderAuditRows = (entries: AuditLog[]) =>
    entries.map((log) => (
      <div className="audit-grid" key={log.id}>
        <time dateTime={log.createdAt}>
          {new Date(log.createdAt).toLocaleString("zh-CN", { hour12: false })}
        </time>
        <span>{log.username}</span>
        <span className={`audit-action audit-${log.action}`}>
          {
            (
              {
                create: "新增",
                update: "修改",
                delete: "删除",
                security: "安全操作",
                send: "发送",
              } as Record<AuditAction, string>
            )[log.action]
          }
        </span>
        <span>{log.entity}</span>
        <span className="audit-summary">{log.summary}</span>
      </div>
    ));
  const renderCompanyExpenseAnalysisPanel = () => (
    <section
      className={
        "panel dashboard-panel company-expense-analysis-panel " +
        (companyExpenseCollapsed ? "is-collapsed" : "")
      }
    >
      <div className="panel-head company-expense-analysis-head">
        <button
          className="panel-collapse-head"
          onClick={() => setCompanyExpenseCollapsed((current) => !current)}
          aria-expanded={!companyExpenseCollapsed}
        >
          <div>
            <h3>费用统计</h3>
            <span>
              按时间、费用类型和报销人汇总日常费用 · 共{" "}
              {companyExpenseRows.length} 条
            </span>
          </div>
          <ChevronDown size={17} />
        </button>
        <label className="daily-expense-search company-expense-search" aria-label="搜索费用统计">
          <Search size={15} />
          <input
            value={companyExpenseSearch}
            onChange={(event) => setCompanyExpenseSearch(event.target.value)}
            placeholder="搜索单据、类型、报销人"
          />
        </label>
        <Banknote size={18} aria-hidden="true" />
      </div>
      <div className="profit-analysis-body company-expense-analysis-body">
        <div
          className="profit-filter-bar company-expense-filter-bar"
          aria-label="费用统计筛选条件"
        >
          <label>
            开始时间
            <input
              type="date"
              value={companyExpenseFilters.startDate}
              onChange={(event) =>
                setCompanyExpenseFilters((current) => ({
                  ...current,
                  startDate: event.target.value,
                }))
              }
            />
          </label>
          <label>
            结束时间
            <input
              type="date"
              min={companyExpenseFilters.startDate || undefined}
              value={companyExpenseFilters.endDate}
              onChange={(event) =>
                setCompanyExpenseFilters((current) => ({
                  ...current,
                  endDate: event.target.value,
                }))
              }
            />
          </label>
          <label>
            费用类型
            <select
              value={companyExpenseFilters.expenseType}
              onChange={(event) =>
                setCompanyExpenseFilters((current) => ({
                  ...current,
                  expenseType: event.target.value,
                }))
              }
            >
              <option value="">全部费用类型</option>
              {dailyExpenseTypes.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </label>
          <label>
            报销人
            <select
              value={companyExpenseFilters.reimburser}
              onChange={(event) =>
                setCompanyExpenseFilters((current) => ({
                  ...current,
                  reimburser: event.target.value,
                }))
              }
            >
              <option value="">全部报销人</option>
              {reimbursers.map((reimburser) => (
                <option key={reimburser} value={reimburser}>
                  {reimburser}
                </option>
              ))}
            </select>
          </label>
          <button
            className="text-btn profit-filter-reset"
            onClick={() =>
              setCompanyExpenseFilters({
                startDate: "",
                endDate: "",
                expenseType: "",
                reimburser: "",
              })
            }
            disabled={!Object.values(companyExpenseFilters).some(Boolean)}
          >
            清除筛选
          </button>
        </div>
        <div className="profit-summary-grid company-expense-summary-grid">
          <div>
            <span>统计费用</span>
            <strong className="red">{money(companyExpenseTotal)}</strong>
          </div>
          <div>
            <span>费用笔数</span>
            <strong>{companyExpenseRows.length}</strong>
          </div>
        </div>
        <div className="profit-analysis-table company-expense-analysis-table">
          <div className="profit-analysis-row profit-analysis-head">
            <button
              className="table-sort-button"
              type="button"
              onClick={() =>
                setCompanyExpenseDateDescending((current) => !current)
              }
              title={companyExpenseDateDescending ? "切换为正序" : "切换为倒序"}
            >
              时间 {companyExpenseDateDescending ? "↓" : "↑"}
            </button>
            <span>费用类型</span>
            <span>报销人</span>
            <span>费用单据</span>
            <span>成本费用</span>
            <span>备注</span>
          </div>
          {companyExpensePageEntries.map((expense) => (
            <div
              className="profit-analysis-row company-expense-analysis-row"
              key={expense.id}
            >
              <span data-label="时间">{expense.recordDate}</span>
              <span data-label="费用类型">{expense.expenseType}</span>
              <span data-label="报销人">{expense.reimburser}</span>
              <strong data-label="费用单据">{expense.docId}</strong>
              <strong className="red" data-label="成本费用">
                {money(expense.amount)}
              </strong>
              <span data-label="备注">{expense.note || "无备注"}</span>
            </div>
          ))}
          {!companyExpenseRows.length && (
            <div className="empty">暂无符合筛选条件的费用记录</div>
          )}
        </div>
        {companyExpenseRows.length > 0 && (
          <DashboardPagination
            total={companyExpenseRows.length}
            page={companyExpensePage}
            pageSize={companyExpensePageSize}
            pageCount={companyExpensePageCount}
            onPageChange={setCompanyExpensePage}
            onPageSizeChange={setCompanyExpensePageSize}
          />
        )}
      </div>
    </section>
  );
  function renderCostRows(record: RecordItem) {
    const recordCosts = selectedCostItems.filter(
      (cost) => cost.docId === record.docId,
    ).sort((a, b) => {
      const aTime = Date.parse(a.createdAt);
      const bTime = Date.parse(b.createdAt);
      const timeDifference = (Number.isFinite(aTime) ? aTime : 0) - (Number.isFinite(bTime) ? bTime : 0);
      if (timeDifference) return timeDifference;
      const aCreated = /^co(\d+)$/.exec(a.id);
      const bCreated = /^co(\d+)$/.exec(b.id);
      return aCreated && bCreated ? Number(aCreated[1]) - Number(bCreated[1]) : 0;
    });
    let cumulativeCost = 0;
    const renderedRows = recordCosts.map((cost, index) => {
      const previousCost = cumulativeCost;
      cumulativeCost += cost?.amount ?? 0;
      const invoiceAction = canAccess('invoiceLedgerView') ? <button type="button" className="icon-btn" title="发票明细" aria-label={`查看成本发票 ${cost.id}`} onClick={() => setBusinessInvoiceSource({ sourceType: 'cost', sourceId: cost.id, documentId: cost.docId })}><FileText size={15} /></button> : null;
      return <div id={`cost-record-${cost.id}`} key={cost.id}><CostRecordRow invoiceAction={invoiceAction} record={record} cost={cost} previousCost={previousCost} index={index} showCreate={false} formatMoney={money} canEdit={canEditCost && !cost.sourceId} canDelete={canDeleteCost && !cost.sourceId} canCreate={canCreateCost} onEdit={(item) => openCostModal(item as CostItem)} onDelete={(item) => removeCost(item.id)} onCreate={(docId) => openCostModal("new", docId)} />{cost.sourceId && canViewInventory && <button type="button" className="fee-source-link" onClick={() => { setInventorySourceId(cost.sourceId); setActive('inventory'); }}><ExternalLink size={12} />来源单据</button>}</div>;
    });
    return <CostRecordGroup key={record.id} record={record} costs={recordCosts} targetCostId={recordCosts.some(cost => cost.id === pendingCostId) ? pendingCostId! : undefined} formatMoney={money} canCreate={canCreateCost} onCreate={(docId) => openCostModal("new", docId)}>{renderedRows}</CostRecordGroup>;
  }

  function openFundsBusiness(source: FundsSource, target: FundsSource['records'][number]) {
    const denied = () => { throw new Error('来源记录不存在或无业务页面查看权限'); };
    if (source.type === 'payrollPayment') {
      if (!canAccess('payroll')) return denied();
      setFundsSourceFocus({ type: source.type, id: target.id }); setActive('payroll'); return;
    }
    if (source.type === 'dailyExpensePayment') {
      if (!canViewDailyExpenses || !dailyExpenses.some(item => item.id === target.id)) return denied();
      setDailyExpenseSearch(''); setDailyExpenseFilters({ startDate: '', endDate: '', expenseType: '', reimburser: '' }); setDailyExpensePage(1);
      setFundsSourceFocus({ type: source.type, id: target.id }); setActive('dailyExpenses'); return;
    }
    if (source.type === 'supplierPayment' || source.type === 'supplierRefund' || target.inventoryDocumentId && source.type === 'customerRefund') {
      if (!canViewInventory || !canAccess(source.type === 'supplierPayment' ? 'inventoryPurchaseView' : source.type === 'supplierRefund' ? 'inventorySupplierReturns' : 'inventoryCustomerReturns')) return denied();
      setInventoryView(source.type === 'supplierPayment' ? 'purchase' : source.type === 'supplierRefund' ? 'supplierReturns' : 'customerReturns');
      setInventorySourceId(target.inventoryDocumentId || target.id);
      setInventorySourceAsList(true);
      setActive('inventory'); return;
    }
    const clientId = target.clientId;
    const cost = source.type === 'costPayment';
    const base = source.id.startsWith('base:');
    if (!['costPayment', 'customerReceipt', 'customerRefund'].includes(source.type) || !canViewClients || !(cost ? canViewCost : base ? canViewFee : canViewPayment) || !clientId || !clients.some(item => item.id === clientId)) return denied();
    if (cost ? !costs.some(item => item.id === target.id && item.clientId === clientId && item.docId === target.documentId) : base ? !records.some(item => item.id === target.id && item.clientId === clientId) : !payments.some(item => item.id === target.id && item.clientId === clientId && item.docId === target.documentId)) return denied();
    setSelectedId(clientId);
    setProfitDetailScope({ clientId, docId: target.documentId, ...(cost ? { costId: target.id } : {}) });
    setFeeRecordSearch(''); setDetailFeePage(1); setDetailPaymentPage(1); setDetailCostPage(1);
    setPendingCostRecordSelection(cost ? { clientId, docId: target.documentId, costId: target.id } : null);
    setPendingCostId(null); setCostRecordSelection('');
    setFundsSourceFocus({ type: source.type, id: target.id });
    setRecordTab(cost ? 'cost' : base ? 'fee' : 'payment'); setActive('clients');
  }

  return (
    <div className={"app-shell " + (mobileNavOpen ? "mobile-nav-open" : "")}>
      <button
        className="mobile-nav-backdrop"
        type="button"
        aria-label="关闭菜单"
        onClick={() => setMobileNavOpen(false)}
      />
      <AppSidebar
        active={active} session={session} canViewDashboard={canViewDashboard} canViewClients={canViewClients} canViewInventory={canViewInventory} canViewUsers={canViewUsers}
        canViewCompanyExpenses={canViewCompanyExpenses} canViewDailyExpenses={canViewDailyExpenses} canViewCompanyInfo={canViewCompanyInfo}
        canViewPayroll={canAccess('payroll') || canAccess('payrollOwn')}
        onPayroll={() => { setActive('payroll'); setCompanyExpensesExpanded(true); setMobileNavOpen(false); }}
        clientsExpanded={clientsExpanded} companyExpensesExpanded={companyExpensesExpanded} clientGroups={clientGroups}
        hasFilteredClients={filteredClients.length > 0} renderClientGroup={renderClientGroup}
        onDashboard={() => { setActive("dashboard"); setMobileNavOpen(false); }}
        canViewInventoryPage={key => canAccess(key as PermissionKey)} canViewSupplierAccounting={canAccess('financialSupplierAccounting')} canViewSupplierPurchases={canAccess('supplierPurchaseView')} canViewSupplierReturns={canAccess('supplierReturnView')} financialView={financialView} canViewCustomerRefunds={canAccess('customerRefunds')} canViewFunds={(canAccess('fundsView') || canAccess('fundsHistoryView'))} canViewInvoices={canAccess('invoiceLedgerView')} canViewFinancial={(canAccess('fundsView') || canAccess('fundsHistoryView')) || canAccess('invoiceLedgerView') || canAccess('customerRefunds') || canAccess('financial') || canViewCostPaymentStatistics || canAccess('supplierPurchaseView') || canAccess('supplierReturnView')} canViewReminders={canAccess('financialCustomerReminders')} canViewCostPayments={canViewCostPaymentStatistics} canViewClientProfitAnalysis={canViewClientProfitAnalysis}
        onFinancial={view => { setFinancialView(view); setInventorySourceId(undefined); setActive('financial'); setMobileNavOpen(false); }}
        inventoryView={inventoryView} inventoryExpanded={inventoryExpanded} canViewInventoryCost={session?.role === '管理员' || Boolean(sessionPermissionGroup?.permissions.includes('inventoryCost'))}
        onInventoryView={view => { setInventorySourceId(undefined); setInventoryView(view); setActive('inventory'); setMobileNavOpen(false); }}
        onInventory={() => {
          if (inventoryExpanded) {
            setInventoryExpanded(false);
            return;
          }
          setInventoryExpanded(true);
          setInventorySourceId(undefined);
          setInventoryView('summary');
          setActive('inventory');
        }}
        onClients={() => {
          const alreadyOnClients = active === "clients";
          setActive("clients");
          setClientsExpanded((current) => alreadyOnClients ? !current : false);
          if (!alreadyOnClients) setMobileNavOpen(false);
        }}
        onCompanyExpenses={() => { setActive("companyExpenses"); setCompanyExpensesExpanded((current) => !current); setMobileNavOpen(false); }}
        onDailyExpenses={() => { setActive("dailyExpenses"); setCompanyExpensesExpanded(true); setMobileNavOpen(false); }}
        onCompanyInfo={() => { setActive("companyInfo"); setCompanyExpensesExpanded(true); setMobileNavOpen(false); }}
        onUsers={() => { setActive("users"); setMobileNavOpen(false); }} onLogout={logout}
      />
      <main className="main">
        <header className="topbar">
          <nav className="page-history-controls" aria-label="页面历史">
            <button type="button" className="icon-btn" title="返回上一页" aria-label="返回上一页" disabled={!pageHistory?.canBack && !(active === 'clients' && selectedId)} onClick={() => {
              if (pageHistory?.canBack) pageHistory.back();
              else if (!pageHistory?.blocked()) setSelectedId('');
            }}><ArrowLeft size={17} /></button>
            <button type="button" className="icon-btn" title="前进下一页" aria-label="前进下一页" disabled={!pageHistory?.canForward} onClick={() => pageHistory?.forward()}><ArrowRight size={17} /></button>
          </nav>
          <button
            className="mobile-menu icon-btn"
            type="button"
            aria-label={mobileNavOpen ? "关闭菜单" : "打开菜单"}
            aria-controls="main-navigation"
            aria-expanded={mobileNavOpen}
            onClick={() => setMobileNavOpen((current) => !current)}
          >
            <Menu size={19} />
          </button>
          <div className="topbar-title">
            <p className="eyebrow">
              {active === "dashboard"
                ? "OVERVIEW"
                : active === "clients"
                  ? "CLIENTS"
                  : active === "financial" ? "FINANCE" : active === "inventory" ? "INVENTORY" : active === "companyExpenses"
                    ? "COMPANY EXPENSES"
                    : active === "dailyExpenses"
                      ? "DAILY EXPENSES"
                      : active === "companyInfo"
                        ? "COMPANY INFORMATION"
                      : active === 'payroll' ? 'PAYROLL' : "ACCESS CONTROL"}
            </p>
            <div className="page-title-with-tools"><h2>
              {active === "dashboard"
                ? "业务总览"
                : active === "clients"
                  ? "客户管理"
                  : active === "financial" ? (financialView === 'funds' ? '资金账户管理' : financialView === 'invoices' ? '发票台账管理' : financialView === 'approvals' ? '付款审批' : financialView === 'customerRefunds' ? '客户退款管理' : financialView === 'reminders' ? '客户收款提醒' : financialView === 'profit' ? '客户利润分析' : financialView === 'customerPayments' ? '客户零星付款管理' : financialView === 'supplierPurchases' ? '供应商采购结算' : financialView === 'supplierReturns' ? '供应商退款管理' : '供应商往来统计') : active === "inventory" ? (inventoryView === "customerReturns" || inventoryView === "supplierReturns" || inventoryView === "returns" ? "退货管理" : ['stock', 'devices'].includes(inventoryView) ? "库存管理" : inventoryView === "summary" ? "统计概览" : inventoryView === "drafts" ? "待确认草稿" : inventoryTabs.find(([key]) => key === inventoryView)?.[1] ?? "进销存管理") : active === "companyExpenses"
                    ? "公司台账管理"
                    : active === "dailyExpenses"
                      ? "日常费用管理"
                      : active === "companyInfo"
                        ? "公司信息管理"
                      : active === 'payroll' ? '工资管理' : "权限管理"}
            </h2>
            {active === 'inventory' && inventoryView === 'products' && <div id="product-page-tools" />}
            {active === 'inventory' && inventoryView === 'suppliers' && <div id="supplier-page-tools" />}
            {active === 'inventory' && inventoryView === 'purchase' && <div id="purchase-page-tools" />}
            {active === 'inventory' && inventoryView === 'dispatch' && <div id="dispatch-page-tools" />}
            {active === 'inventory' && inventoryView === 'movements' && <div id="movement-page-tools" />}
            {active === 'inventory' && inventoryView === 'manage' && <div id="manage-page-tools" />}
            {active === 'inventory' && inventoryView === 'profitLoss' && <div id="profit-loss-page-tools" />}
            </div>
          </div>
          <div className="top-actions">
            <span className="today">
              <CalendarDays size={15} />
              {new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric" }).format(new Date())}
            </span>
            <div
              className="account-menu"
              onMouseEnter={handleAccountMenuEnter}
              onMouseLeave={handleAccountMenuLeave}
            >
              <button
                className="top-avatar"
                onClick={toggleAccountMenu}
                aria-label="账户菜单"
                aria-expanded={accountMenuOpen}
              >
                {session.name.slice(0, 1)}
              </button>
              {accountMenuOpen && (
                <div className="account-menu-popover">
                  <div className="account-menu-user">
                    <strong>{session.username || session.name}</strong>
                    <span>{session.role}</span>
                  </div>
                  <div className="account-menu-divider" />
                  <button
                    onClick={() => {
                      setNewPassword("");
                      setConfirmPassword("");
                      closeAccountMenu();
                      setPasswordModal(true);
                    }}
                  >
                    <ShieldCheck size={16} />
                    修改密码
                  </button>
                  <button
                    className="account-menu-logout"
                    onClick={() => {
                      closeAccountMenu();
                      logout();
                    }}
                  >
                    <LogOut size={16} />
                    退出登录
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>
        {active === "dashboard" && (
          <>
            <section className="welcome">
              <div>
                <p className="eyebrow">
                  GOOD MORNING, {session.name.toUpperCase()}
                </p>
                <div className="dashboard-title-row"><h1>今天也把账目理清楚。</h1>
                  <div className="dashboard-filter-actions">
                    <div className="dashboard-filter-wrap" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDashboardFilterOpen(false); }}><button type="button" className="secondary-btn small dashboard-filter-btn" aria-expanded={dashboardFilterOpen} onClick={() => setDashboardFilterOpen(open => !open)}><Filter size={14} />筛选</button>{dashboardFilterOpen && <div className="dashboard-filter-dropdown"><strong>筛选统计时间</strong><div className="form-grid"><label>开始时间<input type="date" value={dashboardDateRange.start} onChange={(event) => updateDashboardStart(event.target.value)} /></label><label>结束时间<input type="date" min={dashboardDateRange.start || undefined} value={dashboardDateRange.end} onChange={(event) => updateDashboardEnd(event.target.value)} /></label></div><div className="modal-actions"><button type="button" className="primary-btn" onClick={() => setDashboardFilterOpen(false)}>确定</button></div></div>}</div>
                    {(dashboardDateRange.start || dashboardDateRange.end) && <button type="button" className="text-btn profit-filter-reset" onClick={() => { setDashboardDateRange({ start: '', end: '' }); setDashboardFilterOpen(false); }}>清除筛选</button>}
                  </div>
                </div>
                <p>客户服务周期和回款状态都在这里。</p>
              </div>
              <div className="welcome-rate">
                <div className="welcome-rate-summary"><span>回款率</span><strong>
                  {totals.total
                    ? Math.round((totals.paid / totals.total) * 100)
                    : 0}
                  %
                </strong></div>
                <div className="welcome-rate-bar">
                  <span
                    style={{
                      width: `${totals.total ? (totals.paid / totals.total) * 100 : 0}%`,
                    }}
                  />
                </div>
              </div>
            </section>
            <h3 className="dashboard-income-heading">经营收支统计</h3>
            <DashboardOperatingSummary revenue={totals.total} received={totals.paid}
              dailyExpenses={dashboardDailyExpenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0)}
              costs={dashboardCosts.reduce((sum, cost) => sum + Number(cost.amount || 0), 0)}
              canViewCosts={canViewCost || canViewClientProfitAnalysis} canViewPayroll={canAccess('payroll')} userId={session.id}
              start={dashboardDateRange.start} end={dashboardDateRange.end} formatMoney={money} />
            <DashboardFinanceSummary costs={dashboardCosts} start={dashboardDateRange.start} end={dashboardDateRange.end}
              onSupplierAmount={canAccess('supplierPurchaseView') ? metric => {
                setDashboardSettlementJump({ kind: 'purchase', supplierId: '', unknown: false, amountFilter: metric === 'total' ? undefined : metric, start: dashboardDateRange.start, end: dashboardDateRange.end });
                setFinancialView('supplierPurchases'); setActive('financial');
              } : undefined}
              onCostAmount={canViewCostPaymentStatistics ? metric => {
                setDashboardUnknownCostFilter({ start: dashboardDateRange.start, end: dashboardDateRange.end, metric });
                setFinancialView('customerPayments'); setActive('financial');
              } : undefined}
              onStockValue={() => { setInventoryView('stock'); setActive('inventory'); }}
              onSupplierOffsets={canAccess('supplierPurchaseView') ? () => {
                setDashboardSettlementJump({ kind: 'purchase', supplierId: '', unknown: false, offsetOnly: true, start: dashboardDateRange.start, end: dashboardDateRange.end });
                setFinancialView('supplierPurchases'); setActive('financial');
              } : undefined}
              onUnknownCostPayments={canViewCostPaymentStatistics ? () => {
                setDashboardUnknownCostFilter({ start: dashboardDateRange.start, end: dashboardDateRange.end });
                setFinancialView('customerPayments'); setActive('financial');
              } : undefined}
              onUnknownPayments={canAccess('supplierPurchaseView') ? () => {
                setDashboardSettlementJump({ kind: 'purchase', supplierId: '', unknown: true, start: dashboardDateRange.start, end: dashboardDateRange.end });
                setFinancialView('supplierPurchases'); setActive('financial');
              } : undefined}
              canViewSupplier={canViewInventory && canAccess('inventoryCost') && (canAccess('supplierPurchaseView') || canAccess('financialSupplierAccounting'))}
              canViewStock={canViewInventory && canAccess('inventoryCost') && canAccess('inventoryStockView')}
              canViewPayments={canViewCostPaymentStatistics} formatMoney={money} />
            <section className="dashboard-grid">
              <RecentClientsPanel
                entries={recentClientsPageEntries}
                totalClients={clients.length}
                collapsed={recentClientsCollapsed}
                page={recentClientsPage}
                pageSize={recentClientsPageSize}
                pageCount={recentClientsPageCount}
                onToggle={() => setRecentClientsCollapsed((current) => !current)}
                onSelect={(id) => { setSelectedId(id); setActive("clients"); }}
                onViewAll={() => setActive("clients")}
                onPageChange={setRecentClientsPage}
                onPageSizeChange={setRecentClientsPageSize}
                formatCreatedAt={formatClientCreatedAt}
              />
            </section>
          </>
        )}
        {active === "companyExpenses" && canViewCompanyExpenses && (
          <ExpensesPage>{renderCompanyExpenseAnalysisPanel()}</ExpensesPage>
        )}
        {active === 'payroll' && (canAccess('payroll') || canAccess('payrollOwn')) && <DeferredModule name="工资管理"><PayrollPanel key={`${session.id}:${payrollPermissions.map(permission => canAccess(permission.key) ? '1' : '0').join('')}`} sourceId={fundsSourceFocus?.type === 'payrollPayment' ? fundsSourceFocus.id : undefined} onClearSource={() => setFundsSourceFocus(null)} apiFetch={apiFetch} canAccess={canAccess} userId={session.id} readOnly={session.role === '查看者'} onChanged={() => { void serverSync.pollNow(); }} /></DeferredModule>}
        {active === "companyInfo" && canViewCompanyInfo && (
          <CompanyInfoPanel
            entries={filteredCompanyInfoEntries}
            pageEntries={companyInfoPageEntries}
            search={companyInfoSearch}
            onSearchChange={setCompanyInfoSearch}
            page={companyInfoPage}
            pageSize={companyInfoPageSize}
            pageCount={companyInfoPageCount}
            onPageChange={setCompanyInfoPage}
            onPageSizeChange={setCompanyInfoPageSize}
            canCreate={!!canCreateCompanyInfo}
            canEdit={!!canEditCompanyInfo}
            canDelete={!!canDeleteCompanyInfo}
            canViewPassword={!!canViewCompanyInfoPassword}
            revealedPasswords={revealedCompanyInfoPasswords}
            onReveal={async (id) => {
              for (let attempt = 0; pendingCompanyInfoPasswords.current.has(id) && attempt < 50; attempt += 1)
                await new Promise((resolve) => window.setTimeout(resolve, 100));
              if (pendingCompanyInfoPasswords.current.has(id)) return notify("信息尚未保存，请稍后重试");
              try {
                const response = await apiFetch(`/api/company-info/${encodeURIComponent(id)}/password`);
                if (!response.ok) return notify("无权查看或密码读取失败");
                const result = (await response.json()) as { password: string };
                setRevealedCompanyInfoPasswords((current) => ({ ...current, [id]: result.password }));
              } catch {
                notify("密码读取失败，请稍后重试");
              }
            }}
            onAdd={openCompanyInfoCreate}
            onEdit={openCompanyInfoEdit}
            onDelete={removeCompanyInfo}
          />
        )}
        {companyInfoModalOpen && (
          <Modal title={editingCompanyInfoId ? "编辑信息记录" : "添加信息记录"} onClose={closeCompanyInfoModal}>
            <div className="form-grid">
              {(["name", "username", "password"] as const).map((field) => (
                <label key={field}>
                  {field === "name" ? "名称" : field === "username" ? "用户名" : "密码"}
                  <input type="text" autoComplete="off" value={companyInfoForm[field]} onChange={(event) => updateCompanyInfoField(field, event.target.value)} />
                </label>
              ))}
              <label>确认密码<input type="text" autoComplete="off" value={companyInfoPasswordConfirm} onChange={(event) => setCompanyInfoPasswordConfirm(event.target.value)} /></label>
              {(["url", "note"] as const).map((field) => (
                <label className="company-info-form-full" key={field}>
                  {field === "url" ? "网址" : "备注"}
                  <input type="text" autoComplete="off" value={companyInfoForm[field]} onChange={(event) => updateCompanyInfoField(field, event.target.value)} />
                </label>
              ))}
            </div>
            <div className="modal-actions">
              <button className="secondary-btn" onClick={closeCompanyInfoModal}>取消</button>
              <button className="primary-btn" onClick={saveCompanyInfo}>保存信息</button>
            </div>
          </Modal>
        )}
        {active === "dailyExpenses" && canViewDailyExpenses && (
          <section className="daily-expenses-page">
            <div className="panel-head daily-expenses-head">
              <div className="daily-expenses-title">
                <h3>日常费用管理</h3>
                <RecordFilter title="日常费用筛选" open={dailyExpenseFilterOpen} centered active={Boolean(dailyExpenseFilters.startDate || dailyExpenseFilters.endDate)} onOpenChange={setDailyExpenseFilterOpen}>
                  <label>开始日期<input type="date" value={dailyExpenseFilters.startDate} max={dailyExpenseFilters.endDate || undefined} onChange={event => setDailyExpenseFilters(current => ({ ...current, startDate: event.target.value }))} /></label>
                  <label>结束日期<input type="date" value={dailyExpenseFilters.endDate} min={dailyExpenseFilters.startDate || undefined} onChange={event => setDailyExpenseFilters(current => ({ ...current, endDate: event.target.value }))} /></label>
                </RecordFilter>
                <label className="daily-expense-search" aria-label="搜索日常费用">
                  <Search size={15} />
                  <input
                    value={dailyExpenseSearch}
                    onChange={(event) => setDailyExpenseSearch(event.target.value)}
                    placeholder="搜索单据、类型、报销人"
                  />
                </label>
                <select className="daily-expense-filter-select" aria-label="筛选费用类型" value={dailyExpenseFilters.expenseType} onChange={event => setDailyExpenseFilters(current => ({ ...current, expenseType: event.target.value }))}><option value="">全部费用类型</option>{sortTextValues([...new Set([...dailyExpenseTypes, ...dailyExpenses.map(item => item.expenseType)].filter(Boolean))]).map(value => <option key={value} value={value}>{value}</option>)}</select>
                <select className="daily-expense-filter-select" aria-label="筛选报销人" value={dailyExpenseFilters.reimburser} onChange={event => setDailyExpenseFilters(current => ({ ...current, reimburser: event.target.value }))}><option value="">全部报销人</option>{sortTextValues([...new Set([...reimbursers, ...dailyExpenses.map(item => item.reimburser)].filter(Boolean))]).map(value => <option key={value} value={value}>{value}</option>)}</select>
                <button type="button" className="secondary-btn small" disabled={!dailyExpenseRows.length} onClick={exportDailyExpenses}><Download size={15} />导出</button>
                {(dailyExpenseSearch || Object.values(dailyExpenseFilters).some(Boolean)) && <button type="button" className="text-btn" onClick={() => { setDailyExpenseSearch(''); setDailyExpenseFilters({ startDate: '', endDate: '', expenseType: '', reimburser: '' }); }}>清除筛选</button>}
                {fundsSourceFocus?.type === 'dailyExpensePayment' && <button type="button" className="text-btn" onClick={() => setFundsSourceFocus(null)}>清除来源筛选</button>}
                <span>记录公司日常报销支出与费用凭证</span>
              </div>
              <div className="toolbar-actions">
                <button
                  className="secondary-btn small"
                  onClick={openDailyExpenseTypeManager}
                  disabled={!canManageDailyExpenseTypes}
                >
                  <Settings size={15} />
                  费用类型
                </button>
                <button
                  className="secondary-btn small"
                  onClick={openDailyExpenseReimburserManager}
                  disabled={!canManageDailyExpenseReimbursers}
                >
                  <Settings size={15} />
                  报销人
                </button>
                <button
                  className="primary-btn small"
                  onClick={() => openDailyExpenseModal("new")}
                  disabled={!canCreateDailyExpense}
                >
                  <Plus size={16} />
                  添加日常费用
                </button>
              </div>
            </div>
            <DailyExpenseTable
              expenses={dailyExpensePageEntries}
              permissions={{ pay: canAccess('dailyExpensePay') && session?.role !== '查看者', edit: canEditDailyExpense, delete: canDeleteDailyExpense }}
              dateDescending={dailyExpenseDateDescending}
              onToggleDateSort={toggleDailyExpenseDateSort}
              onPay={setDailyExpensePayment}
              onEdit={openDailyExpenseModal}
              onDelete={removeDailyExpense}
            />
            {dailyExpenseRows.length > 0 && (
              <div className="daily-expense-pagination">
                <DashboardPagination
                  total={dailyExpenseRows.length}
                  page={dailyExpensePage}
                  pageSize={dailyExpensePageSize}
                  pageCount={dailyExpensePageCount}
                  onPageChange={setDailyExpensePage}
                  onPageSizeChange={setDailyExpensePageSize}
                />
              </div>
            )}
          </section>
        )}

        {active === 'dailyExpenses' && canAccess('dailyExpenses') && <DailyExpensePayment expense={dailyExpensePayment} onClose={() => setDailyExpensePayment(null)} onSaved={() => { void serverSync.pollNow(); }} />}
        {active === 'financial' && financialView === 'funds' && (canAccess('fundsView') || canAccess('fundsHistoryView')) && session && <DeferredModule name="资金账户管理"><FundsAccounts key={session.id} session={session} users={users} permissions={sessionPermissionGroup?.permissions || []} onOpenSource={openFundsBusiness} /></DeferredModule>}
        {active === 'financial' && financialView === 'invoices' && canAccess('invoiceLedgerView') && <DeferredModule name="发票台账管理"><InvoiceLedger onOpenClient={canAccess('clients') ? (clientId, docId) => {
          if (!clients.some(client => client.id === clientId)) return;
          setSelectedId(clientId);
          setProfitDetailScope(docId ? { clientId, docId } : null);
          setFeeRecordSearch('');
          setDetailFeePage(1);
          setPendingCostRecordSelection(null);
          setPendingCostId(null);
          setCostRecordSelection('');
          setRecordTab('fee');
          setActive('clients');
        } : undefined} onOpenSource={(source, clientId) => {
          if (source.sourceType === 'purchaseLine' || source.sourceType === 'dispatchLine') {
            setInventoryView(source.sourceType === 'purchaseLine' ? 'purchase' : 'dispatch');
            setInventorySourceId(source.documentId);
            setInventorySourceAsList(true);
            setActive('inventory');
          } else if (clientId && clients.some(client => client.id === clientId)) {
            setSelectedId(clientId);
            setProfitDetailScope({ clientId, docId: source.documentId, ...(source.sourceType === 'cost' ? { costId: source.sourceId } : {}) });
            setFeeRecordSearch('');
            setDetailFeePage(1);
            setDetailCostPage(1);
            setPendingCostRecordSelection(source.sourceType === 'cost' ? { clientId, docId: source.documentId, costId: source.sourceId } : null);
            setPendingCostId(null);
            setCostRecordSelection('');
            setRecordTab(source.sourceType === 'cost' ? 'cost' : 'fee');
            setActive('clients');
          }
        }} onAddClient={canCreateClient ? (name, onCreated, onClose) => { openClient("new"); setFormClient(current => ({ ...current, company: name })); inventoryClientCreated.current = onCreated; inventoryClientClosed.current = onClose; } : undefined} /></DeferredModule>}
        {active === "financial" && financialView === 'reminders' && canAccess('financialCustomerReminders') && <section className="financial-reminders">
              <div
                className={
                  "panel dashboard-panel " +
                  (remindersCollapsed ? "is-collapsed" : "")
                }
              >
                <div className="panel-head">
                  <button
                    className="panel-collapse-head"
                    onClick={() => setRemindersCollapsed((current) => !current)}
                    aria-expanded={!remindersCollapsed}
                  >
                    <div>
                      <h3>客户收款提醒</h3>
                      <span>
                        所有客户待收款 · 共{" "}
                        {reminderRecords.length} 条
                      </span>
                    </div>
                    <ChevronDown size={17} />
                  </button>
                  <Banknote size={18} />
                </div>
                <div className="dashboard-panel-body">
                  <div className="dashboard-reminder-grid">
                    {remindersPageEntries.map((r) => {
                      const c = clients.find((x) => x.id === r.clientId);
                      return (
                        <div className="dashboard-reminder-card" key={r.id}>
                          <div>
                            <strong>{c?.company ?? "未知客户"}</strong>
                            <small>
                              {c?.name || "未设置客户"} ·{" "}
                              {r.feeType || "费用记录"}
                            </small>
                            <small>预计支付 {r.paymentDate || "待定"}</small>
                          </div>
                          <b>{money(r.fee - paidFor(r))}</b>
                        </div>
                      );
                    })}
                    {!reminderRecords.length && (
                      <div className="empty">暂无收款提醒</div>
                    )}
                  </div>
                  <DashboardPagination
                    total={reminderRecords.length}
                    page={remindersPage}
                    pageSize={remindersPageSize}
                    pageCount={remindersPageCount}
                    onPageChange={setRemindersPage}
                    onPageSizeChange={setRemindersPageSize}
                  />
                </div>
              </div>
        </section>}
        {(active === "inventory" || active === "financial" && ['suppliers', 'supplierPurchases', 'supplierReturns'].includes(financialView) && canAccess('inventoryCost') && canAccess(financialView === 'supplierPurchases' ? 'supplierPurchaseView' : financialView === 'supplierReturns' ? 'supplierReturnView' : 'financialSupplierAccounting')) && canViewInventory && <DeferredModule name="进销存管理"><InventoryPanel incomingSettlementJump={dashboardSettlementJump} onSettlementJumpConsumed={() => setDashboardSettlementJump(null)} onCustomerRefund={canAccess('customerRefunds') ? id => { setInventorySourceId(id); setFinancialView('customerRefunds'); setActive('financial'); } : undefined} employees={employees} view={active === 'financial' ? financialView === 'supplierPurchases' ? 'financialPurchase' : financialView === 'supplierReturns' ? 'financialReturns' : 'financial' : inventoryView} onFinancialSettlement={kind => setFinancialView(kind === 'purchase' ? 'supplierPurchases' : 'supplierReturns')} onViewChange={view => { setInventoryView(view); setActive('inventory'); }} sourceId={inventorySourceId} sourceAsList={inventorySourceAsList} onChanged={() => { void serverSync.pollNow(); }} onAddClient={canCreateClient ? (name, onCreated, onClose) => { openClient("new"); setFormClient(current => ({ ...current, company: name })); inventoryClientCreated.current = onCreated; inventoryClientClosed.current = onClose; } : undefined} onClient={(clientId, docId) => { setSelectedId(clientId); setProfitDetailScope(docId ? { clientId, docId } : null); setActive('clients'); }} /></DeferredModule>}
        {active === 'financial' && financialView === 'customerRefunds' && canAccess('customerRefunds') && <CustomerRefundManagement sourceId={inventorySourceId} onChanged={() => { void serverSync.pollNow(); }} />}
            {active === "financial" && financialView === 'customerPayments' && canViewCostPaymentStatistics && <div className="clients-profit-analysis">
              <UnpaidCostsPanel key={session.id} userId={session.id} costs={costs} clients={clients} canPay={canCreateCostPayment} canEditPayment={canEditCostPayment} canDeletePayment={canDeleteCostPayment} formatMoney={money}
                incomingUnknownFilter={dashboardUnknownCostFilter} onUnknownFilterConsumed={() => setDashboardUnknownCostFilter(null)}
                onOpenClient={(clientId, docId, costId) => {
                  setProfitDetailScope(docId ? { clientId, docId, costId } : null);
                  setFeeRecordSearch("");
                  setDetailFeePage(1);
                  setDetailPaymentPage(1);
                  setDetailCostPage(1);
                  setPendingCostRecordSelection(docId && costId ? { clientId, docId, costId } : null);
                  setPendingCostId(null);
                  setCostRecordSelection("");
                  setRecordTab(docId ? "cost" : "fee");
                  setSelectedId(clientId);
                  setActive("clients");
                }}
                upload={async file => {
                  if (!isSupportedAttachment(file)) throw new Error("不支持的附件类型");
                  if (file.size > MAX_ATTACHMENT_SIZE) throw new Error("单个附件不能超过100 MB");
                  return uploadAttachment(file);
                }}
                removeUpload={async id => { await apiFetch(`/api/uploads/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null); }}
                onEditCost={canEditCost ? cost => { setSelectedId(cost.clientId); setActive('clients'); setRecordTab('cost'); openCostModal(cost); } : undefined}
                onPay={serverSync.payCosts} />
            </div>}
            {active === "financial" && financialView === 'profit' && canViewClientProfitAnalysis && (
              <div className="clients-profit-analysis">
                <ProfitAnalysisPanel
                  collapsed={profitAnalysisCollapsed}
                  onToggleCollapsed={() => setProfitAnalysisCollapsed((current) => !current)}
                  search={profitSearch}
                  onSearchChange={setProfitSearch}
                  arrearsOnly={profitArrearsOnly}
                  onToggleArrearsOnly={() => setProfitArrearsOnly((current) => !current)}
                  zeroCostOnly={profitZeroCostOnly}
                  onToggleZeroCostOnly={() => setProfitZeroCostOnly((current) => !current)}
                  filters={profitFilters}
                  onFiltersChange={(update) => setProfitFilters(update)}
                  employees={profitAnalysisEmployees}
                  clients={profitAnalysisClients}
                  customerTypes={clientGroups}
                  feeTypes={feeTypes}
                  rows={profitAnalysisPageEntries}
                  exportRows={profitAnalysisRows}
                  totalRows={profitAnalysisRows.length}
                  summary={profitAnalysisSummary}
                  page={profitAnalysisPage}
                  pageSize={profitAnalysisPageSize}
                  pageCount={profitAnalysisPageCount}
                  onPageChange={setProfitAnalysisPage}
                  onPageSizeChange={setProfitAnalysisPageSize}
                  onReset={() => {
                    setProfitFilters({ startDate: "", endDate: "", employee: "", customerTypeId: "", feeType: "" });
                    setProfitSearch("");
                    setProfitArrearsOnly(false);
                    setProfitZeroCostOnly(false);
                  }}
                  formatMoney={money}
                  onOpenClient={(clientId, docId) => {
                    setProfitDetailScope({ clientId, docId });
                    setFeeRecordSearch("");
                    setDetailFeePage(1);
                    setDetailPaymentPage(1);
                    setDetailCostPage(1);
                    setRecordTab("fee");
                    setSelectedId(clientId);
                    setActive("clients");
                  }}
                />
              </div>
            )}
        {active === "clients" && (
          <ClientManagementPage>
            {!selected && canViewRecentClients && (
              <RecentClientsPanel
                entries={recentClientsPageEntries}
                totalClients={clients.length}
                collapsed={recentClientsCollapsed}
                page={recentClientsPage}
                pageSize={recentClientsPageSize}
                pageCount={recentClientsPageCount}
                onToggle={() => setRecentClientsCollapsed((current) => !current)}
                onSelect={setSelectedId}
                onPageChange={setRecentClientsPage}
                onPageSizeChange={setRecentClientsPageSize}
                formatCreatedAt={formatClientCreatedAt}
              />
            )}
            {!selected && (
              <ClientListToolbar search={search} canCreate={canCreateClient} onSearchChange={setSearch} onAdd={() => openClient("new")} />
            )}
            {!selected && renderRegionDirectoryFilters()}
            {false && (
              <div className="client-directory panel">
                {clientGroups
                  .filter(
                    (group) =>
                      !searchActive ||
                      filteredClients.some(
                        (client) => client.groupId === group.id,
                      ),
                  )
                  .map((group) => {
                    const groupCollapsed =
                      !searchActive &&
                      directoryCollapsedGroups.includes(group.id);
                    const groupSubgroups = clientSubgroups.filter(
                      (subgroup) => subgroup.groupId === group.id,
                    );
                    const visibleSubgroups = groupSubgroups.filter(
                      (subgroup) =>
                        !searchActive ||
                        filteredClients.some(
                          (client) =>
                            client.groupId === group.id &&
                            client.subgroupId === subgroup.id,
                        ),
                    );
                    return (
                      <section className="directory-group" key={group.id}>
                        <button
                          className="directory-group-head"
                          onClick={() =>
                            setDirectoryCollapsedGroups((current) =>
                              groupCollapsed
                                ? current.filter((id) => id !== group.id)
                                : [...current, group.id],
                            )
                          }
                          aria-expanded={!groupCollapsed}
                        >
                          <span className="directory-collapse-icon">
                            <ChevronDown size={15} />
                          </span>
                          <strong>{group.name}</strong>
                          <span>
                            {
                              filteredClients.filter(
                                (c) => c.groupId === group.id,
                              ).length
                            }{" "}
                            位客户
                          </span>
                        </button>
                        {!groupCollapsed &&
                          visibleSubgroups.map((subgroup) => {
                            const subgroupCollapsed =
                              !searchActive &&
                              directoryCollapsedSubgroups.includes(subgroup.id);
                            const subgroupClients = sortClientsByNameLength(
                              filteredClients.filter(
                                (c) => c.subgroupId === subgroup.id,
                              ),
                            );
                            return (
                              <div
                                className="directory-subgroup"
                                key={subgroup.id}
                              >
                                <button
                                  className="directory-subgroup-head"
                                  onClick={() =>
                                    setDirectoryCollapsedSubgroups((current) =>
                                      subgroupCollapsed
                                        ? current.filter(
                                            (id) => id !== subgroup.id,
                                          )
                                        : [...current, subgroup.id],
                                    )
                                  }
                                  aria-expanded={!subgroupCollapsed}
                                >
                                  <span className="directory-collapse-icon">
                                    <ChevronDown size={14} />
                                  </span>
                                  <strong>{subgroup.name}</strong>
                                  <span>{subgroupClients.length} 位</span>
                                </button>
                                {!subgroupCollapsed && (
                                  <div className="directory-client-grid">
                                    {subgroupClients.map((c) => (
                                      <div
                                        className="directory-client"
                                        key={c.id}
                                      >
                                        <button
                                          className="directory-client-main"
                                          onClick={() => {
                                            setSelectedId(c.id);
                                            setActive("clients");
                                          }}
                                        >
                                          <span className="client-avatar">
                                            {c.name.slice(0, 1)}
                                          </span>
                                          <span>
                                            <strong>{c.company}</strong>
                                            <small>
                                              {c.name} · {c.phone}
                                            </small>
                                          </span>
                                        </button>
                                        <div className="directory-client-actions">
                                          <button
                                            className="icon-btn"
                                            onClick={() => {
                                              setSelectedId(c.id);
                                              setActive("clients");
                                            }}
                                            aria-label={`查看${c.name}`}
                                            title="查看客户详情"
                                          >
                                            <ChevronRight size={15} />
                                          </button>
                                          <button
                                            className="icon-btn"
                                            onClick={() => openClient(c)}
                                            disabled={!canEditClient}
                                            aria-label={`编辑${c.name}`}
                                            title="编辑客户"
                                          >
                                            <Edit3 size={15} />
                                          </button>
                                          <button
                                            className="icon-btn danger"
                                            onClick={() => removeClient(c.id)}
                                            disabled={!canDeleteClient || serverSync.deletingCustomer}
                                            data-deletion-pending={canDeleteClient && serverSync.deletingCustomer || undefined}
                                            aria-label={`删除${c.name}`}
                                            title="删除客户"
                                          >
                                            <Trash2 size={15} />
                                          </button>
                                        </div>
                                      </div>
                                    ))}
                                    {!subgroupClients.length && (
                                      <div className="sub-empty">
                                        该二级分类暂无客户
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        {!visibleSubgroups.length && (
                          <div className="sub-empty">该分组暂无匹配分类</div>
                        )}
                      </section>
                    );
                  })}
                {!filteredClients.length && (
                  <div className="empty">暂无匹配客户</div>
                )}
              </div>
            )}
            {selected && (
              <FeeDetailPage>
                <CustomerDetailHeader
                  company={selected.company}
                  name={selected.name}
                  createdAt={selected.createdAt}
                  phone={selected.phone}
                  email={selected.email}
                  onBack={() => { if (pageHistory?.canBack) pageHistory.back(); else if (!pageHistory?.blocked()) setSelectedId(''); }}
                />
                {visibleRecordTab === "fee" ? (
                  <>
                    <RecordPanelHeader
                      active="fee"
                      canViewCost={canViewCost}
                      canViewInfo={canViewInfo}
                      onTabChange={setRecordTab}
                      description="可多次添加，按开始时间管理"
                      actions={(
                        <>
                        <label className="search-wrap fee-record-search">
                          <Search size={15} aria-hidden="true" />
                          <input
                            value={feeRecordSearch}
                            onChange={(event) =>
                              setFeeRecordSearch(event.target.value)
                            }
                            placeholder="搜索业务经理或费用类型"
                            aria-label="搜索业务经理或费用类型"
                          />
                        </label>
                        <button
                          className="secondary-btn small"
                          onClick={() => {
                            setEditingEmployee(null);
                            setEmployeeName("");
                            setEmployeeModalOpen(true);
                          }}
                          disabled={!canManageEmployees}
                        >
                          <Settings size={15} />
                          业务经理管理
                        </button>
                        <button
                          className="secondary-btn small"
                          onClick={() => {
                            setEditingFeeType(null);
                            setFeeTypeName("");
                            setFeeTypeModalOpen(true);
                          }}
                          disabled={!canManageFeeTypes}
                        >
                          <Settings size={15} />
                          费用类型
                        </button>
                        <button
                          className="primary-btn small"
                          onClick={() => openRecord("new")}
                          disabled={!canCreateFee}
                        >
                          <Plus size={16} />
                          增加费用
                        </button>
                        </>
                      )}
                    />
                    <RecordSummary
                      total={money(filteredDetailFeeRecords.reduce((sum, row) => sum + row.fee, 0))}
                      paid={money(filteredDetailFeeRecords.reduce((sum, row) => sum + paidFor(row) + refundedFor(row), 0))}
                      refunded={money(filteredDetailFeeRecords.reduce((sum, row) => sum + refundedFor(row), 0))}
                      unpaid={money(filteredDetailFeeRecords.reduce((sum, row) => sum + Math.max(0, row.fee - paidFor(row)), 0))}
                      refundable={money(filteredDetailFeeRecords.reduce((sum, row) => sum + Math.max(0, paidFor(row) - row.fee), 0))}
                    />
                    <ScrollableRecords>
                      <FeeRecordTableHeader />
                      {detailFeePageEntries.map((r) => (
                          <div key={r.id}>
                        <FeeRecordRow
                          key={r.id}
                          onViewInvoices={canAccess('invoiceLedgerView') ? () => setBusinessInvoiceSource({ sourceType: 'fee', sourceId: r.id, documentId: r.docId }) : undefined}
                          record={{ ...r, operatorName: feeRecordOperator(r, auditLogs, users) }}
                          onViewSource={r.sourceId && canViewInventory ? () => { setInventoryView('dispatch'); setInventorySourceId(r.sourceId); setActive('inventory'); } : undefined}
                          paid={paidFor(r)}
                          refunded={refundedFor(r)}
                          onViewReturn={canViewInventory ? (id) => { setInventoryView('customerReturns'); setInventorySourceId(id); setActive('inventory'); } : undefined}
                          formatMoney={money}
                          canEdit={canEditFee && !r.sourceId}
                          canAddPayment={canEditFeePayment}
                          canDelete={canDeleteFee && !r.sourceId}
                          onEdit={(record) => openRecord(record as RecordItem)}
                          onAddPayment={(record) => openPaymentModal(record.docId)}
                          onDelete={(record) => removeRecord(record.id)}
                          onNotify={notify}
                        />
                        </div>
                      ))}
                       {!filteredDetailFeeRecords.length && (
                         <div className="empty">
                           {feeRecordSearch.trim()
                             ? "没有匹配的费用明细"
                             : "暂无费用明细"}
                         </div>
                       )}
                    </ScrollableRecords>
                    {filteredDetailFeeRecords.length > 0 &&
                      <DashboardPagination
                        total={filteredDetailFeeRecords.length}
                        page={detailFeePage}
                        pageSize={detailFeePageSize}
                        pageCount={detailFeePageCount}
                        onPageChange={setDetailFeePage}
                        onPageSizeChange={setDetailFeePageSize}
                      />}
                  </>
                ) : visibleRecordTab === "payment" ? (
                  <PaymentRecordPanel
                    canViewCost={canViewCost}
                    canViewInfo={canViewInfo}
                    onTabChange={setRecordTab}
                    description="查看当前客户的回款单据与明细"
                    actions={(
                      <>
                        {paymentSaveUnconfirmed.current && (
                          <button className="primary-btn small" onClick={() => openPaymentModal()}>
                            处理未确认回款
                          </button>
                        )}
                        <button
                          className="primary-btn small"
                          onClick={() => openPaymentModal()}
                          disabled={
                            !canCreatePayment ||
                            !selectedRecords.some((r) => r.fee > paidFor(r))
                          }
                        >
                          <Plus size={16} />
                          添加回款
                        </button>
                      </>
                    )}
                  >
                    <section
                      className={
                        "arrears-section " +
                        (arrearsCollapsed ? "is-collapsed" : "")
                      }
                    >
                      <button
                        type="button"
                        className="arrears-section-head"
                        onClick={() =>
                          setArrearsCollapsed((current) => !current)
                        }
                        aria-expanded={!arrearsCollapsed}
                      >
                        <span>
                          <strong>欠款单据</strong>
                          <small>查看当前客户未结清的回款单据</small>
                        </span>
                        <ChevronDown size={17} />
                      </button>
                      {!arrearsCollapsed && (
                        <ScrollableRecords>
                          <div className="record-grid record-grid-head">
                            <span>欠款单据ID</span>
                            <span>费用类型</span>
                            <span>应收金额</span>
                            <span>已收金额</span>
                            <span>剩余欠款</span>
                            <span>预计支付时间</span>
                          </div>
                          {selectedRecords
                            .filter((r) => r.fee > paidFor(r))
                            .map((r) => (
                              <div className="record-grid" key={r.id}>
                                <strong>{r.docId}</strong>
                                <span>{r.feeType}</span>
                                <strong>{money(r.fee)}</strong>
                                <strong className="green">
                                  {money(paidFor(r))}
                                </strong>
                                <strong className="red">
                                  {money(r.fee - paidFor(r))}
                                </strong>
                                <span>{r.paymentDate || "待定"}</span>
                              </div>
                            ))}
                          {!selectedRecords.some((r) => r.fee > paidFor(r)) && (
                            <div className="empty">暂无欠款单据</div>
                          )}
                        </ScrollableRecords>
                      )}
                    </section>
                    <div className="record-head">
                      <div>
                        <h3>回款明细</h3>
                        <span>记录客户回款单据与明细</span>
                      </div>
                    </div>
                    <ScrollableRecords>
                      <div className="record-grid payment-detail-grid record-grid-head">
                        <span>单据ID</span>
                        <span>收款时间</span>
                        <span>收款方式</span>
                        <span>收款金额</span>
                        <span>备注信息</span>
                        <span>附件</span>
                        <span>操作员</span>
                        <span>操作</span>
                      </div>
                      {detailPaymentPageEntries.map((p) => (
                        <div key={p.id} className={fundsSourceFocus?.id === p.id ? 'funds-source-highlight' : undefined}>
                        <PaymentRecordRow
                          key={p.id}
                          record={p}
                          formatMoney={money}
                          canEdit={canEditPaymentRecord && !p.sourceId && p.receiptReview?.status !== 'verified'}
                          canDelete={canDeletePayment && !p.sourceId && !p.receiptReview}
                          onEdit={(record) => openPaymentEdit(record as PaymentItem)}
                          onDelete={(record) => removePayment(record.id)}
                          invoiceDetailsDisabled={(() => {
                            const sources = findPaymentInvoiceSources(records, p);
                            return !sources.some(source => source.inventoryInvoiceRequired ?? source.invoiceRequirement?.status === 'required');
                          })()}
                          onViewInvoices={canAccess('invoiceLedgerView') ? () => {
                            const sources = findPaymentInvoiceSources(records, p);
                            if (sources.length === 1) setBusinessInvoiceSource({ sourceType: 'fee', sourceId: sources[0].id, documentId: sources[0].docId });
                            else setPaymentInvoiceSources(sources);
                          } : undefined}
                        />
                        </div>
                      ))}
                      {!selectedPayments.length && (
                        <div className="empty">暂无回款明细</div>
                      )}
                    </ScrollableRecords>
                    {selectedPayments.length > 0 &&
                      <DashboardPagination
                        total={selectedPayments.length}
                        page={detailPaymentPage}
                        pageSize={detailPaymentPageSize}
                        pageCount={detailPaymentPageCount}
                        onPageChange={setDetailPaymentPage}
                        onPageSizeChange={setDetailPaymentPageSize}
                      />}
                  </PaymentRecordPanel>
                ) : visibleRecordTab === "cost" ? (
                  <RecordPanel
                    className="cost-page"
                    active="cost"
                    canViewCost={canViewCost}
                    canViewInfo={canViewInfo}
                    onTabChange={setRecordTab}
                    description="关联费用单据，记录成本并自动计算利润"
                    actions={(
                      <>
                        <button
                          className="secondary-btn small"
                          onClick={() => {
                            setEditingReimburser(null);
                            setReimburserName("");
                            setReimburserManagerScope("cost");
                            setReimburserManagerOpen(true);
                          }}
                          disabled={!canManageCostReimbursers}
                        >
                          <Settings size={15} />
                          报销人
                        </button>
                        <button
                          className="secondary-btn small"
                          onClick={() => {
                            setEditingSupplier(null);
                            setSupplierName("");
                            setSupplierModalOpen(true);
                          }}
                          disabled={!canManageCostSuppliers}
                        >
                          <Settings size={15} />
                          供应商管理
                        </button>
                        <button
                          className="secondary-btn small"
                          onClick={() => {
                            setEditingCostType(null);
                            setCostTypeName("");
                            setCostTypeModalOpen(true);
                          }}
                          disabled={!canManageCostTypes}
                        >
                          <Settings size={15} />
                          费用类型
                        </button>
                        <button
                          className="primary-btn small"
                          onClick={() =>
                            openCostModal("new", selectedCostRecords[0]?.docId)
                          }
                          disabled={
                            !canCreateCost || !selectedCostRecords.length
                          }
                        >
                          <Plus size={16} />
                          添加成本
                        </button>
                      </>
                    )}
                  >
                    <div className="cost-record-selector">
                      <div className="cost-record-selector-head">
                        <div>
                          <strong>关联费用</strong>
                          <span>
                            默认关联当前客户全部费用，可按单据筛选成本和利润
                          </span>
                        </div>
                        <select
                          className="cost-record-select"
                          value={costRecordSelection}
                          onChange={(event) => {
                            setCostRecordSelection(event.target.value);
                            setProfitDetailScope(scope => event.target.value && scope ? { ...scope, costId: undefined } : null);
                            setPendingCostId(null);
                          }}
                          disabled={!selectedRecords.length}
                        >
                          <option value="">全部费用</option>
                          {selectedRecords.map((record) => (
                            <option key={record.docId} value={record.docId}>
                              {record.docId} · {record.feeType || "费用明细"} ·{" "}
                              {money(record.fee)}
                            </option>
                          ))}
                        </select>
                        {detailDocId && <button type="button" className="text-btn profit-filter-reset" onClick={() => {
                          setProfitDetailScope(null);
                          setCostRecordSelection("");
                          setPendingCostId(null);
                          setPendingCostRecordSelection(null);
                          setDetailCostPage(1);
                        }}>清除筛选</button>}
                      </div>
                      {!selectedRecords.length && (
                        <div className="empty">暂无可关联费用单据</div>
                      )}
                    </div>
                    <div className="record-summary cost-payment-summary">
                      <div>
                        <span>关联费用</span>
                        <strong>
                          {money(
                            selectedCostRecords.reduce(
                              (sum, record) => sum + record.fee,
                              0,
                            ),
                          )}
                        </strong>
                      </div>
                      <div>
                        <span>总成本</span>
                        <strong className="red">
                          {money(
                            selectedCostItems.reduce(
                              (sum, cost) => sum + cost.amount,
                              0,
                            ),
                          )}
                        </strong>
                      </div>
                      <div>
                        <span>总利润</span>
                        <strong className="green">
                          {money(
                            calculateCostProfit(selectedCostRecords.reduce(
                              (sum, record) => sum + record.fee,
                              0,
                            ),
                              selectedCostItems.reduce(
                                (sum, cost) => sum + cost.amount,
                                0,
                              )),
                          )}
                        </strong>
                      </div>
                      <div>
                        <span>未付款</span>
                        <strong className="red">
                          {money(costPaymentSummary(selectedCostItems).unpaid)}
                        </strong>
                      </div>
                    </div>
                    <ScrollableRecords className="records-table cost-records-table">
                      <div className="record-grid cost-grid record-grid-head">
                        <span>费用单据ID</span>
                        <span>费用类型</span>
                        <span>报销人</span>
                        <span>关联费用</span>
                        <span>成本费用</span>
                        <span>累计利润</span>
                        <span>供应商发票要求</span>
                        <span>备注</span>
                        <span>附件</span>
                        <span>操作员</span>
                        <span>添加时间</span>
                        <span>操作</span>
                      </div>
                      {detailCostPageEntries}
                      {!selectedCostRecords.length && (
                        <div className="empty">请至少选择一张费用单据</div>
                      )}
                    </ScrollableRecords>
                    {selectedCostRows.length > 0 &&
                      <DashboardPagination
                        total={selectedCostRows.length}
                        page={detailCostPage}
                        pageSize={detailCostPageSize}
                        pageCount={detailCostPageCount}
                        onPageChange={setDetailCostPage}
                        onPageSizeChange={setDetailCostPageSize}
                      />}
                  </RecordPanel>
                ) : visibleRecordTab === "info" ? (
                  <RecordPanel
                    className="customer-info-page"
                    active="info"
                    canViewCost={canViewCost}
                    canViewInfo={canViewInfo}
                    onTabChange={setRecordTab}
                    description="记录当前客户的运维资料"
                    actions={(
                      <>
                        <button
                          className="primary-btn small"
                          onClick={openCustomerInfoModal}
                          disabled={!canCreateInfo}
                        >
                          <Plus size={16} />
                          添加运维资料
                        </button>
                      </>
                    )}
                  >
                    <ScrollableRecords className="customer-info-list">
                      <div className="customer-info-row customer-info-head">
                        <span>名称</span>
                        <span>备注</span>
                        <span>附件</span>
                        <span>操作员</span>
                        <span>操作</span>
                      </div>
                      {detailInfoPageEntries.map((info) => (
                        <CustomerInfoRow key={info.id} id={info.id} name={info.name} note={info.note} attachments={info.attachments} operatorId={info.operatorId} operatorName={customerInfoOperator(info, auditLogs, users)} canEdit={canEditInfoRecord} canDelete={canDeleteInfo} onEdit={() => openCustomerInfoEdit(info)} onDelete={() => removeCustomerInfo(info.id)} />
                      ))}
                      {!selectedCustomerInfos.length && (
                        <div className="empty">暂无运维资料</div>
                      )}
                    </ScrollableRecords>
                    {selectedCustomerInfos.length > 0 &&
                      <DashboardPagination
                        total={selectedCustomerInfos.length}
                        page={detailInfoPage}
                        pageSize={detailInfoPageSize}
                        pageCount={detailInfoPageCount}
                        onPageChange={setDetailInfoPage}
                        onPageSizeChange={setDetailInfoPageSize}
                      />}
                  </RecordPanel>
                ) : null}
              </FeeDetailPage>
            )}
            {regionManager && (
              <RegionManagerModal
                manager={regionManager}
                items={managedRegionItems}
                regionCatalog={regionCatalog}
                regionLevelLabels={regionLevelLabels}
                regionName={regionName}
                editingRegionName={editingRegionName}
                canManage={canManageRegionLevel(regionManager.level)}
                onClose={() => {
                  setRegionManager(null);
                  setRegionName("");
                  setEditingRegionName(null);
                }}
                onParentChange={updateRegionManagerParent}
                onNameChange={setRegionName}
                onEdit={(name) => {
                  setEditingRegionName(name);
                  setRegionName(name);
                }}
                onRemove={removeRegionCategory}
                onSave={saveRegionCategory}
              />
            )}
          </ClientManagementPage>
        )}
        {active === "users" && (
          <PermissionManagementPage
            className={
              "users-page panel " +
              (usersSectionCollapsed ? "is-collapsed" : "")
            }
          >
            <div className="panel-head">
              <button
                className="panel-collapse-head"
                onClick={() => setUsersSectionCollapsed((current) => !current)}
                aria-expanded={!usersSectionCollapsed}
              >
                <div>
                  <h3>团队成员</h3>
                  <span>管理登录权限与角色范围</span>
                </div>
                <ChevronDown size={17} />
              </button>
              <div className="toolbar-actions">
                <button
                  className="secondary-btn"
                  onClick={() => {
                    setEditingPermissionGroupId(null);
                    setPermissionGroupName("");
                    setPermissionGroupPermissions(
                      allPermissions.map((item) => item.key),
                    );
                    setPermissionGroupModal(true);
                  }}
                  disabled={session.role !== "管理员"}
                >
                  <Settings size={16} />
                  角色权限
                </button>
                <button
                  className="primary-btn"
                  onClick={() => {
                    setFormUser({
                      name: "",
                      username: "",
                      email: "",
                      phone: "",
                      password: "",
                      role: "财务",
                    });
                    setUserModal("new");
                  }}
                  disabled={session.role !== "管理员"}
                >
                  <Plus size={17} />
                  添加成员
                </button>
              </div>
            </div>
            <div className="permission-note">
              <ShieldCheck size={18} />
              <div>
                <strong>角色权限说明</strong>
                <span>
                  角色直接关联后台板块和客户详情标签权限。新成员首次登录需设置密码，管理员可重置其他成员密码。
                </span>
              </div>
            </div>
            <ScrollableRecords className="users-table">
              <div className="user-grid user-head user-grid-with-group">
                <span>姓名</span>
                <span>用户名</span>
                <span>邮箱</span>
                <span>手机号</span>
                <span>角色</span>
                <span>状态</span>
                <span>操作</span>
              </div>
              {sortedUsers.map((u) => (
                <div className="user-grid user-grid-with-group" key={u.id}>
                  <div className="user-cell">
                    <div className="client-avatar">{u.name.slice(0, 1)}</div>
                    <strong>{u.name}</strong>
                  </div>
                  <span>{u.username || "未设置"}</span>
                  <span>{u.email}</span>
                  <span>{u.phone || "未设置"}</span>
                  <span className="role-badge">{u.role}</span>
                  <span className="status-badge">{u.status}</span>
                  <div className="record-actions">
                    <button
                      className="icon-btn"
                      onClick={() => openUserEdit(u)}
                      disabled={session.role !== "管理员"}
                      aria-label={`编辑${u.name}`}
                      title="编辑成员"
                    >
                      <Edit3 size={15} />
                    </button>
                    <button
                      className="icon-btn"
                      onClick={() => resetUserPassword(u)}
                      disabled={
                        u.id === session.id || session.role !== "管理员"
                      }
                      aria-label={`重置${u.name}密码`}
                      title="重置密码"
                    >
                      <ShieldCheck size={15} />
                    </button>
                    <button
                      className="text-btn"
                      disabled={
                        u.id === session.id || session.role !== "管理员"
                      }
                      onClick={() => toggleUserStatus(u)}
                    >
                      {u.status === "正常" ? "停用" : "启用"}
                    </button>
                    <button
                      className="icon-btn danger"
                      disabled={
                        u.id === session.id || session.role !== "管理员"
                      }
                      onClick={() => removeUser(u)}
                      aria-label={`删除${u.name}`}
                      title="删除成员"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </ScrollableRecords>
          </PermissionManagementPage>
        )}
        {active === "users" && (
          <section
            className={
              "email-schedule panel " +
              (emailScheduleCollapsed ? "is-collapsed" : "")
            }
          >
            <div className="panel-head">
              <button
                className="panel-collapse-head"
                onClick={() => setEmailScheduleCollapsed((current) => !current)}
                aria-expanded={!emailScheduleCollapsed}
              >
                <div>
                  <h3>定时邮件发送</h3>
                  <span>将预计支付时间 10 天内或已逾期的待收款提醒发送到指定邮箱</span>
                </div>
                <ChevronDown size={17} />
              </button>
              <Mail size={18} />
            </div>
            <div className="email-schedule-form">
              <label className="password-change-option">
                <span>启用定时发送</span>
                <input
                  type="checkbox"
                  checked={emailSchedule.enabled}
                  onChange={(event) =>
                    setEmailSchedule((current) => ({
                      ...current,
                      enabled: event.target.checked,
                    }))
                  }
                  disabled={session.role !== "管理员"}
                />
                <i />
              </label>
              <label>
                发送频率
                <select
                  value={emailSchedule.frequency}
                  onChange={(event) =>
                    setEmailSchedule((current) => ({
                      ...current,
                      frequency: event.target.value as EmailFrequency,
                    }))
                  }
                  disabled={session.role !== "管理员"}
                >
                  <option value="daily">每天</option>
                  <option value="weekly">每周</option>
                  <option value="monthly">每月</option>
                </select>
              </label>
              {emailSchedule.frequency === "weekly" && (
                <label>
                  每周发送日
                  <select
                    value={emailSchedule.weekDay ?? 1}
                    onChange={(event) =>
                      setEmailSchedule((current) => ({
                        ...current,
                        weekDay: Number(event.target.value),
                      }))
                    }
                    disabled={session.role !== "管理员"}
                  >
                    {weekDayOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {emailSchedule.frequency === "monthly" && (
                <label>
                  每月发送日
                  <select
                    value={emailSchedule.monthDay ?? 1}
                    onChange={(event) =>
                      setEmailSchedule((current) => ({
                        ...current,
                        monthDay: Number(event.target.value),
                      }))
                    }
                    disabled={session.role !== "管理员"}
                  >
                    {monthDayOptions.map((day) => (
                      <option key={day} value={day}>
                        {day}号
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                发送时间
                <input
                  type="time"
                  value={emailSchedule.sendTime}
                  onChange={(event) =>
                    setEmailSchedule((current) => ({
                      ...current,
                      sendTime: event.target.value,
                    }))
                  }
                  disabled={session.role !== "管理员"}
                />
              </label>
              <label className="full">
                收件邮箱
                <input
                  value={emailRecipientsInput}
                  onChange={(event) =>
                    setEmailRecipientsInput(event.target.value)
                  }
                  disabled={session.role !== "管理员"}
                  placeholder="多个邮箱用逗号、分号或空格分隔"
                />
              </label>
            </div>
            <div className="email-schedule-actions">
              <button
                className="secondary-btn"
                onClick={saveEmailSchedule}
                disabled={session.role !== "管理员"}
              >
                <Check size={15} />
                保存设置
              </button>
              <button
                className="primary-btn"
                onClick={openReminderDraft}
                disabled={session.role !== "管理员"}
              >
                <Mail size={15} />
                测试发送
              </button>
            </div>
            <div className="permission-note">
              <Mail size={18} />
              <div>
                <strong>
                  {emailSchedule.enabled ? "定时发送已启用" : "定时发送未启用"}
                </strong>
                <span>
                  {emailServiceStatus.configured
                    ? `服务器SMTP已配置${emailServiceStatus.from ? `（发件人：${emailServiceStatus.from}）` : ""}。测试邮件立即发送，定时任务由后台服务执行，网页关闭后仍然有效。`
                    : "服务器SMTP尚未配置。请在正式服务器环境变量中补充企业邮箱SMTP信息后，再使用测试发送和定时发送。"}
                </span>
              </div>
            </div>
          </section>
        )}
        {active === "users" && (
          <section
            className={
              "audit-log panel " + (auditLogCollapsed ? "is-collapsed" : "")
            }
          >
            <div className="panel-head">
              <button
                className="panel-collapse-head"
                onClick={() => setAuditLogCollapsed((current) => !current)}
                aria-expanded={!auditLogCollapsed}
              >
                <div>
                  <h3>系统操作日志</h3>
                  <span>记录用户新增、修改、删除及安全操作</span>
                </div>
                <ChevronDown size={17} />
              </button>
              <div className="toolbar-actions">
                <div className="audit-search-field">
                  <Search size={18} />
                  <input
                    value={auditSearch}
                    onChange={(event) => {
                      setAuditSearch(event.target.value);
                      setAuditPage(1);
                    }}
                    placeholder="输入时间、操作人、动作或类型关键字"
                    aria-label="搜索系统操作日志"
                  />
                  {auditSearch && (
                    <button
                      type="button"
                      className="audit-search-clear"
                      onClick={() => {
                        setAuditSearch("");
                        setAuditPage(1);
                      }}
                      aria-label="清除日志搜索"
                      title="清除日志搜索"
                    >
                      ×
                    </button>
                  )}
                </div>
                <ShieldCheck size={18} />
              </div>
            </div>
            <ScrollableRecords className="audit-table">
              <div className="audit-grid audit-head">
                <span>时间</span>
                <span>操作人</span>
                <span>动作</span>
                <span>数据类型</span>
                <span>详细说明</span>
              </div>
              {auditPageEntries.map((log) => (
                <div className="audit-grid" key={log.id}>
                  <time dateTime={log.createdAt}>
                    {new Date(log.createdAt).toLocaleString("zh-CN", {
                      hour12: false,
                    })}
                  </time>
                  <span>{log.username}</span>
                  <span className={`audit-action audit-${log.action}`}>
                    {
                      (
                        {
                          create: "新增",
                          update: "修改",
                          delete: "删除",
                          security: "安全操作",
                          send: "发送",
                        } as Record<AuditAction, string>
                      )[log.action]
                    }
                  </span>
                  <span>{log.entity}</span>
                  <span className="audit-summary">{log.summary}</span>
                </div>
              ))}
              {!auditSearchEntries.length && (
                <div className="empty">
                  {auditSearch.trim() ? "未找到匹配的系统操作日志" : "暂无系统操作日志"}
                </div>
              )}
            </ScrollableRecords>
            {auditSearchEntries.length > 0 && auditPagination}
          </section>
        )}
      </main>
      {toast && (
        <div className="toast">
          <Check size={16} />
          {toast}
        </div>
      )}
      {clientModal && (
        <Modal
          title={clientModal === "new" ? "添加客户" : "编辑客户"}
          onClose={() => { setClientModal(null); inventoryClientClosed.current?.(); inventoryClientClosed.current = null; inventoryClientCreated.current = null; }}
        >
          <div className="form-grid">
            <label>
              公司名称
              <input
                value={formClient.company}
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  setFormClient((current) => ({ ...current, company: value }));
                }}
                placeholder="请输入公司名称"
              />
            </label>
            <label>
              客户姓名
              <input
                value={formClient.name}
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  setFormClient((current) => ({ ...current, name: value }));
                }}
                placeholder="例如：张伟"
              />
            </label>
            <label>
              联系电话
              <input
                value={formClient.phone}
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  setFormClient((current) => ({ ...current, phone: value }));
                }}
              />
            </label>
            <label>
              微信号码
              <input
                type="text"
                value={formClient.email}
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  setFormClient((current) => ({ ...current, email: value }));
                }}
              />
            </label>
            <label>
              省份/直辖市
              <select
                value={formClient.province}
                onChange={(e) => {
                  const province = e.currentTarget.value;
                  const city =
                    Object.keys(regionCatalog[province] || {})[0] || "";
                  const district =
                    (regionCatalog[province]?.[city] || [])[0] || "";
                  setFormClient((current) => ({
                    ...current,
                    province,
                    city,
                    district,
                  }));
                }}
              >
                <option value="">请选择省份/直辖市</option>
                {[
                  ...new Set([
                    ...Object.keys(regionCatalog),
                    ...(clients
                      .map((client) => client.province)
                      .filter(Boolean) as string[]),
                  ]),
                ].map((province) => (
                  <option key={province} value={province}>
                    {province}
                  </option>
                ))}
              </select>
            </label>
            <label>
              地市
              <select
                value={formClient.city}
                onChange={(e) => {
                  const city = e.currentTarget.value;
                  const district =
                    (regionCatalog[formClient.province]?.[city] ||
                      (clients
                        .filter(
                          (client) =>
                            client.province === formClient.province &&
                            client.city === city,
                        )
                        .map((client) => client.district)
                        .filter(Boolean) as string[]))[0] || "";
                  setFormClient((current) => ({ ...current, city, district }));
                }}
              >
                <option value="">请选择地市</option>
                {[
                  ...new Set([
                    ...Object.keys(regionCatalog[formClient.province] || {}),
                    ...(clients
                      .filter(
                        (client) => client.province === formClient.province,
                      )
                      .map((client) => client.city)
                      .filter(Boolean) as string[]),
                  ]),
                ].map((city) => (
                  <option key={city} value={city}>
                    {city}
                  </option>
                ))}
              </select>
            </label>
            <label>
              区/县
              <select
                value={formClient.district}
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  setFormClient((current) => ({ ...current, district: value }));
                }}
              >
                <option value="">请选择区/县</option>
                {[
                  ...new Set([
                    ...(regionCatalog[formClient.province]?.[formClient.city] ||
                      []),
                    ...(clients
                      .filter(
                        (client) =>
                          client.province === formClient.province &&
                          client.city === formClient.city,
                      )
                      .map((client) => client.district)
                      .filter(Boolean) as string[]),
                  ]),
                ].map((district) => (
                  <option key={district} value={district}>
                    {district}
                  </option>
                ))}
              </select>
            </label>
            <label>
              客户类型
              <select
                value={formClient.customerTypeId}
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  setFormClient((current) => ({
                    ...current,
                    customerTypeId: value,
                    groupId: value,
                  }));
                }}
              >
                <option value="">请选择客户类型</option>
                {clientGroups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="modal-actions">
            <button
              className="secondary-btn"
              onClick={() => { setClientModal(null); inventoryClientClosed.current?.(); inventoryClientClosed.current = null; inventoryClientCreated.current = null; }}
            >
              取消
            </button>
            <button className="primary-btn" onClick={saveClient}>
              <Check size={16} />
              保存客户
            </button>
          </div>
        </Modal>
      )}
      {groupModalOpen && (
        <Modal
          title="客户类型管理"
          className="client-type-manager-modal"
          onClose={() => {
            setGroupModalOpen(false);
            setEditingGroupId(null);
            setGroupName("");
          }}
        >
          <div className="group-manager">
            <span className="group-list-label">客户类型</span>
            {[...clientGroups].sort((a, b) => compareTextLength(a.name, b.name)).map((group) => (
              <div className="group-row" key={group.id}>
                <strong>{group.name}</strong>
                <div className="group-row-actions">
                  <button
                    className="icon-btn"
                    onClick={() => {
                      setEditingGroupId(group.id);
                      setGroupName(group.name);
                    }}
                    disabled={!canManageClientGroups}
                    aria-label={`编辑${group.name}`}
                    title="编辑客户类型"
                  >
                    <Edit3 size={15} />
                  </button>
                  <button
                    className="icon-btn danger"
                    onClick={() => removeGroup(group.id)}
                    disabled={!canManageClientGroups}
                    aria-label={`删除${group.name}`}
                    title="删除客户类型"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="group-add-form">
            <input
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              disabled={!canManageClientGroups}
              placeholder={
                editingGroupId ? "修改客户类型名称" : "新增客户类型名称"
              }
            />
            <button
              className="secondary-btn"
              onClick={editingGroupId ? saveGroupEdit : addGroup}
              disabled={!canManageClientGroups}
            >
              {editingGroupId ? <Check size={15} /> : <Plus size={15} />}
              {editingGroupId ? "保存修改" : "添加类型"}
            </button>
          </div>
          <div className="modal-actions">
            <button
              className="primary-btn"
              onClick={() => {
                setGroupModalOpen(false);
                setEditingGroupId(null);
                setGroupName("");
                notify("客户类型已保存");
              }}
            >
              <Check size={16} />
              完成
            </button>
          </div>
        </Modal>
      )}
      {feeTypeModalOpen && (
        <Modal title="费用类型管理" onClose={() => setFeeTypeModalOpen(false)}>
          <div className="group-manager compact-item-manager">
            <span className="group-list-label">费用类型（按字符长度自动排序）</span>
            {feeTypes.map((type) => (
              <div className="group-row compact-item-card" key={type}>
                <strong title={type}>{type}</strong>
                <div className="group-row-actions">
                  <button
                    className="icon-btn"
                    onClick={() => {
                      setEditingFeeType(type);
                      setFeeTypeName(type);
                    }}
                    disabled={!canManageFeeTypes}
                    aria-label={`编辑${type}`}
                    title="编辑费用类型"
                  >
                    <Edit3 size={15} />
                  </button>
                  <button
                    className="icon-btn danger"
                    onClick={() => removeFeeType(type)}
                    disabled={!canManageFeeTypes}
                    aria-label={`删除${type}`}
                    title="删除费用类型"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="group-add-form">
            <input
              value={feeTypeName}
              onChange={(e) => setFeeTypeName(e.target.value)}
              disabled={!canManageFeeTypes}
              placeholder={editingFeeType ? "修改费用类型" : "新增费用类型"}
            />
            <button
              className="secondary-btn"
              onClick={editingFeeType ? saveFeeTypeEdit : addFeeType}
              disabled={!canManageFeeTypes}
            >
              {editingFeeType ? <Check size={15} /> : <Plus size={15} />}
              {editingFeeType ? "保存修改" : "添加类型"}
            </button>
          </div>
          <div className="modal-actions">
            <button
              className="primary-btn"
              onClick={() => {
                setFeeTypeModalOpen(false);
                setEditingFeeType(null);
                setFeeTypeName("");
              }}
            >
              <Check size={16} />
              完成
            </button>
          </div>
        </Modal>
      )}
      {employeeModalOpen && (
        <Modal title="业务经理管理" onClose={() => setEmployeeModalOpen(false)}>
          <div className="group-manager employee-manager">
            <span className="group-list-label">业务经理（按姓名长度排序）</span>
            {sortTextValues(employees).map((employee) => (
              <div className="group-row employee-manager-row" key={employee}>
                <strong title={employee}>{employee}</strong>
                <div className="group-row-actions">
                  <button
                    className="icon-btn"
                    onClick={() => {
                      setEditingEmployee(employee);
                      setEmployeeName(employee);
                    }}
                    disabled={!canManageEmployees}
                    aria-label={`编辑${employee}`}
                    title="编辑业务经理"
                  >
                    <Edit3 size={15} />
                  </button>
                  <button
                    className="icon-btn danger"
                    onClick={() => removeEmployee(employee)}
                    disabled={!canManageEmployees}
                    aria-label={`删除${employee}`}
                    title="删除业务经理"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="group-add-form">
            <input
              value={employeeName}
              onChange={(e) => setEmployeeName(e.target.value)}
              disabled={!canManageEmployees}
              placeholder={
                editingEmployee ? "修改业务经理姓名" : "新增业务经理姓名"
              }
            />
            <button
              className="secondary-btn"
              onClick={editingEmployee ? saveEmployeeEdit : addEmployee}
              disabled={!canManageEmployees}
            >
              {editingEmployee ? <Check size={15} /> : <Plus size={15} />}
              {editingEmployee ? "保存修改" : "添加业务经理"}
            </button>
          </div>
          <div className="modal-actions">
            <button
              className="primary-btn"
              onClick={() => {
                setEmployeeModalOpen(false);
                setEditingEmployee(null);
                setEmployeeName("");
              }}
            >
              <Check size={16} />
              完成
            </button>
          </div>
        </Modal>
      )}
      {supplierModalOpen && (
        <Modal
          title="供应商管理"
          onClose={() => {
            setSupplierModalOpen(false);
            setEditingSupplier(null);
            setSupplierName("");
            setSupplierContact("");
            setSupplierPhone("");
          }}
          className="supplier-manager-modal"
        >
          <label className="supplier-manager-search">
            搜索供应商
            <input type="search" placeholder="供应商名称 / 联系人 / 电话" value={supplierManagerSearch} onChange={event => { setSupplierManagerSearch(event.target.value); setSupplierManagerPage(1); }} />
          </label>
          <div className="supplier-manager-list">
            <div className="supplier-manager-head">
              <span>供应商（按名称长度排序）</span>
              <span>联系人</span>
              <span>联系电话</span>
              <span>操作</span>
            </div>
            {supplierManagerEntries.map((supplier) => {
              const details = supplierDetails[supplier] || {
                contact: "",
                phone: "",
              };
              return (
                <div className="supplier-manager-row" key={supplier}>
                  <strong title={supplier}>{supplier}</strong>
                  <span>{details.contact || "未设置"}</span>
                  <span>{details.phone || "未设置"}</span>
                  <div className="group-row-actions">
                    <button
                      className="icon-btn"
                      onClick={() => {
                        setEditingSupplier(supplier);
                        setSupplierName(supplier);
                      }}
                      disabled={!canManageCostSuppliers}
                      aria-label={`编辑${supplier}`}
                      title="编辑供应商"
                    >
                      <Edit3 size={15} />
                    </button>
                    <button
                      className="icon-btn danger"
                      onClick={() => removeSupplier(supplier)}
                      disabled={!canManageCostSuppliers}
                      aria-label={`删除${supplier}`}
                      title="删除供应商"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          {supplierManagerMatches.length === 0 && <p className="empty-state">{suppliers.length === 0 ? '暂无供应商' : '没有匹配的供应商'}</p>}
          <DashboardPagination total={supplierManagerMatches.length} page={supplierManagerCurrentPage} pageSize={supplierManagerPageSize} pageCount={supplierManagerPageCount} onPageChange={setSupplierManagerPage} onPageSizeChange={setSupplierManagerPageSize} />
          <div className="supplier-add-form">
            <label>
              供应商名称
              <input
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                disabled={!canManageCostSuppliers}
                placeholder={
                  editingSupplier ? "修改供应商名称" : "新增供应商名称"
                }
              />
            </label>
            <label>
              联系人
              <input
                value={supplierContact}
                onChange={(e) => setSupplierContact(e.target.value)}
                disabled={!canManageCostSuppliers}
                placeholder="请输入联系人"
              />
            </label>
            <label>
              联系电话
              <input
                value={supplierPhone}
                onChange={(e) => setSupplierPhone(e.target.value)}
                disabled={!canManageCostSuppliers}
                placeholder="请输入联系电话"
              />
            </label>
            <button
              className="secondary-btn"
              onClick={editingSupplier ? saveSupplierEdit : addSupplier}
              disabled={!canManageCostSuppliers}
            >
              {editingSupplier ? <Check size={15} /> : <Plus size={15} />}
              {editingSupplier ? "保存修改" : "添加供应商"}
            </button>
          </div>
          <div className="modal-actions">
            <button
              className="primary-btn"
              onClick={() => {
                setSupplierModalOpen(false);
                setEditingSupplier(null);
                setSupplierName("");
                setSupplierContact("");
                setSupplierPhone("");
              }}
            >
              <Check size={16} />
              完成
            </button>
          </div>
        </Modal>
      )}
      {costTypeModalOpen && (
        <Modal
          title="成本明细费用类型管理"
          onClose={() => setCostTypeModalOpen(false)}
        >
          <div className="group-manager compact-item-manager">
            <span className="group-list-label">成本类型</span>
            {costTypes.map((type) => (
              <div className="group-row compact-item-card" key={type}>
                <strong title={type}>{type}</strong>
                <div className="group-row-actions">
                  <button
                    className="icon-btn"
                    onClick={() => {
                      setEditingCostType(type);
                      setCostTypeName(type);
                    }}
                    disabled={!canManageCostTypes}
                    aria-label={`编辑${type}`}
                    title="编辑成本类型"
                  >
                    <Edit3 size={15} />
                  </button>
                  <button
                    className="icon-btn danger"
                    onClick={() => removeCostType(type)}
                    disabled={!canManageCostTypes}
                    aria-label={`删除${type}`}
                    title="删除成本类型"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="group-add-form">
            <input
              value={costTypeName}
              onChange={(e) => setCostTypeName(e.target.value)}
              disabled={!canManageCostTypes}
              placeholder={editingCostType ? "修改成本类型" : "新增成本类型"}
            />
            <button
              className="secondary-btn"
              onClick={editingCostType ? saveCostTypeEdit : addCostType}
              disabled={!canManageCostTypes}
            >
              {editingCostType ? <Check size={15} /> : <Plus size={15} />}
              {editingCostType ? "保存修改" : "添加类型"}
            </button>
          </div>
          <div className="modal-actions">
            <button
              className="primary-btn"
              onClick={() => {
                setCostTypeModalOpen(false);
                setEditingCostType(null);
                setCostTypeName("");
              }}
            >
              <Check size={16} />
              完成
            </button>
          </div>
        </Modal>
      )}
      {recordModal && (
        <Modal
          title={
            recordModal === "new"
              ? `添加费用明细 · ${selected?.company ?? ""}`
              : `编辑费用明细 · ${selected?.company ?? ""}`
          }
          onClose={closeRecordModal}
          className="record-modal"
        >
          <div className="form-grid record-form-grid">
            {recordModal !== "new" && (
              <label>
                单据ID
                <input value={recordModal.docId} readOnly />
              </label>
            )}
            {recordModal === "new" && (
              <label>
                单据ID
                <input
                  value={makeDocId(formRecord.recordDate, records)}
                  readOnly
                />
              </label>
            )}
            <label>
              费用类型
              <select
                required
                value={formRecord.feeType}
                onChange={(e) =>
                  setFormRecord({ ...formRecord, feeType: e.target.value })
                }
              >
                <option value="" disabled>
                  请选择费用类型
                </option>
                {feeTypes.map((type) => (
                  <option key={type}>{type}</option>
                ))}
              </select>
            </label>
            <label>
              开始时间
              <input
                ref={recordDateInput}
                type="date"
                value={formRecord.recordDate}
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  setFormRecord((current) => ({
                    ...current,
                    recordDate: value,
                  }));
                }}
                onInput={(e) => {
                  const value = e.currentTarget.value;
                  setFormRecord((current) => ({
                    ...current,
                    recordDate: value,
                  }));
                }}
              />
            </label>
            <label>
              结束时间
              <input
                type="date"
                min={formRecord.recordDate || undefined}
                value={formRecord.end}
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  setFormRecord((current) => ({ ...current, end: value }));
                }}
              />
            </label>
            <label>
              业务经理
              <select
                required
                value={formRecord.employee}
                onChange={(e) =>
                  setFormRecord({ ...formRecord, employee: e.target.value })
                }
              >
                <option value="" disabled>
                  请选择业务经理
                </option>
                {employees.map((employee) => (
                  <option key={employee} value={employee}>
                    {employee}
                  </option>
                ))}
              </select>
            </label>
            <label>
              费用金额（元）
              <input
                type="number"
                min="0"
                value={formRecord.fee}
                onChange={(e) =>
                  setFormRecord({ ...formRecord, fee: e.target.value })
                }
              />
            </label>
            <label>
              预计支付时间
              <input
                ref={recordPaymentDateInput}
                type="date"
                value={formRecord.paymentDate}
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  setFormRecord((current) => ({
                    ...current,
                    paymentDate: value,
                  }));
                }}
                onInput={(e) => {
                  const value = e.currentTarget.value;
                  setFormRecord((current) => ({
                    ...current,
                    paymentDate: value,
                  }));
                }}
              />
            </label>
            <label>
              项目名称
              <input
                value={formRecord.projectName}
                onChange={(e) =>
                  setFormRecord({ ...formRecord, projectName: e.target.value })
                }
                placeholder="可选填写项目名称"
              />
            </label>
            <label>
              客户发票要求
              <select
                value={formRecord.invoiceStatus}
                onChange={(event) => setFormRecord({ ...formRecord, invoiceStatus: event.target.value })}
                disabled={!!(recordModal && recordModal !== "new" && recordModal.sourceId)}
              >
                {formRecord.invoiceStatus === 'unknown' && <option value="unknown" disabled>请选择</option>}
                {formRecord.invoiceStatus === 'required' && <option value="required" disabled>需要发票（请选择票种）</option>}
                {Object.entries(invoiceTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                <option value="notRequired">不需要发票</option>
              </select>
            </label>
            <label className="full">
              备注
              <textarea
                rows={3}
                value={formRecord.note}
                onChange={(e) =>
                  setFormRecord({ ...formRecord, note: e.target.value })
                }
                placeholder="填写服务内容或收款备注"
              />
            </label>
            <AttachmentPanel
              note="选中后立即上传"
              inputRef={recordAttachmentInput}
              savedAttachments={savedAttachments}
              pendingAttachments={pendingAttachments}
              onChange={handleRecordAttachments}
              onRemoveSaved={removeSavedAttachment}
              onRemovePending={removePendingAttachment}
            />
          </div>
          <div className="calc-box">
            <strong>
              未支付{" "}
              {money(
                Math.max(
                  0,
                  Number(formRecord.fee || 0) - Number(formRecord.paid || 0),
                ),
              )}
            </strong>
          </div>
          <div className="modal-actions">
            <button
              className="secondary-btn"
              onClick={closeRecordModal}
              disabled={recordSaving}
            >
              取消
            </button>
            <button
              className="primary-btn"
              onClick={saveRecord}
              disabled={
                recordSaving ||
                pendingAttachments.length > 0 ||
                (recordModal === "new" ? !canCreateFee : !canEditFee)
              }
            >
              <Check size={16} />
              {recordSaving ? "正在保存" : "保存费用明细"}
            </button>
          </div>
        </Modal>
      )}
      {dailyExpenseTypeManagerOpen && (
        <Modal
          title="费用类型管理"
          onClose={closeDailyExpenseTypeManager}
          className="daily-expense-manager-modal"
        >
          <div className="group-manager">
            {sortTextValues(dailyExpenseTypes).map((item) => (
              <div className="group-row" key={item}>
                <strong>{item}</strong>
                <div className="group-row-actions">
                  <button
                    className="icon-btn"
                    onClick={() => {
                      setEditingDailyExpenseType(item);
                      setDailyExpenseTypeName(item);
                    }}
                    aria-label={`编辑${item}`}
                    title="编辑费用类型"
                  >
                    <Edit3 size={15} />
                  </button>
                  <button
                    className="icon-btn danger"
                    onClick={() => removeDailyExpenseListValue("type", item)}
                    aria-label={`删除${item}`}
                    title="删除费用类型"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="group-add-form">
            <input
              value={dailyExpenseTypeName}
              onChange={(event) => setDailyExpenseTypeName(event.target.value)}
              placeholder={
                editingDailyExpenseType ? "修改费用类型" : "新增费用类型"
              }
            />
            <button
              className="secondary-btn"
              onClick={() => saveDailyExpenseListValue("type")}
            >
              {editingDailyExpenseType ? (
                <Check size={15} />
              ) : (
                <Plus size={15} />
              )}
              {editingDailyExpenseType ? "保存修改" : "添加类型"}
            </button>
          </div>
          <div className="modal-actions">
            <button
              className="primary-btn"
              onClick={closeDailyExpenseTypeManager}
            >
              <Check size={16} />
              完成
            </button>
          </div>
        </Modal>
      )}
      {reimburserManagerOpen && (
        <Modal
          title="报销人管理"
          onClose={closeReimburserManager}
          className="daily-expense-manager-modal"
        >
          <div className="group-manager">
            {sortTextValues(reimbursers).map((item) => (
              <div className="group-row" key={item}>
                <strong>{item}</strong>
                <div className="group-row-actions">
                  <button
                    className="icon-btn"
                    onClick={() => {
                      setEditingReimburser(item);
                      setReimburserName(item);
                    }}
                    disabled={!canManageActiveReimbursers}
                    aria-label={`编辑${item}`}
                    title="编辑报销人"
                  >
                    <Edit3 size={15} />
                  </button>
                  <button
                    className="icon-btn danger"
                    onClick={() =>
                      removeDailyExpenseListValue("reimburser", item)
                    }
                    disabled={!canManageActiveReimbursers}
                    aria-label={`删除${item}`}
                    title="删除报销人"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="group-add-form">
            <input
              value={reimburserName}
              onChange={(event) => setReimburserName(event.target.value)}
              disabled={!canManageActiveReimbursers}
              placeholder={editingReimburser ? "修改报销人" : "新增报销人"}
            />
            <button
              className="secondary-btn"
              onClick={() => saveDailyExpenseListValue("reimburser")}
              disabled={!canManageActiveReimbursers}
            >
              {editingReimburser ? <Check size={15} /> : <Plus size={15} />}
              {editingReimburser ? "保存修改" : "添加报销人"}
            </button>
          </div>
          <div className="modal-actions">
            <button className="primary-btn" onClick={closeReimburserManager}>
              <Check size={16} />
              完成
            </button>
          </div>
        </Modal>
      )}
      {dailyExpenseModal && (
        <Modal
          title={dailyExpenseModal === "new" ? "添加日常费用" : "编辑日常费用"}
          onClose={closeDailyExpenseModal}
        >
          {dailyExpenseModal !== 'new' && dailyExpenseModal.paymentRecords?.[0]?.status === 'rejected' && <p className="funds-rejected-status">驳回原因：{dailyExpenseModal.paymentRecords[0].rejectionReason}</p>}
          <div className="form-grid daily-expense-form">
            <label>
              费用单据ID
              <input
                value={
                  dailyExpenseModal === "new"
                    ? formDailyExpense.docId
                    : dailyExpenseModal.docId
                }
                readOnly
              />
            </label>
            <label>
              时间选择
              <input
                type="date"
                value={formDailyExpense.recordDate}
                onChange={(event) =>
                  setFormDailyExpense((current) => ({
                    ...current,
                    recordDate: event.target.value,
                  }))
                }
              />
            </label>
            <label>
              费用类型
              <select
                required
                value={formDailyExpense.expenseType}
                onChange={(event) =>
                  setFormDailyExpense((current) => ({
                    ...current,
                    expenseType: event.target.value,
                  }))
                }
              >
                <option value="">请选择费用类型</option>
                {dailyExpenseTypes.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
            <label>
              报销人
              <select
                required
                value={formDailyExpense.reimburser}
                onChange={(event) =>
                  setFormDailyExpense((current) => ({
                    ...current,
                    reimburser: event.target.value,
                  }))
                }
              >
                <option value="">请选择报销人</option>
                {reimbursers.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
            <label>
              成本费用（元）
              <input
                type="number"
                min="0"
                value={formDailyExpense.amount}
                onChange={(event) =>
                  setFormDailyExpense((current) => ({
                    ...current,
                    amount: event.target.value,
                  }))
                }
              />
            </label>
            <label>付款账户
              <PaymentAccountSelect label="日常费用付款账户" accountId={formDailyExpense.accountId} value={formDailyExpense.method} onChange={(method, accountId) => setFormDailyExpense(current => ({ ...current, method, accountId }))} />
            </label>
            <label className="full">
              备注
              <textarea
                rows={3}
                value={formDailyExpense.note}
                onChange={(event) =>
                  setFormDailyExpense((current) => ({
                    ...current,
                    note: event.target.value,
                  }))
                }
                placeholder="填写报销事由或费用说明"
              />
            </label>
            <AttachmentPanel
              note="费用凭证必填，选中后立即上传"
              inputRef={dailyExpenseAttachmentInput}
              savedAttachments={savedDailyExpenseAttachments}
              pendingAttachments={pendingDailyExpenseAttachments}
              onChange={handleDailyExpenseAttachments}
              onRemoveSaved={removeSavedDailyExpenseAttachment}
              onRemovePending={removePendingDailyExpenseAttachment}
            />
          </div>
          <div className="modal-actions">
            <button
              className="secondary-btn"
              onClick={closeDailyExpenseModal}
              disabled={dailyExpenseSaving}
            >
              取消
            </button>
            <button
              className="primary-btn"
              onClick={saveDailyExpense}
              disabled={
                dailyExpenseSaving || pendingDailyExpenseAttachments.length > 0
              }
            >
              <Check size={16} />
              {dailyExpenseSaving ? "正在保存" : "保存日常费用"}
            </button>
          </div>
        </Modal>
      )}
      {paymentModal && (
        <Modal
          title={`${paymentSaveUnconfirmed.current ? "处理未确认回款" : editingPaymentId ? "修改回款" : "添加回款"} · ${selected?.company ?? ""}`}
          onClose={closePaymentModal}
          className="payment-editor"
        >
          {paymentError && <p role="alert" className="form-error">{paymentError}</p>}
          {legacyPaymentPending.current && paymentError && (
            <div className="form-actions">
              <button type="button" className="button secondary" disabled={paymentSaving} onClick={() => void useSavedPayment()}>
                使用已入账数据
              </button>
            </div>
          )}
          <fieldset className="form-grid payment-editor-fields" disabled={paymentSaving || receiptRecoveryPending}>
            <label className="full">
              欠款单据ID
              <select
                value={formPayment.docId}
                onChange={(e) =>
                  setFormPayment({ ...formPayment, docId: e.target.value })
                }
              >
                {selectedRecords
                  .filter(
                    (r) => r.fee > paidFor(r) || r.docId === formPayment.docId,
                  )
                  .map((r) => (
                    <option key={r.docId} value={r.docId}>
                      {r.docId} · {r.feeType || "未设置费用类型"} · 应收{" "}
                      {money(r.fee)} · 欠款{" "}
                      {money(
                        Math.max(
                          0,
                          r.fee -
                            paidFor(r) +
                            (editingPaymentId && r.docId === payments.find((p) => p.id === editingPaymentId)?.docId
                              ? (payments.find((p) => p.id === editingPaymentId)
                                  ?.amount ?? 0)
                              : 0) -
                            (r.docId === formPayment.docId && Number.isFinite(Number(formPayment.amount))
                              ? Math.max(0, Number(formPayment.amount))
                              : 0),
                        ),
                      )}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              收款时间
              <input
                type="date"
                value={formPayment.paymentDate}
                onChange={(e) =>
                  setFormPayment({
                    ...formPayment,
                    paymentDate: e.target.value,
                  })
                }
              />
            </label>
            <label>
              收款方式
              {legacyPaymentPending.current ? <>
                <PaymentAccountSelect preserveSavedMethod={!!editingPaymentId && formPayment.method !== "来往顶账"} label="收款方式" accounts={receiptAccounts} value={formPayment.method} disabled={!!legacyPaymentPending.current} onChange={method => setFormPayment({ ...formPayment, method })} />
              </> : <select
                required
                value={formPayment.method === '来往顶账' ? '来往顶账' : receiptSplits[0]?.accountId || ''}
                onChange={(e) => {
                  const account = receiptAccounts?.accounts.find(item => item.id === e.target.value);
                  setReceiptSplits([{ accountId: account?.id || '', amount: '' }]);
                  setFormPayment({ ...formPayment, method: account ? ({ bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' }[account.kind]) : e.target.value === '来往顶账' ? '来往顶账' : '' });
                }}
              >
                <option value="">请选择账户</option>
                {<>
                    {receiptAccounts?.accounts.filter(account => account.enabled && account.effectiveRights?.includes('post')).map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
                    {(!editingPaymentId || payments.find(payment => payment.id === editingPaymentId)?.method === '来往顶账') && <option value="来往顶账">来往顶账</option>}
                  </>}
              </select>}
              {!editingPaymentId && receiptAccountError && <span role="alert">{receiptAccountError}</span>}
            </label>
            <label>
              收款金额（元）
              <input
                type="number"
                min="0"
                value={formPayment.amount}
                onChange={(e) =>
                  setFormPayment({ ...formPayment, amount: e.target.value })
                }
              />
            </label>
            <label>
              剩余尾款支付时间
              <input
                type="date"
                value={formPayment.expectedPaymentDate}
                onChange={(e) =>
                  setFormPayment((current) => ({
                    ...current,
                    expectedPaymentDate: e.target.value,
                  }))
                }
              />
            </label>
            <label className="full">
              备注信息
              <textarea
                rows={3}
                value={formPayment.note}
                onChange={(e) =>
                  setFormPayment({ ...formPayment, note: e.target.value })
                }
                placeholder="填写本次收款备注"
              />
            </label>
            <AttachmentPanel
              note="回款凭证选填，选中后立即上传"
              inputRef={paymentAttachmentInput}
              savedAttachments={savedPaymentAttachments}
              pendingAttachments={pendingPaymentAttachments}
              onChange={handlePaymentAttachments}
              onRemoveSaved={removeSavedPaymentAttachment}
              onRemovePending={removePendingPaymentAttachment}
            />
          </fieldset>
          <div className="modal-actions">
            {payments.find(item => item.id === editingPaymentId)?.receiptReview?.status === 'rejected' && <p className="payment-rejection-reason">驳回原因：{payments.find(item => item.id === editingPaymentId)?.receiptReview?.rejectionReason}</p>}
            <button
              className="secondary-btn"
              onClick={closePaymentModal}
              disabled={paymentSaving}
            >
              取消
            </button>
            <button
              className="primary-btn"
              onClick={() => void savePayment()}
              disabled={
                paymentSaving ||
                pendingPaymentAttachments.length > 0 ||
                (editingPaymentId ? !canEditPaymentRecord : !canCreatePayment)
              }
            >
              <Check size={16} />
              {paymentSaving
                ? "正在保存"
                : editingPaymentId
                  ? "保存回款"
                  : "添加回款"}
            </button>
          </div>
        </Modal>
      )}
      {businessInvoiceSource && canAccess('invoiceLedgerView') && <BusinessInvoiceDetails key={JSON.stringify(businessInvoiceSource)} source={businessInvoiceSource} onClose={() => setBusinessInvoiceSource(null)} />}
      {paymentInvoiceSources && canAccess('invoiceLedgerView') && <Modal title="选择回款关联费用" onClose={() => setPaymentInvoiceSources(null)}>
        <div className="invoice-form">
          {!paymentInvoiceSources.length && <p role="status">暂无可查看的费用来源，请核实客户及费用单据关联。</p>}
          {paymentInvoiceSources.map(record => <button type="button" key={record.id} onClick={() => {
            setPaymentInvoiceSources(null);
            setBusinessInvoiceSource({ sourceType: 'fee', sourceId: record.id, documentId: record.docId });
          }}>{record.docId} · {record.id} · {record.feeType || '未设置费用类型'}</button>)}
        </div>
      </Modal>}
      {directCostPaymentId && session && <UnpaidCostsPanel
        key={`direct-payment-${directCostPaymentId}`} modalOnly initialCostId={directCostPaymentId}
        onPaymentClose={() => setDirectCostPaymentId(null)} userId={session.id} costs={costs} clients={clients}
        canPay={canCreateCostPayment} canEditPayment={canEditCostPayment} canDeletePayment={canDeleteCostPayment}
        formatMoney={money} onOpenClient={() => {}}
        upload={async file => {
          if (!isSupportedAttachment(file)) throw new Error('不支持的附件类型');
          if (file.size > MAX_ATTACHMENT_SIZE) throw new Error('单个附件不能超过100 MB');
          return uploadAttachment(file);
        }}
        removeUpload={async id => { await apiFetch(`/api/uploads/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => null); }}
        onPay={serverSync.payCosts}
      />}
      {costModal && (
        <Modal
          title={`${costModal === "new" ? "添加成本费用" : "修改成本费用"} · ${selected?.company ?? ""}`}
          className="cost-edit-modal"
          onClose={closeCostModal}
        >
          {!!costSaveRequest.current && <p role="status">保存结果尚未确认，当前信息已锁定。请重试原请求，不会重复登记。</p>}
          <fieldset className="form-grid" disabled={costSaving || !!costSaveRequest.current} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <label className="full">
              费用单据
              <select
                value={formCost.docId}
                onChange={(e) =>
                  setFormCost({ ...formCost, docId: e.target.value })
                }
              >
                {selectedRecords.map((record) => (
                  <option key={record.docId} value={record.docId}>
                    {record.docId} · {record.feeType} · {money(record.fee)}
                  </option>
                ))}
              </select>
            </label>
            <div className="full cost-party-fields">
            <label className="supplier-field">
              <span>供应商</span>
              <fieldset disabled={costModal !== "new" && !!costModal.paymentRecords?.length} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
                <InventorySearchPicker name="供应商" placeholder="请选择或输入供应商名称" options={suppliers.map(name => ({ id: name, name }))} value={formCost.supplier} onChange={supplier => setFormCost(current => ({ ...current, supplier }))} />
              </fieldset>
            </label>
            <label className="cost-invoice-field">
              供应商发票要求
              <select
                value={formCost.invoiceStatus}
                onChange={(event) => setFormCost({ ...formCost, invoiceStatus: event.target.value })}
                disabled={!!(costModal && costModal !== "new" && costModal.sourceId)}
              >
                {formCost.invoiceStatus === 'unknown' && <option value="unknown" disabled>请选择</option>}
                {formCost.invoiceStatus === 'required' && <option value="required" disabled>需要发票（请选择票种）</option>}
                {Object.entries(invoiceTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                <option value="notRequired">不含票</option>
              </select>
            </label>
            <label>
              报销人
              <select
                required
                value={formCost.reimburser}
                aria-label="报销人"
                onChange={(e) =>
                  setFormCost({ ...formCost, reimburser: e.target.value })
                }
              >
                <option value="">请选择报销人</option>
                {reimbursers.map((reimburser) => (
                  <option key={reimburser} value={reimburser}>
                    {reimburser}
                  </option>
                ))}
              </select>
            </label>
            </div>
            <label className="cost-type-field">
              <span>费用类型</span>
              <select
                required
                value={formCost.costType}
                aria-label="费用类型"
                onChange={(e) =>
                  setFormCost({ ...formCost, costType: e.target.value })
                }
              >
                <option value="">请选择费用类型</option>
                {costTypes.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </label>
            <label>
              时间选择
              <input
                type="date"
                value={formCost.createdAt}
                onChange={(e) =>
                  setFormCost({ ...formCost, createdAt: e.target.value })
                }
              />
            </label>
            <label>
              成本费用（元）
              <input
                type="number"
                min="0"
                value={formCost.amount}
                disabled={costModal !== "new" && !!costModal.paymentRecords?.length}
                onChange={(e) =>
                  setFormCost({ ...formCost, amount: e.target.value })
                }
              />
            </label>
            <label>
              付款状态
              <select
                aria-label="付款状态"
                disabled={costModal !== "new" && !!costModal.paymentRecords?.length && !(rejectedCostPayment && canEditCostPayment && rejectedCostPayment.costIds.length === 1)}
                value={formCost.paymentStatus}
                onChange={(event) => setFormCost({ ...formCost, paymentStatus: event.target.value as "paid" | "unpaid" | "" })}
              >
                <option value="" disabled>请选择付款状态</option>
                <option value="paid">已付款</option>
                <option value="unpaid">未付款</option>
              </select>
            </label>
            {formCost.paymentStatus === 'paid' && (rejectedCostPayment || costModal === 'new' || !costModal.paymentRecords?.length && !costModal.sourceId) && <label>
              付款方式
              <PaymentAccountSelect accounts={receiptAccounts} accountId={costAccountId} value={receiptAccounts?.accounts.find(account => account.id === costAccountId) ? accountPaymentMethod(receiptAccounts.accounts.find(account => account.id === costAccountId)!) : ''} disabled={costSaving || !!costSaveRequest.current} onChange={(_, id) => setCostAccountId(id)} />
              {receiptAccountError && <span role="alert">{receiptAccountError}</span>}
            </label>}
            <label className="full">
              备注
              <textarea
                rows={3}
                value={formCost.note}
                onChange={(e) =>
                  setFormCost({ ...formCost, note: e.target.value })
                }
                placeholder="填写成本费用说明"
              />
            </label>
            <AttachmentPanel
              note={formCost.paymentStatus === "unpaid" ? "未付款可不上传成本凭证，选中后立即上传" : costModal !== "new" && costModal.paymentRecords?.length ? "已保存付款凭证，可补充成本附件" : "成本凭证必填，选中后立即上传"}
              inputRef={costAttachmentInput}
              savedAttachments={savedCostAttachments}
              pendingAttachments={pendingCostAttachments}
              onChange={handleCostAttachments}
              onRemoveSaved={removeSavedCostAttachment}
              onRemovePending={removePendingCostAttachment}
            />
            {costModal !== 'new' && canCreateCostPayment && !costModal.sourceId && costPaymentStatus(costModal) === 'unpaid' && costRemainingAmount(costModal) > 0 && <div className="full"><button type="button" className="secondary-btn" disabled={costSaving || pendingCostAttachments.length > 0} onClick={() => { const id = costModal.id; closeCostModal(); setDirectCostPaymentId(id); }}><Plus size={16} />登记成本付款</button></div>}
            {costModal !== "new" && costModal.paymentRecords?.map(record => <div className="full unpaid-cost-payment-record" key={record.id}>
              <strong>付款记录：{record.paymentDate} · {money(record.amount)} · {record.operatorName}</strong>
              <span>{record.paymentReview?.status === 'verified' ? '已核实入账' : record.paymentReview?.status === 'rejected' ? `已驳回：${record.paymentReview.rejectionReason}` : record.paymentReview ? '待核实' : '未选择账户'}</span>
              {record.attachments.map(file => <a key={file.id} href={file.url} target="_blank" rel="noreferrer">{file.name}</a>)}
            </div>)}
          </fieldset>
          <div className="modal-actions">
            <button
              className="secondary-btn"
              onClick={closeCostModal}
              disabled={costSaving}
            >
              取消
            </button>
            <button
              className="primary-btn"
              onClick={saveCost}
              disabled={
                costSaving ||
                (!!rejectedCostPayment && !canEditCostPayment) ||
                pendingCostAttachments.length > 0 ||
                (costModal === "new" ? !canCreateCost : !canEditCost)
              }
            >
              <Check size={16} />
              {costSaving ? "正在保存" : rejectedCostPayment ? "重新提交核实" : "保存成本费用"}
            </button>
          </div>
        </Modal>
      )}
      {customerInfoModal && (
        <Modal
          className="customer-info-edit"
          title={`${editingCustomerInfoId ? "编辑" : "添加"}运维资料 · ${selected?.company ?? ""}`}
          onClose={closeCustomerInfoModal}
        >
          <div className="form-grid">
            <label>
              名称
              <input
                value={formCustomerInfo.name}
                onChange={(e) =>
                  setFormCustomerInfo({
                    ...formCustomerInfo,
                    name: e.target.value,
                  })
                }
                placeholder="例如：网络规划、设备配置、施工信息"
              />
            </label>
            <label className="full">
              备注
              <textarea
                rows={10}
                value={formCustomerInfo.note}
                onChange={(e) =>
                  setFormCustomerInfo({
                    ...formCustomerInfo,
                    note: e.target.value,
                  })
                }
                placeholder="填写运维资料备注"
              />
            </label>
            <AttachmentPanel note="" inputRef={infoAttachmentInput} savedAttachments={infoAttachments} pendingAttachments={infoPendingAttachments} onChange={handleInfoAttachments}
              onRemoveSaved={attachment => {
                setInfoAttachments(current => current.filter(file => file.id !== attachment.id));
                if (infoUploadIds.current.delete(attachment.id)) void apiFetch(`/api/uploads/${encodeURIComponent(attachment.id)}`, { method: "DELETE" }).catch(() => null);
              }}
              onRemovePending={id => {
                infoPendingIds.current.delete(id);
                setInfoPendingAttachments(current => {
                  const item = current.find(file => file.id === id);
                  if (item) URL.revokeObjectURL(item.previewUrl);
                  return current.filter(file => file.id !== id);
                });
              }} />
          </div>
          <div className="modal-actions">
            <button
              className="secondary-btn"
              onClick={closeCustomerInfoModal}
            >
              取消
            </button>
            <button
              className="primary-btn"
              onClick={saveCustomerInfo}
              disabled={
                infoPendingAttachments.length > 0 || (editingCustomerInfoId ? !canEditInfoRecord : !canCreateInfo)
              }
            >
              <Check size={16} />
              {editingCustomerInfoId ? "保存修改" : "保存运维资料"}
            </button>
          </div>
        </Modal>
      )}
      {permissionGroupModal && (
        <Modal
          title="角色权限管理"
          className="permission-modal"
          onClose={() => {
            setPermissionGroupModal(false);
            setEditingPermissionGroupId(null);
          }}
        >
          <section className="permission-section permission-roles-section">
            <button
              className="permission-section-head"
              onClick={() => setPermissionRolesCollapsed((current) => !current)}
              aria-expanded={!permissionRolesCollapsed}
            >
              <span>
                <ChevronDown size={15} />
                已有角色
              </span>
              <small>{permissionGroups.length} 个角色</small>
            </button>
            {!permissionRolesCollapsed && (
              <div className="group-manager">
                {permissionGroups.map((group) => (
                  <div className="group-row" key={group.id}>
                    <div>
                      <strong>{group.name}</strong>
                      <small className="group-permission-summary">
                        {group.permissions.length} 项权限
                      </small>
                    </div>
                    <div className="group-row-actions">
                      <button
                        className="icon-btn"
                        onClick={() => openPermissionGroupEdit(group)}
                        aria-label={`编辑${group.name}`}
                        title="编辑角色"
                      >
                        <Edit3 size={15} />
                      </button>
                      <button
                        className="icon-btn danger"
                        onClick={() => removePermissionGroup(group.id)}
                        aria-label={`删除${group.name}`}
                        title="删除角色"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
          <section className="permission-section permission-add-role-fixed">
            <div className="permission-section-head">
              <span>添加角色</span>
              <small>
                {editingPermissionGroupId ? "修改当前角色" : "新增角色"}
              </small>
            </div>
            <div className="group-add-form">
              <input
                value={permissionGroupName}
                onChange={(e) => setPermissionGroupName(e.target.value)}
                placeholder={
                  editingPermissionGroupId ? "修改角色名称" : "新增角色名称"
                }
              />
              <button
                className={
                  editingPermissionGroupId
                    ? "secondary-btn edit-role-save-hidden"
                    : "secondary-btn"
                }
                onClick={
                  editingPermissionGroupId
                    ? savePermissionGroupEdit
                    : addPermissionGroup
                }
              >
                {editingPermissionGroupId ? (
                  <Check size={15} />
                ) : (
                  <Plus size={15} />
                )}
                {editingPermissionGroupId ? "保存修改" : "添加角色"}
              </button>
            </div>
          </section>
          <section className="permission-section">
            <button
              className="permission-section-head"
              onClick={() =>
                setPermissionChecksCollapsed((current) => !current)
              }
              aria-expanded={!permissionChecksCollapsed}
            >
              <span>
                <ChevronDown size={15} />
                角色可访问板块与标签
              </span>
              <small>{permissionGroupPermissions.length} 项已选</small>
            </button>
            {!permissionChecksCollapsed && (
              <div className="permission-checks">
                <PermissionTree options={allPermissions} hierarchy={permissionHierarchy} selected={permissionGroupPermissions} onChange={(key, enabled) => setPermissionEnabled(key as PermissionKey, enabled)} />
              </div>
            )}
          </section>
          <div className="modal-actions">
            <button
              className="primary-btn"
              onClick={completePermissionGroupModal}
            >
              <Check size={16} />
              完成
            </button>
          </div>
        </Modal>
      )}
      {permissionSaveConfirmOpen && (
        <div
          className="modal-backdrop confirm-backdrop"
          onMouseDown={() => setPermissionSaveConfirmOpen(false)}
        >
          <div
            className="modal confirm-modal"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="modal-head">
              <h3>确认保存</h3>
              <button
                className="icon-btn"
                onClick={() => setPermissionSaveConfirmOpen(false)}
                aria-label="关闭确认"
              >
                <X size={18} />
              </button>
            </div>
            <p className="confirm-message">确认保存当前角色的权限修改吗？</p>
            <div className="modal-actions">
              <button
                className="secondary-btn"
                onClick={() => setPermissionSaveConfirmOpen(false)}
              >
                取消
              </button>
              <button
                className="primary-btn"
                onClick={confirmPermissionGroupSave}
              >
                <Check size={16} />
                确认保存
              </button>
            </div>
          </div>
        </div>
      )}
      {userModal && (
        <Modal
          title={`${userModal === "new" ? "添加" : "编辑"}团队成员`}
          onClose={() => setUserModal(null)}
        >
          <div className="form-grid">
            <label>
              用户名
              <input
                value={formUser.username}
                onChange={(e) =>
                  setFormUser({ ...formUser, username: e.target.value })
                }
              />
            </label>
            <label>
              {userModal === "new" ? "初始密码" : "新密码（留空则不修改）"}
              <input
                type="password"
                autoComplete="new-password"
                value={formUser.password}
                onChange={(e) =>
                  setFormUser({ ...formUser, password: e.target.value })
                }
              />
            </label>
            <label>
              姓名
              <input
                value={formUser.name}
                onChange={(e) =>
                  setFormUser({ ...formUser, name: e.target.value })
                }
              />
            </label>
            <label>
              手机号
              <input
                value={formUser.phone}
                onChange={(e) =>
                  setFormUser({ ...formUser, phone: e.target.value })
                }
              />
            </label>
            <label>
              邮箱
              <input
                type="email"
                value={formUser.email}
                onChange={(e) =>
                  setFormUser({ ...formUser, email: e.target.value })
                }
              />
            </label>
            <label>
              角色
              <select
                value={formUser.role}
                onChange={(e) =>
                  setFormUser({ ...formUser, role: e.target.value as Role })
                }
              >
                {permissionGroups.map((group) => (
                  <option key={group.id} value={group.name}>
                    {group.name}
                  </option>
                ))}
              </select>
            </label>
            {userModal === "new" && (
              <label className="password-change-option">
                <span>首次登录时要求修改密码</span>
                <input
                  type="checkbox"
                  checked={mustChangeOnFirstLogin}
                  onChange={(e) => setMustChangeOnFirstLogin(e.target.checked)}
                />
                <i />
              </label>
            )}
          </div>
          <div className="modal-actions">
            <button
              className="secondary-btn"
              onClick={() => setUserModal(null)}
            >
              取消
            </button>
            <button className="primary-btn" onClick={saveUser}>
              <Check size={16} />
              {userModal === "new" ? "添加成员" : "保存修改"}
            </button>
          </div>
        </Modal>
      )}
      {passwordModal && session && (
        <Modal
          title={session.mustChangePassword ? "首次登录修改密码" : "修改密码"}
          onClose={() => {
            if (!session.mustChangePassword) setPasswordModal(false);
          }}
        >
          {session.mustChangePassword && (
            <div className="permission-note">
              <ShieldCheck size={18} />
              <div>
                <strong>请先设置新密码</strong>
                <span>
                  首次登录或管理员重置密码后，需要修改密码才能继续使用。
                </span>
              </div>
            </div>
          )}
          <div className="form-grid">
            <label>
              新密码
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="至少8位，至少三类字符"
              />
            </label>
            <label>
              确认新密码
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </label>
          </div>
          <div className="modal-actions">
            <button className="primary-btn" onClick={saveOwnPassword}>
              <Check size={16} />
              保存新密码
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

