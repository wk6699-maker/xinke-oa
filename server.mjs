import { createServer } from "node:http";
import { assignRecordNumbers } from './server/record-numbering.mjs';
import { payrollView } from './server/payroll.mjs';
import { payrollFundsCommand } from './server/payroll-funds-command.mjs';
import { stampRecordOperators } from "./server/record-operators.mjs";
import { prepareCustomerInvoiceSources } from './server/customer-invoice-sources.mjs';
import { validateCustomerPayments } from './server/customer-payment-validation.mjs';
import { syncInventoryCustomerRecords } from "./server/inventory-customer-records.mjs";
import { payCustomerCostsWithFunds } from "./server/cost-payment-funds.mjs";
import { submitCostPaymentForReview, rejectCostPayment, costPaymentReviewView, protectCostPaymentReviews, savePaidCostForReview } from './server/cost-payment-review.mjs';
import { receiveCustomerPaymentWithFunds } from './server/customer-receipt-funds.mjs';
import { submitCustomerReceiptForReview, rejectCustomerReceipt, deleteRejectedCustomerReceipt, receiptReviewView, protectReceiptReviews } from './server/customer-receipt-review.mjs';
import { inventoryFundsCommand } from './server/inventory-funds-command.mjs';
import { fundsAccountsView, saveFundsAccount } from './server/funds-accounts.mjs';
import { fundsHistoryView, reconcileFundsHistory, revokeFundsReconciliation, protectReconciledFundsHistory, rejectSubmittedPayment } from './server/funds-history.mjs';
import { deleteRejectedPayment } from './server/rejected-payment-delete.mjs';
import { correctFundsTransfer, reallocateFundsEvent, transferFunds } from './server/funds-ledger.mjs';
import { supplierPaymentCorrection } from './server/supplier-payment-correction.mjs';
import { fundsLedgerView, fundsTransfersView } from './server/funds-report.mjs';
import { deleteCustomer, protectCustomerDeletion, cleanCustomerAttachments, customerCleanupPending } from "./server/customer-lifecycle.mjs";
import { inventoryView, customerRefundView, protectInventorySync, redactInventory, permits } from "./server/inventory.mjs";
import { canReadAllocatedInvoice, canReadInvoiceHistory } from './server/invoice-access.mjs';
import { financeApprovalView } from './server/finance-approvals.mjs';
import { dailyExpensePaymentView } from './server/daily-expense-payments.mjs';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createCipheriv, createDecipheriv, createHash, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { basename, dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

function loadDotEnv() {
  const envPath = resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (
      !match ||
      match[1].startsWith("#") ||
      process.env[match[1]] !== undefined
    )
      continue;
    process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
  }
}

loadDotEnv();
const port = Number(process.env.API_PORT || 8788);
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)));
const distDir = resolve(projectRoot, "dist");
const uploadsDir = resolve(process.env.UPLOADS_PATH || "./uploads");
const maxUploadBodyBytes = 140 * 1024 * 1024;
const maxUploadFileBytes = 100 * 1024 * 1024;
mkdirSync(uploadsDir, { recursive: true });
const databaseUrl = process.env.DATABASE_URL || process.env.MYSQL_URL;
const databaseName = process.env.MYSQL_DATABASE || "xinke_oa";
const storagePreference = String(
  process.env.STORAGE_MODE || "sqlite",
).toLowerCase();

function getDatabaseConfig() {
  if (databaseUrl) {
    const url = new URL(databaseUrl);
    return {
      host: url.hostname || "127.0.0.1",
      port: Number(url.port || 3306),
      user: decodeURIComponent(url.username || "root"),
      password: decodeURIComponent(url.password || ""),
      database:
        decodeURIComponent(url.pathname.replace(/^\//, "")) || databaseName,
    };
  }
  return {
    host: process.env.MYSQL_HOST || "127.0.0.1",
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || "root",
    password: process.env.MYSQL_PASSWORD || "",
    database: databaseName,
  };
}

const dbConfig = getDatabaseConfig();
const sqlitePath = resolve(
  projectRoot,
  process.env.SQLITE_PATH || "./data/xinke-email.sqlite",
);
const allowSqliteFallback =
  String(process.env.LOCAL_SQLITE_FALLBACK || "true").toLowerCase() !== "false";
let sqliteDb;
let storageMode = "mysql";
let pool;
const smtpConfig = {
  host: process.env.SMTP_HOST || "",
  port: Number(process.env.SMTP_PORT || 465),
  secure: String(process.env.SMTP_SECURE || "true").toLowerCase() !== "false",
  user: process.env.SMTP_USER || "",
  password: process.env.SMTP_PASSWORD || "",
  from: process.env.SMTP_FROM || process.env.SMTP_USER || "",
};
let smtpTransport;
let schedulerTimer;
let cleanupTimer;
let cleanupRunning = false;
const emailTestAttempts = new Map();
const sessions = new Map();
const pendingUploads = new Map();
const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const STATE_MAX_BYTES = 5 * 1024 * 1024;
const companyInfoEncryptionKey = createHash("sha256").update(process.env.COMPANY_INFO_ENCRYPTION_KEY || "xinke-oa-company-info-change-me").digest();
function encryptCompanyInfoPassword(value) {
  if (!value) return "";
  if (String(value).startsWith("enc$")) return String(value);
  const iv = Buffer.from(randomUUID().replaceAll("-", "").slice(0, 24), "hex");
  const cipher = createCipheriv("aes-256-gcm", companyInfoEncryptionKey, iv);
  const encrypted = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  return `enc$${iv.toString("base64url")}$${cipher.getAuthTag().toString("base64url")}$${encrypted.toString("base64url")}`;
}
function decryptCompanyInfoPassword(value) {
  if (!String(value || "").startsWith("enc$")) return String(value || "");
  const [, ivText, tagText, dataText] = String(value).split("$");
  const decipher = createDecipheriv("aes-256-gcm", companyInfoEncryptionKey, Buffer.from(ivText, "base64url"));
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(dataText, "base64url")), decipher.final()]).toString("utf8");
}

function sessionCookie(
  token,
  maxAge = Math.floor(SESSION_IDLE_TIMEOUT_MS / 1000),
) {
  return `xinke_session=${token}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${maxAge}`;
}

function sendUnauthorized(res) {
  send(res, 401, { error: "Authentication required" });
}

function passwordHash(password) {
  const salt = randomUUID();
  return `scrypt$${salt}$${scryptSync(password, salt, 64).toString("hex")}`;
}

function verifyPassword(password, stored) {
  if (typeof stored !== "string" || !stored) return false;
  if (!stored.startsWith("scrypt$")) {
    const supplied = Buffer.from(password);
    const expected = Buffer.from(stored);
    return (
      supplied.length === expected.length && timingSafeEqual(supplied, expected)
    );
  }
  const [, salt, encoded] = stored.split("$");
  if (!salt || !encoded) return false;
  const expected = Buffer.from(encoded, "hex");
  const actual = scryptSync(password, salt, expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function validPassword(value) {
  const password = String(value || "");
  const kinds = [
    /[a-z]/.test(password),
    /[A-Z]/.test(password),
    /\d/.test(password),
    /[^A-Za-z0-9\s]/.test(password),
  ].filter(Boolean).length;
  return password.length >= 8 && kinds >= 3;
}

function cleanExpiredSecurityState() {
  const now = Date.now();
  for (const [token, session] of sessions)
    if (session.lastActivity + SESSION_IDLE_TIMEOUT_MS <= now)
      sessions.delete(token);
  for (const [id, upload] of pendingUploads)
    if (upload.expiresAt <= now) pendingUploads.delete(id);
}

function currentSession(req, res) {
  cleanExpiredSecurityState();
  const bearer = String(req.headers.authorization || "").replace(
    /^Bearer\s+/i,
    "",
  );
  const cookieToken =
    String(req.headers.cookie || "")
      .split(/;\s*/)
      .find((value) => value.startsWith("xinke_session="))
      ?.slice("xinke_session=".length) || "";
  const token = bearer || cookieToken;
  const session = token ? sessions.get(token) : undefined;
  if (!session) return null;
  session.lastActivity = Date.now();
  if (res && !res.headersSent)
    res.setHeader("set-cookie", sessionCookie(token));
  return { token, ...session };
}

function publicUser(user) {
  if (!user || typeof user !== "object") return user;
  const { password, passwordHash: ignoredHash, ...safe } = user;
  return safe;
}

function publicPayload(payload, userId) {
  if (!payload || typeof payload !== "object") return payload;
  const { inventory, supplierEntities, customerLifecycle, payroll, funds, recordNumbering, ...publicState } = payload;
  if (inventory && !permits(payload, userId, 'inventorySalePrice')) {
    const hiddenDocs = new Set((payload.records || []).filter(item => item.sourceId).map(item => item.docId));
    publicState.records = (payload.records || []).filter(item => !hiddenDocs.has(item.docId));
    publicState.payments = (payload.payments || []).filter(item => !hiddenDocs.has(item.docId));
  }
  return {
    ...publicState,
    payments: (publicState.payments || []).map(payment => {
      const posted = (funds?.events || []).find(event => event.sourceType === 'customerReceipt' && event.sourceId === `payment:${payment.id}`);
      const review = receiptReviewView(payload, payment.id) || (posted ? { status: 'verified', version: 0, accountId: '', rejectionReason: '' } : null);
      return { ...payment, ...(review ? { receiptReview: review } : {}) };
    }),
    deletedClientIds: customerLifecycle?.deletedClientIds || [],
    costs: (publicState.costs || []).map(cost => ({ ...cost, ...(cost.paymentRecords ? { paymentRecords: cost.paymentRecords.map(payment => ({ ...payment, ...(costPaymentReviewView(payload, payment.id) ? { paymentReview: costPaymentReviewView(payload, payment.id) } : {}) })) } : {}) })),
    ...(payload.inventory && !['cost', 'clientProfitAnalysis', 'inventoryCost', 'costPaymentStatistics'].some(permission => permits(payload, userId, permission)) ? { costs: [] } : {}),
    users: Array.isArray(payload.users) ? payload.users.map(publicUser) : [],
    companyInfoEntries: Array.isArray(payload.companyInfoEntries)
      ? payload.companyInfoEntries.map((entry) => ({ ...entry, password: "", passwordProtected: Boolean(entry.password) }))
      : [],
  };
}

function permissionSet(payload, userId) {
  const user = Array.isArray(payload?.users)
    ? payload.users.find((item) => String(item.id) === String(userId))
    : null;
  if (!user || user.status === "停用") return { user: null, permissions: new Set() };
  if (user.role === "管理员") return { user, permissions: new Set(["*"]) };
  const group = Array.isArray(payload?.permissionGroups)
      ? payload.permissionGroups.find(
        (item) => String(item.id) === String(user.permissionGroupId),
      ) || payload.permissionGroups.find((item) => item.name === user.role)
    : null;
  return {
    user,
    permissions: new Set(
      Array.isArray(group?.permissions) ? group.permissions : [],
    ),
  };
}

function hasAnyPermission(payload, userId, permissions) {
  const current = permissionSet(payload, userId);
  return (
    current.permissions.has("*") ||
    permissions.some((permission) => current.permissions.has(permission))
  );
}

function requireAnyPermission(payload, userId, permissions) {
  const user = permissionSet(payload, userId).user;
  if (user?.role === "查看者" || !hasAnyPermission(payload, userId, permissions)) {
    const error = new Error("FORBIDDEN");
    throw error;
  }
}
function requireArrayChangePermission(current, next, key, userId, permissions) {
  const before = Array.isArray(current?.[key]) ? current[key] : [];
  const after = Array.isArray(next?.[key]) ? next[key] : [];
  const beforeMap = new Map(
    before
      .filter((item) => item && item.id != null)
      .map((item) => [String(item.id), item]),
  );
  const afterMap = new Map(
    after
      .filter((item) => item && item.id != null)
      .map((item) => [String(item.id), item]),
  );
  const added = [...afterMap.keys()].some((id) => !beforeMap.has(id));
  const removed = [...beforeMap.keys()].some((id) => !afterMap.has(id));
  const changed = [...afterMap.keys()].some(
    (id) =>
      beforeMap.has(id) && !sameValue(beforeMap.get(id), afterMap.get(id)),
  );
  if (added) requireAnyPermission(current, userId, permissions.create);
  if (changed) requireAnyPermission(current, userId, permissions.edit);
  if (removed) requireAnyPermission(current, userId, permissions.delete);
}

function sameValue(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function normalizeCompanyName(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function ensureUniqueClientCompanies(clients) {
  const companies = new Map();
  for (const client of Array.isArray(clients) ? clients : []) {
    const normalized = normalizeCompanyName(client?.company);
    if (!normalized) continue;
    if (companies.has(normalized)) throw new Error("DUPLICATE_CLIENT_COMPANY");
    companies.set(normalized, client?.id);
  }
}

function ensureDocumentIdsImmutable(currentPayload, nextPayload, key) {
  const currentItems = Array.isArray(currentPayload?.[key])
    ? currentPayload[key]
    : [];
  const nextItems = Array.isArray(nextPayload?.[key]) ? nextPayload[key] : [];
  const nextById = new Map(
    nextItems
      .filter((item) => item && item.id != null)
      .map((item) => [String(item.id), item]),
  );
  for (const item of currentItems) {
    if (!item || item.id == null || !item.docId) continue;
    const updated = nextById.get(String(item.id));
    if (updated && String(updated.docId || "") !== String(item.docId))
      throw new Error("DOCUMENT_ID_IMMUTABLE");
  }
}

function preserveAndHashUsers(currentUsers, incomingUsers) {
  const previous = new Map(
    (Array.isArray(currentUsers) ? currentUsers : []).map((user) => [
      user.id,
      user,
    ]),
  );
  if (!Array.isArray(incomingUsers)) throw new Error("INVALID_USERS");
  return incomingUsers.map((incoming) => {
    const current = previous.get(incoming?.id);
    const next = { ...incoming };
    const submittedPassword =
      typeof incoming?.password === "string" ? incoming.password : "";
    delete next.password;
    if (current) {
      next.passwordHash = submittedPassword
        ? passwordHash(submittedPassword)
        : current.passwordHash?.startsWith?.("scrypt$")
          ? current.passwordHash
          : current.password
            ? passwordHash(current.password)
            : "";
    } else {
      if (!validPassword(submittedPassword))
        throw new Error("INVALID_NEW_USER_PASSWORD");
      next.passwordHash = passwordHash(submittedPassword);
    }
    return next;
  });
}

function normalizeIncomingPayload(currentPayload, incomingPayload, userId) {
  if (
    !incomingPayload ||
    typeof incomingPayload !== "object" ||
    Array.isArray(incomingPayload)
  )
    throw new Error("INVALID_STATE");
  const current = currentPayload || {};
  const next = { ...incomingPayload };
  // Salary data can only be changed through the permission-checked payroll API.
  next.payroll = current.payroll;
  next.funds = current.funds;
  protectCustomerDeletion(current, next);
  // Strip review-only display fields before comparing protected inventory entries.
  protectReceiptReviews(current, next);
  protectCostPaymentReviews(current, next);
  protectInventorySync(current, next, userId);
  next.users = preserveAndHashUsers(current.users, incomingPayload.users);
  next.companyInfoEntries = (Array.isArray(incomingPayload.companyInfoEntries) ? incomingPayload.companyInfoEntries : []).map((entry) => {
    const previous = (current.companyInfoEntries || []).find((item) => item.id === entry.id);
    const submitted = typeof entry.password === "string" ? entry.password : "";
    return { ...entry, password: submitted ? encryptCompanyInfoPassword(submitted) : (previous?.password || "") };
  });
  const actor = (current.users || []).find((item) => item.id === userId);
  const actorIsAdmin = actor?.role === "管理员";
  if (!actorIsAdmin) {
    const before = (current.users || []).find((item) => item.id === userId);
    const after = (next.users || []).find((item) => item.id === userId);
    if (
      !before ||
      !after ||
      before.role !== after.role ||
      before.permissionGroupId !== after.permissionGroupId ||
      before.status !== after.status
    )
      throw new Error("FORBIDDEN");
  }
  const changed = (key) => !sameValue(current[key], next[key]);

  // A fee document is the parent key for payments and costs. Keep it stable so
  // historical links and arrears references cannot be broken by an edit.
  ensureDocumentIdsImmutable(current, next, "records");
  ensureDocumentIdsImmutable(current, next, "dailyExpenses");

  if (changed("users") || changed("permissionGroups"))
    requireAnyPermission(current, userId, ["users"]);
  if (changed("clients"))
    ensureUniqueClientCompanies(next.clients);
  if (changed("clients"))
    requireArrayChangePermission(current, next, "clients", userId, {
      create: ["clientCreate"],
      edit: ["clientEdit"],
      delete: ["clientDelete"],
    });
  if (changed("clientGroups") || changed("clientSubgroups"))
    requireAnyPermission(current, userId, ["clientGroups"]);
  if (changed("regionCatalog"))
    requireAnyPermission(current, userId, [
      "clientProvince",
      "clientCity",
      "clientDistrict",
    ]);
  if (changed("records"))
    requireArrayChangePermission(current, next, "records", userId, {
      create: ["feeCreate"],
      edit: ["feeEdit"],
      delete: ["feeDelete"],
    });
  if (changed("payments"))
    requireArrayChangePermission(current, next, "payments", userId, {
      create: ["paymentCreate", "feePayment"],
      edit: ["paymentEdit"],
      delete: ["paymentDelete"],
    });
  if (changed("costs"))
    requireArrayChangePermission(current, next, "costs", userId, {
      create: ["costCreate"],
      edit: ["costEdit"],
      delete: ["costDelete"],
    });
  for (const cost of next.costs || []) {
    const before = (current.costs || []).find(item => item.id === cost.id);
    if (!sameValue(before?.paymentRecords || [], cost.paymentRecords || [])) throw Object.assign(new Error('付款记录必须通过登记付款保存'), { status: 400 });
    if (before?.paymentRecords?.length && (cost.paymentStatus !== before.paymentStatus || cost.amount !== before.amount || cost.supplier !== before.supplier)) throw Object.assign(new Error('已登记付款的成本不能修改金额、供应商或付款状态'), { status: 400 });
  }
  if (changed("dailyExpenses"))
    requireArrayChangePermission(current, next, "dailyExpenses", userId, {
      create: ["dailyExpenseCreate"],
      edit: ["dailyExpenseEdit"],
      delete: ["dailyExpenseDelete"],
    });
  for (const expense of next.dailyExpenses || []) {
    const before = (current.dailyExpenses || []).find(item => item.id === expense.id);
    if (!sameValue(before?.paymentRecords || [], expense.paymentRecords || [])) throw Object.assign(new Error('日常费用付款须通过登记付款保存'), { status: 400 });
    if (before?.paymentRecords?.length && ['amount', 'docId', 'reimburser'].some(key => !sameValue(before[key], expense[key]))) throw Object.assign(new Error('已付款费用的金额、单据及报销人不可直接修改'), { status: 400 });
  }
  if ((current.dailyExpenses || []).some(item => item.paymentRecords?.length && !(next.dailyExpenses || []).some(expense => expense.id === item.id))) throw Object.assign(new Error('已付款费用不可直接删除，请走受控更正'), { status: 400 });
  if (changed("companyInfoEntries"))
    requireArrayChangePermission(current, next, "companyInfoEntries", userId, {
      create: ["companyInfoCreate"],
      edit: ["companyInfoEdit"],
      delete: ["companyInfoDelete"],
    });
  if (changed("customerInfos"))
    requireArrayChangePermission(current, next, "customerInfos", userId, {
      create: ["infoCreate"],
      edit: ["infoEdit"],
      delete: ["infoDelete"],
    });
  if (changed("feeTypes")) requireAnyPermission(current, userId, ["feeTypes"]);
  if (changed("employees"))
    requireAnyPermission(current, userId, ["employees"]);
  if (changed("costTypes"))
    requireAnyPermission(current, userId, ["costTypes"]);
  if (changed("suppliers") || changed("supplierDetails"))
    requireAnyPermission(current, userId, ["costSuppliers"]);
  if (changed("reimbursers"))
    requireAnyPermission(current, userId, [
      "costReimbursers",
      "dailyExpenseReimbursers",
    ]);
  if (changed("dailyExpenseTypes"))
    requireAnyPermission(current, userId, ["dailyExpenseTypes"]);
  if (changed("emailSchedule"))
    requireAnyPermission(current, userId, ["users"]);
  prepareCustomerInvoiceSources(current, next);
  validateCustomerPayments(current, next);
  stampRecordOperators(current, next, userId);
  return next;
}

async function getPool() {
  if (!pool) {
    const mysqlModule = await import("mysql2/promise");
    const mysql = mysqlModule.default;
    pool = mysql.createPool({
      ...dbConfig,
      waitForConnections: true,
      connectionLimit: Number(process.env.MYSQL_CONNECTION_LIMIT || 10),
      queueLimit: 0,
      charset: "utf8mb4",
      dateStrings: true,
      // Match SQLite ISO timestamps and migration snapshots on every host.
      timezone: "Z",
    });
  }
  return pool;
}

async function getSmtpTransport() {
  if (
    !smtpConfig.host ||
    !smtpConfig.user ||
    !smtpConfig.password ||
    !smtpConfig.from
  )
    throw new Error("SMTP_NOT_CONFIGURED");
  if (!smtpTransport) {
    const nodemailerModule = await import("nodemailer");
    const nodemailer = nodemailerModule.default;
    smtpTransport = nodemailer.createTransport({
      host: smtpConfig.host,
      port: smtpConfig.port,
      secure: smtpConfig.secure,
      auth: smtpConfig.user
        ? { user: smtpConfig.user, pass: smtpConfig.password }
        : undefined,
      tls: {
        rejectUnauthorized:
          String(
            process.env.SMTP_TLS_REJECT_UNAUTHORIZED || "true",
          ).toLowerCase() !== "false",
      },
    });
  }
  return smtpTransport;
}

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function normalizeRecipients(value) {
  const recipients = [
    ...new Set(
      (Array.isArray(value) ? value : String(value || "").split(/[;,\s]+/))
        .map((item) => String(item).trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
  if (
    !recipients.length ||
    recipients.length > 100 ||
    recipients.some((item) => !emailPattern.test(item))
  )
    throw new Error("INVALID_RECIPIENTS");
  return recipients;
}

function money(value) {
  return `¥${Number(value || 0).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function reminderRecords(payload, now = new Date()) {
  const records = Array.isArray(payload?.records) ? payload.records : [];
  const payments = Array.isArray(payload?.payments) ? payload.payments : [];
  const clients = Array.isArray(payload?.clients) ? payload.clients : [];
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const limit = new Date(today);
  limit.setDate(limit.getDate() + 10);
  return records
    .filter((record) => {
      const paid =
        Number(record.paid || 0) +
        payments
          .filter((payment) => payment.docId === record.docId)
          .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
      if (Number(record.fee || 0) <= paid || !record.paymentDate) return false;
      const due = new Date(`${record.paymentDate}T00:00:00`);
      return !Number.isNaN(due.getTime()) && due <= limit;
    })
    .map((record) => {
      const paid =
        Number(record.paid || 0) +
        payments
          .filter((payment) => payment.docId === record.docId)
          .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
      const client = clients.find((item) => item.id === record.clientId);
      return `${client?.company || "未知客户"} | 单据ID ${record.docId || record.id} | 预计支付 ${record.paymentDate || "待定"} | 未付款 ${money(Number(record.fee || 0) - paid)}`;
    });
}

function scheduleBucket(frequency, date) {
  if (frequency === "monthly")
    return `${date.getFullYear()}-${date.getMonth() + 1}`;
  if (frequency === "weekly") {
    const monday = new Date(
      date.getFullYear(),
      date.getMonth(),
      date.getDate(),
    );
    const day = monday.getDay() || 7;
    monday.setDate(monday.getDate() - day + 1);
    return `${monday.getFullYear()}-${monday.getMonth() + 1}-${monday.getDate()}`;
  }
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function isScheduleDue(schedule, now) {
  if (
    !schedule?.enabled ||
    !Array.isArray(schedule.recipients) ||
    !schedule.recipients.length
  )
    return false;
  const [hour, minute] = String(schedule.sendTime || "09:00")
    .split(":")
    .map(Number);
  if (
    !Number.isFinite(hour) ||
    !Number.isFinite(minute) ||
    now.getHours() * 60 + now.getMinutes() < hour * 60 + minute
  )
    return false;
  if (schedule.frequency === "weekly") {
    const selectedDay = Math.min(7, Math.max(1, Number(schedule.weekDay || 1)));
    const currentDay = now.getDay() || 7;
    if (currentDay !== selectedDay) return false;
  }
  if (schedule.frequency === "monthly") {
    const selectedDay = Math.min(
      31,
      Math.max(1, Number(schedule.monthDay || 1)),
    );
    const lastDayOfMonth = new Date(
      now.getFullYear(),
      now.getMonth() + 1,
      0,
    ).getDate();
    if (now.getDate() !== Math.min(selectedDay, lastDayOfMonth)) return false;
  }
  const currentBucket = scheduleBucket(schedule.frequency, now);
  return (
    !schedule.lastAutoSentAt ||
    scheduleBucket(schedule.frequency, new Date(schedule.lastAutoSentAt)) !==
      currentBucket
  );
}

async function sendReminderEmail(
  payload,
  recipients,
  now,
  reason = "scheduled",
) {
  const lines = reminderRecords(payload, now);
  const body = `昕科OA系统收款提醒\n\n${lines.length ? lines.join("\n") : "当前没有预计支付时间在10天内或已过期的未付款记录。"}\n\n此邮件由昕科OA系统自动生成。`;
  const subject = `收款提醒 · ${now.toLocaleDateString("zh-CN")}`;
  await (
    await getSmtpTransport()
  ).sendMail({
    from: smtpConfig.from,
    to: recipients.join(", "),
    subject,
    text: body,
    headers: { "X-Xinke-OA-Email": reason },
  });
  return { subject, count: lines.length };
}

async function initDatabase() {
  if (storagePreference === "sqlite") {
    const sqliteModule = await import("node:sqlite").catch(() => null);
    if (!sqliteModule?.DatabaseSync)
      throw new Error("SQLite runtime is unavailable");
    if (!existsSync(sqlitePath))
      throw new Error(`SQLite file not found: ${sqlitePath}`);
    sqliteDb = new sqliteModule.DatabaseSync(sqlitePath);
    storageMode = "sqlite";
    console.log(`Using local SQLite state at ${sqlitePath}.`);
    return;
  }
  try {
    await (
      await getPool()
    ).query(`
      CREATE TABLE IF NOT EXISTS app_state (
        id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
        version BIGINT UNSIGNED NOT NULL,
        payload LONGTEXT NOT NULL,
        updated_at DATETIME(3) NOT NULL,
        CONSTRAINT app_state_singleton CHECK (id = 1)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    return;
  } catch (error) {
    if (!allowSqliteFallback || !existsSync(sqlitePath)) throw error;
    // Load SQLite only when the fallback is actually needed so MySQL deployments
    // remain compatible with server runtimes that do not provide node:sqlite.
    const sqliteModule = await import("node:sqlite").catch(() => null);
    if (!sqliteModule?.DatabaseSync) throw error;
    sqliteDb = new sqliteModule.DatabaseSync(sqlitePath);
    storageMode = "sqlite";
    console.warn(
      `MySQL unavailable (${error.message}); using local SQLite state at ${sqlitePath}.`,
    );
  }
}

async function readState(connection, forUpdate = false) {
  if (storageMode === "sqlite") {
    const row = sqliteDb
      .prepare(
        "SELECT version, payload, updated_at FROM app_state WHERE id = 1",
      )
      .get();
    if (!row) return { version: 0, payload: null, updatedAt: null };
    return {
      version: Number(row.version),
      payload: syncInventoryCustomerRecords(JSON.parse(row.payload)),
      updatedAt: row.updated_at,
    };
  }
  const activeConnection = connection || (await getPool());
  const [rows] = await activeConnection.query(
    `SELECT version, payload, updated_at FROM app_state WHERE id = 1${forUpdate ? " FOR UPDATE" : ""}`,
  );
  const row = rows[0];
  if (!row) return { version: 0, payload: null, updatedAt: null };
  return {
    version: Number(row.version),
    payload: syncInventoryCustomerRecords(JSON.parse(row.payload)),
    updatedAt: row.updated_at,
  };
}

async function writeState(expectedVersion, payload, approvedReplacementEventId = null) {
  if (storageMode === "sqlite") {
    const current = await readState();
    if (current.version !== expectedVersion) return null;
    protectReconciledFundsHistory(current.payload, payload, approvedReplacementEventId);
    assignRecordNumbers(current.payload, payload);
    const nextVersion = current.version + 1;
    const updatedAt = new Date().toISOString();
    const written = sqliteDb
      .prepare(
        "UPDATE app_state SET version = ?, payload = ?, updated_at = ? WHERE id = 1 AND version = ?",
      )
      .run(nextVersion, JSON.stringify(payload), updatedAt, expectedVersion);
    if (Number(written.changes) !== 1) return null;
    return { version: nextVersion, payload, updatedAt };
  }
  const connection = await (await getPool()).getConnection();
  try {
    await connection.beginTransaction();
    const current = await readState(connection, true);
    if (current.version !== expectedVersion) {
      await connection.rollback();
      return null;
    }
    protectReconciledFundsHistory(current.payload, payload, approvedReplacementEventId);
    assignRecordNumbers(current.payload, payload);
    const nextVersion = current.version + 1;
    const updatedAt = new Date();
    if (current.payload === null) {
      await connection.query(
        "INSERT INTO app_state (id, version, payload, updated_at) VALUES (1, ?, ?, ?)",
        [nextVersion, JSON.stringify(payload), updatedAt],
      );
    } else {
      await connection.query(
        "UPDATE app_state SET version = ?, payload = ?, updated_at = ? WHERE id = 1",
        [nextVersion, JSON.stringify(payload), updatedAt],
      );
    }
    await connection.commit();
    return {
      version: nextVersion,
      payload,
      updatedAt: updatedAt.toISOString(),
    };
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}

async function cleanCustomerFiles() {
  if (cleanupRunning) return;
  cleanupRunning = true;
  let connection;
  try {
    if (storageMode === "sqlite") {
      sqliteDb.exec("BEGIN IMMEDIATE");
      try {
        const row = sqliteDb.prepare("SELECT version, payload FROM app_state WHERE id = 1").get();
        if (row) {
          const payload = JSON.parse(row.payload);
          if (cleanCustomerAttachments(payload, uploadsDir)) sqliteDb.prepare("UPDATE app_state SET version = ?, payload = ?, updated_at = ? WHERE id = 1").run(Number(row.version) + 1, JSON.stringify(payload), new Date().toISOString());
        }
        sqliteDb.exec("COMMIT");
      } catch (error) { sqliteDb.exec("ROLLBACK"); throw error; }
    } else {
      connection = await (await getPool()).getConnection();
      await connection.beginTransaction();
      const state = await readState(connection, true);
      if (state.payload && cleanCustomerAttachments(state.payload, uploadsDir)) {
        await connection.query("UPDATE app_state SET version = ?, payload = ?, updated_at = ? WHERE id = 1", [state.version + 1, JSON.stringify(state.payload), new Date()]);
      }
      await connection.commit();
    }
  } catch {
    if (connection) await connection.rollback().catch(() => {});
    // Pending tasks stay durable even if persisting their completion fails.
  } finally {
    connection?.release();
    cleanupRunning = false;
  }
}

const send = (res, status, body) => {
  const json = JSON.stringify(body);
  // currentSession() may set a renewal cookie before the route serializes its body.
  // Preserve headers already queued on the response so writeHead() cannot drop it.
  res.writeHead(status, {
    ...res.getHeaders(),
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
  });
  res.end(json);
};

const sendWithHeaders = (res, status, body, headers = {}) => {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    ...res.getHeaders(),
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...headers,
  });
  res.end(json);
};

const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".txt": "text/plain; charset=utf-8",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

const allowedUploadExtensions = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".txt",
]);
function isAllowedUpload(name, mime) {
  const extension = extname(String(name || "")).toLowerCase();
  return allowedUploadExtensions.has(extension);
}
function uploadFilePath(filename) {
  const decoded = decodeURIComponent(filename);
  const filePath = resolve(uploadsDir, decoded);
  return filePath.startsWith(`${uploadsDir}${sep}`) ? filePath : null;
}
function attachmentPermission(payload, userId, attachmentId) {
  if (Object.values(payload.funds?.costPaymentReviews || {}).some(review => review.verificationAttachments?.some(file => file.id === attachmentId))) return permits(payload, userId, 'fundsReconcile') || permits(payload, userId, 'costPaymentStatistics');
  if (Object.values(payload.funds?.receiptReviews || {}).some(review => review.verificationAttachments?.some(file => file.id === attachmentId))) return permits(payload, userId, 'fundsReconcile') || permits(payload, userId, 'payment');
  const nativeInvoices = payload.inventory?.invoiceRegistry?.model?.invoices.filter(item => item.attachments?.some(file => file.id === attachmentId)) || [];
  if (nativeInvoices.some(item => canReadAllocatedInvoice(payload.inventory, item.id, key => permits(payload, userId, key), payload))) return true;
  if (payload.inventory?.invoiceRegistry?.audit?.some(event => [event.before, event.snapshot].some(snapshot => snapshot?.invoice?.attachments?.some(file => file.id === attachmentId)) && canReadInvoiceHistory(payload.inventory, event, key => permits(payload, userId, key), payload))) return true;
  if (payload.inventory?.invoiceEntries?.some(item => item.attachments?.some(file => file.id === attachmentId))) return permits(payload, userId, 'invoiceLedgerView');
  if (payload.inventory?.financeApprovals?.some(item => [...(item.data.attachments || []), ...(item.payment?.attachments || [])].some(file => file.id === attachmentId))) return permits(payload, userId, 'financeApprovalView');
  const supplierPayment = payload?.inventory?.documents?.some(document =>
    document.supplierPayments?.some(payment => payment.attachments?.some(file => file.id === attachmentId)),
  );
  if (supplierPayment) return permits(payload, userId, 'inventory') && permits(payload, userId, 'inventoryCost');
  const supplierRefund = payload?.inventory?.refunds?.some(refund =>
    refund.supplierId && refund.attachments?.some(file => file.id === attachmentId),
  );
  if (supplierRefund) return permits(payload, userId, 'inventory') && permits(payload, userId, 'inventoryCost');
  const customerRefund = payload?.inventory?.refunds?.some(refund => !refund.supplierId && refund.attachments?.some(file => file.id === attachmentId));
  if (customerRefund) return permits(payload, userId, 'customerRefunds') || permits(payload, userId, 'inventory') && permits(payload, userId, 'inventorySalePrice') && permits(payload, userId, 'clients');
  const collections = [
    ["customerInfos", ["info", "infoCreate", "infoEdit", "infoDelete"]],
    ["records", ["fee", "feeCreate", "feeEdit", "feeDelete"]],
    [
      "payments",
      [
        "payment",
        "paymentCreate",
        "paymentEdit",
        "paymentDelete",
        "feePayment",
      ],
    ],
    ["costs", ["cost", "costCreate", "costEdit", "costDelete", "costPaymentStatistics", "costPaymentCreate", "costPaymentEdit", "costPaymentDelete"]],
    [
      "dailyExpenses",
      [
        "dailyExpenses",
        "dailyExpenseCreate",
        "dailyExpenseEdit",
        "dailyExpenseDelete",
        "dailyExpensePay",
      ],
    ],
  ];
  for (const [key, permissions] of collections) {
    const item = (payload?.[key] || []).find((record) =>
      [...(record.attachments || []), ...(['costs', 'dailyExpenses'].includes(key) ? (record.paymentRecords || []).flatMap(payment => payment.attachments || []) : [])].some(
        (attachment) => attachment.id === attachmentId,
      ),
    );
    if (item) return hasAnyPermission(payload, userId, permissions);
  }
  return false;
}

async function serveUpload(req, res, pathname) {
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    send(res, 405, { error: "Method not allowed" });
    return;
  }
  let filename;
  try {
    filename = decodeURIComponent(pathname.slice("/uploads/".length));
  } catch {
    send(res, 400, { error: "Invalid URL" });
    return;
  }
  const filePath = uploadFilePath(filename);
  const state = await readState();
  const pending = pendingUploads.get(filename);
  if (
    !attachmentPermission(state.payload, session.userId, filename) &&
    pending?.userId !== session.userId
  ) {
    send(res, 403, { error: "Forbidden" });
    return;
  }
  if (!filePath || basename(filePath) !== filename || !existsSync(filePath)) {
    send(res, 404, { error: "File not found" });
    return;
  }
  try {
    const body = readFileSync(filePath);
    res.writeHead(200, {
      ...res.getHeaders(),
      "content-type":
        contentTypes[extname(filePath).toLowerCase()] ||
        "application/octet-stream",
      "content-disposition": "inline",
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
    });
    if (req.method === "HEAD") res.end();
    else res.end(body);
  } catch {
    send(res, 404, { error: "File not found" });
  }
}

function requestPath(req) {
  try {
    return new URL(req.url || "/", `http://${req.headers.host || "localhost"}`)
      .pathname;
  } catch {
    return "/";
  }
}

function serveStatic(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    send(res, 405, { error: "Method not allowed" });
    return;
  }
  const pathname = requestPath(req);
  let relativePath;
  try {
    relativePath = decodeURIComponent(
      pathname === "/" ? "/index.html" : pathname,
    );
  } catch {
    send(res, 400, { error: "Invalid URL" });
    return;
  }
  let filePath = resolve(distDir, `.${relativePath}`);
  const isInsideDist =
    filePath === distDir || filePath.startsWith(`${distDir}${sep}`);
  if (!isInsideDist || !existsSync(filePath))
    filePath = resolve(distDir, "index.html");
  try {
    const body = readFileSync(filePath);
    res.writeHead(200, {
      ...res.getHeaders(),
      "content-type":
        contentTypes[extname(filePath).toLowerCase()] ||
        "application/octet-stream",
      "cache-control":
        extname(filePath) === ".html"
          ? "no-cache"
          : "public, max-age=31536000, immutable",
    });
    if (req.method === "HEAD") res.end();
    else res.end(body);
  } catch {
    send(res, 404, { error: "Not found" });
  }
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolveBody, reject) => {
    const declaredLength = Number(req.headers["content-length"] || 0);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      reject(new Error("PAYLOAD_TOO_LARGE"));
      return;
    }
    let raw = "";
    let rejected = false;
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      if (rejected) return;
      raw += chunk;
      if (Buffer.byteLength(raw) > maxBytes) {
        rejected = true;
        reject(new Error("PAYLOAD_TOO_LARGE"));
      }
    });
    req.on("end", () => {
      if (rejected) return;
      try {
        resolveBody(JSON.parse(raw || "{}"));
      } catch {
        reject(new Error("INVALID_JSON"));
      }
    });
    req.on("error", reject);
  });
}

async function runScheduledEmail() {
  try {
    const state = await readState();
    if (
      !state.payload ||
      !isScheduleDue(state.payload.emailSchedule, new Date())
    )
      return;
    const schedule = state.payload.emailSchedule;
    const now = new Date();
    const recipients = normalizeRecipients(schedule.recipients);
    await sendReminderEmail(state.payload, recipients, now, "scheduled");
    const nextPayload = {
      ...state.payload,
      emailSchedule: {
        ...schedule,
        recipients,
        lastAutoSentAt: now.toISOString(),
        lastSentAt: now.toISOString(),
        lastError: undefined,
      },
    };
    if (!(await writeState(state.version, nextPayload)))
      console.warn(
        "Scheduled email sent, but state version changed before last-send timestamp could be saved.",
      );
    else
      console.log(
        `Scheduled reminder email sent to ${recipients.length} recipient(s).`,
      );
  } catch (error) {
    if (error?.message === "SMTP_NOT_CONFIGURED") return;
    console.error("Scheduled reminder email failed:", error?.message || error);
  }
}

const server = createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
      "access-control-allow-headers": "content-type, if-match, authorization",
    });
    res.end();
    return;
  }
  const pathname = requestPath(req);
  if (pathname === "/api/auth/login" && req.method === "POST") {
    readJsonBody(req)
      .then(async (body) => {
        try {
          const state = await readState();
          const identifier = String(body.identifier || "")
            .trim()
            .toLowerCase()
            .replace(/\s+/g, "");
          const password = String(body.password || "");
          const user = (state.payload?.users || []).find((item) =>
            [item.username, item.email, item.phone].some(
              (value) =>
                String(value || "")
                  .trim()
                  .toLowerCase()
                  .replace(/\s+/g, "") === identifier,
            ),
          );
          const credential = user?.passwordHash || user?.password || "";
          if (
            !user ||
            user.status === "停用" ||
            !verifyPassword(password, credential)
          ) {
            send(res, 401, { error: "Invalid credentials" });
            return;
          }
          if (!user.passwordHash) {
            const payload = {
              ...state.payload,
              users: state.payload.users.map((item) =>
                item.id === user.id
                  ? {
                      ...item,
                      passwordHash: passwordHash(password),
                      password: undefined,
                    }
                  : item,
              ),
            };
            const saved = await writeState(state.version, payload);
            if (saved)
              Object.assign(
                user,
                saved.payload.users.find((item) => item.id === user.id),
              );
          }
          const token = randomUUID();
          sessions.set(token, { userId: user.id, lastActivity: Date.now() });
          sendWithHeaders(
            res,
            200,
            { user: publicUser(user) },
            { "set-cookie": sessionCookie(token) },
          );
        } catch (error) {
          console.error("Login failed:", error?.message || error);
          send(res, 500, { error: "Login unavailable" });
        }
      })
      .catch(() => send(res, 400, { error: "Invalid login payload" }));
    return;
  }
  if (pathname === "/api/auth/logout" && req.method === "POST") {
    const session = currentSession(req);
    if (session) sessions.delete(session.token);
    sendWithHeaders(res, 204, null, { "set-cookie": sessionCookie("", 0) });
    return;
  }
  if (pathname === "/api/auth/me" && req.method === "GET") {
    const session = currentSession(req, res);
    if (!session) {
      sendUnauthorized(res);
      return;
    }
    readState()
      .then((state) => {
        const { user } = permissionSet(state.payload, session.userId);
        if (!user || user.status === "停用") {
          sessions.delete(session.token);
          sendUnauthorized(res);
          return;
        }
        send(res, 200, { user: publicUser(user) });
      })
      .catch(() => send(res, 503, { error: "Database unavailable" }));
    return;
  }
  if (pathname === "/api/auth/password" && req.method === "POST") {
    const session = currentSession(req, res);
    if (!session) {
      sendUnauthorized(res);
      return;
    }
    readJsonBody(req)
      .then(async (body) => {
        try {
          const password = String(body.password || "");
          if (!validPassword(password)) {
            send(res, 400, { error: "INVALID_PASSWORD" });
            return;
          }
          const state = await readState();
          const { user } = permissionSet(state.payload, session.userId);
          if (!user) {
            sendUnauthorized(res);
            return;
          }
          const payload = {
            ...state.payload,
            users: state.payload.users.map((item) =>
              item.id === user.id
                ? {
                    ...item,
                    passwordHash: passwordHash(password),
                    password: undefined,
                    mustChangePassword: false,
                  }
                : item,
            ),
          };
          const saved = await writeState(state.version, payload);
          if (!saved) {
            send(res, 409, { error: "State conflict" });
            return;
          }
          send(res, 200, {
            user: publicUser(
              saved.payload.users.find((item) => item.id === user.id),
            ),
          });
        } catch (error) {
          send(res, error?.message === "FORBIDDEN" ? 403 : 400, {
            error: "Password update failed",
          });
        }
      })
      .catch(() => send(res, 400, { error: "Invalid password payload" }));
    return;
  }
  const resetPasswordMatch = pathname.match(
    /^\/api\/users\/([^/]+)\/reset-password$/,
  );
  if (resetPasswordMatch && req.method === "POST") {
    const session = currentSession(req, res);
    if (!session) {
      sendUnauthorized(res);
      return;
    }
    readJsonBody(req)
      .then(async (body) => {
        try {
          const password = String(body.password || "");
          if (!validPassword(password)) {
            send(res, 400, { error: "INVALID_PASSWORD" });
            return;
          }
          const state = await readState();
          requireAnyPermission(state.payload, session.userId, ["users"]);
          const userId = decodeURIComponent(resetPasswordMatch[1]);
          if (!state.payload.users.some((item) => item.id === userId)) {
            send(res, 404, { error: "User not found" });
            return;
          }
          const payload = {
            ...state.payload,
            users: state.payload.users.map((item) =>
              item.id === userId
                ? {
                    ...item,
                    passwordHash: passwordHash(password),
                    password: undefined,
                    mustChangePassword: true,
                  }
                : item,
            ),
          };
          const saved = await writeState(state.version, payload);
          if (!saved) {
            send(res, 409, { error: "State conflict" });
            return;
          }
          send(res, 200, {
            user: publicUser(
              saved.payload.users.find((item) => item.id === userId),
            ),
          });
        } catch (error) {
          send(res, error?.message === "FORBIDDEN" ? 403 : 400, {
            error: "Password reset failed",
          });
        }
      })
      .catch(() => send(res, 400, { error: "Invalid password payload" }));
    return;
  }
  if (pathname.startsWith("/uploads/")) {
    void serveUpload(req, res, pathname).catch((error) => {
      console.error("Upload read failed:", error?.message || error);
      send(res, 500, { error: "File read failed" });
    });
    return;
  }
  if (pathname === "/api/uploads" && req.method === "POST") {
    const session = currentSession(req, res);
    if (!session) {
      sendUnauthorized(res);
      return;
    }
    readJsonBody(req, maxUploadBodyBytes)
      .then((body) => {
        try {
          const name = basename(String(body.name || "附件"));
          const mime = String(body.mime || "").toLowerCase();
          const dataUrl = String(body.dataUrl || "");
          const match = dataUrl.match(/^data:[^;,]+;base64,([\s\S]+)$/);
          if (!name || !match || !isAllowedUpload(name, mime)) {
            send(res, 400, { error: "Unsupported file type" });
            return;
          }
          const buffer = Buffer.from(match[1], "base64");
          if (!buffer.length || buffer.length > maxUploadFileBytes) {
            send(res, 413, { error: "File too large" });
            return;
          }
          const extension = extname(name).toLowerCase();
          const filename = `upload-${randomUUID()}${extension}`;
          writeFileSync(resolve(uploadsDir, filename), buffer, { flag: "wx" });
          pendingUploads.set(filename, {
            userId: session.userId,
            expiresAt: Date.now() + SESSION_IDLE_TIMEOUT_MS,
          });
          send(res, 201, {
            attachment: {
              id: filename,
              name,
              mime:
                contentTypes[extension] || mime || "application/octet-stream",
              size: buffer.length,
              url: `/uploads/${encodeURIComponent(filename)}`,
            },
          });
        } catch (error) {
          console.error("Upload failed:", error?.message || error);
          send(res, 400, { error: "File upload failed" });
        }
      })
      .catch((error) =>
        send(res, error?.message === "PAYLOAD_TOO_LARGE" ? 413 : 400, {
          error:
            error?.message === "PAYLOAD_TOO_LARGE"
              ? "Request too large"
              : "Invalid upload",
        }),
      );
    return;
  }
  if (pathname.startsWith("/api/uploads/") && req.method === "DELETE") {
    const session = currentSession(req, res);
    if (!session) {
      sendUnauthorized(res);
      return;
    }
    let filename;
    try {
      filename = decodeURIComponent(pathname.slice("/api/uploads/".length));
    } catch {
      send(res, 400, { error: "Invalid URL" });
      return;
    }
    const filePath = uploadFilePath(filename);
    if (!filePath || basename(filePath) !== filename) {
      send(res, 400, { error: "Invalid file path" });
      return;
    }
    readState()
      .then((state) => {
        const pending = pendingUploads.get(filename);
        if (
          !attachmentPermission(state.payload, session.userId, filename) &&
          pending?.userId !== session.userId
        ) {
          send(res, 403, { error: "Forbidden" });
          return;
        }
        try {
          if ([...Object.values(state.payload.funds?.receiptReviews || {}), ...Object.values(state.payload.funds?.costPaymentReviews || {})].some(review => review.verificationAttachments?.some(file => file.id === filename))) {
            send(res, 409, { error: '核实凭证正在使用，不能删除' });
            return;
          }
          if ((state.payload.costs || []).some(cost => cost.paymentRecords?.some(payment => payment.attachments?.some(file => file.id === filename)))) {
            send(res, 409, { error: '付款凭证正在使用，不能删除' });
            return;
          }
          if (existsSync(filePath)) unlinkSync(filePath);
          pendingUploads.delete(filename);
          send(res, 204, null);
        } catch {
          send(res, 500, { error: "File delete failed" });
        }
      })
      .catch(() => send(res, 503, { error: "Database unavailable" }));
    return;
  }
  if (pathname === "/api/email/status" && req.method === "GET") {
    const session = currentSession(req, res);
    if (!session) {
      sendUnauthorized(res);
      return;
    }
    send(res, 200, {
      configured: Boolean(
        smtpConfig.host &&
          smtpConfig.user &&
          smtpConfig.password &&
          smtpConfig.from,
      ),
      provider:
        smtpConfig.host === "smtp.qiye.aliyun.com"
          ? "aliyun-enterprise"
          : "custom",
      from: smtpConfig.from || null,
    });
    return;
  }
  if (pathname === "/api/email/test" && req.method === "POST") {
    const session = currentSession(req, res);
    if (!session) {
      sendUnauthorized(res);
      return;
    }
    const clientAddress = req.socket.remoteAddress || "unknown";
    const nowMs = Date.now();
    const recentAttempts = (emailTestAttempts.get(clientAddress) || []).filter(
      (timestamp) => nowMs - timestamp < 10 * 60 * 1000,
    );
    if (recentAttempts.length >= 5) {
      send(res, 429, { error: "测试发送次数过多，请10分钟后再试" });
      return;
    }
    recentAttempts.push(nowMs);
    emailTestAttempts.set(clientAddress, recentAttempts);
    readJsonBody(req)
      .then(async (body) => {
        try {
          const state = await readState();
          requireAnyPermission(state.payload, session.userId, ["users"]);
          const recipients = normalizeRecipients(body.recipients);
          const result = await sendReminderEmail(
            state.payload || {},
            recipients,
            new Date(),
            "test",
          );
          if (state.payload) {
            const nextPayload = {
              ...state.payload,
              emailSchedule: {
                ...state.payload.emailSchedule,
                recipients,
                lastTestAt: new Date().toISOString(),
                lastError: undefined,
              },
            };
            await writeState(state.version, nextPayload);
          }
          send(res, 200, { sent: true, recipients, ...result });
        } catch (error) {
          const code = error?.message;
          const status =
            code === "SMTP_NOT_CONFIGURED"
              ? 503
              : code === "INVALID_RECIPIENTS"
                ? 400
                : code === "FORBIDDEN"
                  ? 403
                  : 502;
          const messages = {
            SMTP_NOT_CONFIGURED:
              "SMTP尚未配置，请联系管理员补充企业邮箱SMTP信息",
            INVALID_RECIPIENTS: "收件邮箱格式不正确",
          };
          send(res, status, { error: messages[code] || "邮件发送失败" });
        }
      })
      .catch((error) =>
        send(res, error?.message === "PAYLOAD_TOO_LARGE" ? 413 : 400, {
          error:
            error?.message === "PAYLOAD_TOO_LARGE"
              ? "Request too large"
              : "Invalid JSON",
        }),
      );
    return;
  }
  const companyInfoPasswordMatch = pathname.match(/^\/api\/company-info\/([^/]+)\/password$/);
  if (companyInfoPasswordMatch && req.method === "GET") {
    const session = currentSession(req, res);
    if (!session) { sendUnauthorized(res); return; }
    try {
      const state = await readState();
      requireAnyPermission(state.payload, session.userId, ["companyInfoViewPassword"]);
      const entry = (state.payload?.companyInfoEntries || []).find((item) => String(item.id) === decodeURIComponent(companyInfoPasswordMatch[1]));
      if (!entry) { send(res, 404, { error: "Company information not found" }); return; }
      const auditLogs = [{ id: `log-${Date.now()}-${randomUUID().slice(0, 6)}`, userId: session.userId, username: session.username || session.name, action: "security", entity: "公司信息密码", entityId: entry.id, summary: `查看公司信息密码：${entry.name}`, createdAt: new Date().toISOString() }, ...(state.payload.auditLogs || [])].slice(0, 1000);
      const saved = await writeState(state.version, { ...state.payload, auditLogs });
      if (!saved) { send(res, 409, { error: "State conflict" }); return; }
      send(res, 200, { password: decryptCompanyInfoPassword(entry.password) });
    } catch (error) { send(res, error?.message === "FORBIDDEN" ? 403 : 400, { error: error?.message === "FORBIDDEN" ? "Forbidden" : "Unable to reveal password" }); }
    return;
  }
  const customerDeleteMatch = pathname.match(/^\/api\/clients\/([^/]+)\/delete$/);
  if (customerDeleteMatch) {
    const session = currentSession(req, res);
    if (!session) { sendUnauthorized(res); return; }
    if (req.method !== "POST") { send(res, 405, { error: "Method not allowed" }); return; }
    try {
      const command = await readJsonBody(req, STATE_MAX_BYTES);
      const state = await readState();
      const executed = deleteCustomer(state, session.userId, decodeURIComponent(customerDeleteMatch[1]), command, requireAnyPermission);
      const saved = executed.replay ? state : await writeState(state.version, executed.payload);
      if (!saved) { send(res, 409, { error: "数据已更新，请刷新后重试" }); return; }
      await cleanCustomerFiles();
      const latest = await readState();
      send(res, 200, { ...latest, payload: publicPayload(latest.payload, session.userId), replay: Boolean(executed.replay), result: { ...executed.result, cleanupPending: customerCleanupPending(latest.payload, command.operationId) } });
    } catch (error) {
      if (error.message === "INVALID_JSON" || error instanceof URIError) { send(res, 400, { error: "删除请求无效" }); return; }
      if (error.message === "PAYLOAD_TOO_LARGE") { send(res, 413, { error: "删除请求过大" }); return; }
      send(res, error.message === "FORBIDDEN" ? 403 : error.status || 503, { error: error.message === "FORBIDDEN" ? "没有删除客户及关联记录的权限" : error.status ? error.message : "客户删除保存失败，请重试" });
    }
    return;
  }
  if (pathname === '/api/payroll' || pathname === '/api/payroll/commands') {
    const session = currentSession(req, res);
    if (!session) { sendUnauthorized(res); return; }
    try {
      if (pathname === '/api/payroll' && req.method === 'GET') {
        const state = await readState();
        send(res, 200, payrollView(state.payload, session.userId));
      } else if (pathname === '/api/payroll/commands' && req.method === 'POST') {
        const command = await readJsonBody(req, STATE_MAX_BYTES);
        let saved = false;
        for (let attempt = 0; attempt < 20; attempt++) {
          const state = await readState();
          const executed = payrollFundsCommand(state.payload, session.userId, command);
          if (await writeState(state.version, executed.payload)) {
            send(res, 200, { result: executed.result, ...(executed.replay ? { replay: true } : {}) }); saved = true; break;
          }
        }
        if (!saved) send(res, 409, { error: '数据繁忙，请重试' });
      } else send(res, 405, { error: 'Method not allowed' });
    } catch (error) {
      send(res, error.status || 400, { error: error.message === 'FORBIDDEN' ? '没有工资操作权限' : error.message });
    }
    return;
  }
  if (pathname === '/api/customer-invoice-suppliers') {
    const session = currentSession(req, res);
    if (!session) { sendUnauthorized(res); return; }
    if (req.method !== 'GET') { send(res, 405, { error: 'Method not allowed' }); return; }
    try {
      const state = await readState();
      requireAnyPermission(state.payload, session.userId, ['clients']);
      requireAnyPermission(state.payload, session.userId, ['cost']);
      send(res, 200, (state.payload.supplierEntities || []).map(item => ({ id: item.id, name: item.name, archived: Boolean(item.archived) })));
    } catch (error) {
      send(res, error.message === 'FORBIDDEN' ? 403 : 400, { error: error.message });
    }
    return;
  }
  if (pathname === "/api/inventory" || pathname === "/api/inventory/commands" || pathname === '/api/customer-refunds' || pathname === '/api/finance-approvals' || pathname === '/api/daily-expense-payment') {
    const session = currentSession(req, res);
    if (!session) { sendUnauthorized(res); return; }
    try {
      if (pathname === '/api/daily-expense-payment' && req.method === 'GET') {
        const state = await readState();
        send(res, 200, dailyExpensePaymentView(state.payload, session.userId, new URL(req.url, 'http://localhost').searchParams.get('id'), permits));
      } else if (pathname === '/api/finance-approvals' && req.method === 'GET') {
        const state = await readState();
        send(res, 200, financeApprovalView(state.payload, session.userId, permits));
      } else if (pathname === '/api/customer-refunds' && req.method === 'GET') {
        const state = await readState();
        send(res, 200, customerRefundView(state.payload, session.userId));
      } else if (pathname === "/api/inventory" && req.method === "GET") {
        const state = await readState();
        send(res, 200, inventoryView(state.payload, session.userId));
      } else if (pathname.endsWith("/commands") && req.method === "POST") {
        const command = await readJsonBody(req, STATE_MAX_BYTES);
        let saved = false;
        for (let attempt = 0; attempt < 20; attempt++) {
          const state = await readState();
          const executed = inventoryFundsCommand(state.payload, session.userId, command);
          const paymentAttachments = ['invoice.allocate', 'invoice.updateAllocated'].includes(command.type) ? executed.result.invoice.attachments || [] : command.type === 'invoice.add' ? executed.result.attachments || [] : executed.result.history && executed.result.type
            ? (command.type === 'approval.pay' ? executed.result.payment?.attachments : executed.result.data?.attachments) || []
            : ['supplierPayment.add', 'supplierPayment.attach'].includes(command.type)
              ? executed.result.supplierPayments?.find(payment => payment.id === (command.type === 'supplierPayment.add' ? command.operationId : command.data.paymentId))?.attachments || [] : ['supplierRefund.save', 'refund.save', 'refund.edit', 'dailyExpense.pay', 'dailyExpense.save'].includes(command.type) ? executed.result.attachments || [] : [];
          if (paymentAttachments.length && !executed.replay) {
            for (const attachment of paymentAttachments) {
              const pending = pendingUploads.get(attachment.id);
              if (!existsSync(uploadFilePath(attachment.id)) || !((pending?.userId === session.userId && pending.expiresAt > Date.now()) || attachmentPermission(state.payload, session.userId, attachment.id))) throw new Error('附件不存在或无权使用，请重新上传');
            }
          }
          if (executed.replay || await writeState(state.version, executed.payload)) {
            for (const attachment of paymentAttachments) pendingUploads.delete(attachment.id);
            send(res, 200, { result: redactInventory(executed.result, executed.payload, session.userId), replay: Boolean(executed.replay), approvalRequested: executed.result.type && ['supplierPayment.add', 'refund.save', 'dailyExpense.pay'].includes(command.type) && Boolean(executed.payload.inventory?.financeWorkflow?.enabled) });
            saved = true;
            break;
          }
        }
        if (!saved) send(res, 409, { error: "数据繁忙，请重试" });
      } else send(res, 405, { error: "Method not allowed" });
    } catch (error) {
      send(res, error.message === "FORBIDDEN" ? 403 : 400, { error: error.message });
    }
    return;
  }
  if (pathname === '/api/funds/accounts' || pathname === '/api/funds/history' || pathname === '/api/funds/ledger' || pathname === '/api/funds/transfers' || pathname === '/api/funds/commands') {
    const session = currentSession(req, res);
    if (!session) { sendUnauthorized(res); return; }
    try {
      if (pathname === '/api/funds/transfers' && req.method === 'GET') {
        const state = await readState();
        send(res, 200, fundsTransfersView(state.payload, session.userId));
      } else if (pathname === '/api/funds/ledger' && req.method === 'GET') {
        const state = await readState();
        const query = Object.fromEntries(new URL(req.url, 'http://localhost').searchParams);
        send(res, 200, fundsLedgerView(state.payload, session.userId, query, query.export === 'true' ? 'export' : 'view'));
      } else if (pathname === '/api/funds/history' && req.method === 'GET') {
        const state = await readState();
        send(res, 200, fundsHistoryView(state.payload, session.userId));
      } else if (pathname === '/api/funds/accounts' && req.method === 'GET') {
        const state = await readState();
        send(res, 200, fundsAccountsView(state.payload, session.userId));
      } else if (pathname === '/api/funds/commands' && req.method === 'POST') {
        const command = await readJsonBody(req, STATE_MAX_BYTES);
        for (let attempt = 0; attempt < 20; attempt++) {
          const state = await readState();
          const executed = typeof command?.type === 'string' && command.type.startsWith('correction.')
            ? supplierPaymentCorrection(state.payload, session.userId, command)
            : command?.type === 'funds.reconcile'
            ? reconcileFundsHistory(state.payload, session.userId, command)
            : command?.type === 'funds.reconcile.revoke'
            ? revokeFundsReconciliation(state.payload, session.userId, command)
            : command?.type === 'funds.receipt.reject'
            ? rejectCustomerReceipt(state.payload, session.userId, command)
            : command?.type === 'funds.receipt.delete'
            ? deleteRejectedCustomerReceipt(state.payload, session.userId, command)
            : command?.type === 'funds.cost.reject'
            ? rejectCostPayment(state.payload, session.userId, command)
            : command?.type === 'funds.payment.reject'
            ? rejectSubmittedPayment(state.payload, session.userId, command)
            : command?.type === 'funds.payment.delete'
            ? deleteRejectedPayment(state.payload, session.userId, command)
            : command?.type === 'funds.event.reallocate'
            ? reallocateFundsEvent(state.payload, session.userId, command)
            : command?.type === 'funds.transfer.correct'
            ? correctFundsTransfer(state.payload, session.userId, command)
            : command?.type === 'funds.transfer'
            ? transferFunds(state.payload, session.userId, command)
            : saveFundsAccount(state.payload, session.userId, command);
          if (!executed.replay && command.type === 'funds.reconcile') {
            for (const attachment of command.verificationAttachments || []) {
              const pending = pendingUploads.get(attachment.id);
              if (!existsSync(uploadFilePath(attachment.id)) || !((pending?.userId === session.userId && pending.expiresAt > Date.now()) || attachmentPermission(state.payload, session.userId, attachment.id))) throw new Error('核实附件不存在或无权使用，请重新上传');
            }
          }
          if (executed.replay || await writeState(state.version, executed.payload, command.type === 'correction.execute' ? executed.result.eventId : null)) {
            for (const attachment of command.verificationAttachments || []) pendingUploads.delete(attachment.id);
            send(res, 200, { result: executed.result, replay: executed.replay });
            return;
          }
        }
        send(res, 409, { error: '数据正在更新，请重试' });
      } else send(res, 405, { error: 'Method not allowed' });
    } catch (error) { send(res, error.status || 400, { error: error.message }); }
    return;
  }
  if (pathname === '/api/customer-receipts' && req.method === 'POST') {
    const session = currentSession(req, res);
    if (!session) { sendUnauthorized(res); return; }
    try {
      const command = await readJsonBody(req, STATE_MAX_BYTES);
      for (let attempt = 0; attempt < 20; attempt++) {
        const state = await readState();
        const alreadyPosted = state.payload.funds?.events?.some(event => event.sourceType === 'customerReceipt' && event.sourceId === `payment:${command?.payment?.id}`);
        const executed = alreadyPosted && !receiptReviewView(state.payload, command?.payment?.id)
          ? receiveCustomerPaymentWithFunds(state.payload, session.userId, command, requireAnyPermission)
          : submitCustomerReceiptForReview(state.payload, session.userId, command, requireAnyPermission);
        if (!executed.replay) {
          for (const attachment of command.payment.attachments) {
            const pending = pendingUploads.get(attachment.id);
            if (!existsSync(uploadFilePath(attachment.id)) || !((pending?.userId === session.userId && pending.expiresAt > Date.now()) || attachmentPermission(state.payload, session.userId, attachment.id))) throw new Error('附件不存在或无权使用，请重新上传');
          }
        }
        if (executed.replay || await writeState(state.version, executed.payload)) {
          for (const attachment of command.payment.attachments) pendingUploads.delete(attachment.id);
          send(res, 200, { version: state.version + (executed.replay ? 0 : 1), payload: publicPayload(executed.payload, session.userId), payment: executed.payment, replay: Boolean(executed.replay) });
          return;
        }
      }
      send(res, 409, { error: '数据正在更新，请重试' });
    } catch (error) { send(res, error.message === 'FORBIDDEN' ? 403 : error.status || 400, { error: error.message === 'FORBIDDEN' ? '没有登记回款权限' : error.message }); }
    return;
  }
  if (pathname === "/api/cost-payments" && req.method === "POST") {
    const session = currentSession(req, res);
    if (!session) { sendUnauthorized(res); return; }
    try {
      const command = await readJsonBody(req, STATE_MAX_BYTES);
      for (let attempt = 0; attempt < 20; attempt++) {
        const state = await readState();
        const executed = command.cost
          ? savePaidCostForReview(state.payload, session.userId, command, requireAnyPermission, normalizeIncomingPayload)
          : submitCostPaymentForReview(state.payload, session.userId, command, requireAnyPermission);
        if (!executed.replay) {
          for (const attachment of command.attachments || []) {
            const pending = pendingUploads.get(attachment.id);
            if (!existsSync(uploadFilePath(attachment.id)) || !((pending?.userId === session.userId && pending.expiresAt > Date.now()) || attachmentPermission(state.payload, session.userId, attachment.id))) throw new Error('附件不存在或无权使用，请重新上传');
          }
        }
        if (executed.replay || await writeState(state.version, executed.payload)) {
          for (const attachment of command.attachments || []) pendingUploads.delete(attachment.id);
          send(res, 200, { version: state.version + (executed.replay ? 0 : 1), payload: publicPayload(executed.payload, session.userId), costs: executed.costs, replay: Boolean(executed.replay) });
          return;
        }
      }
      send(res, 409, { error: '数据正在更新，请重试' });
    } catch (error) { send(res, error.message === 'FORBIDDEN' ? 403 : error.status || 400, { error: error.message === 'FORBIDDEN' ? '没有对应的成本付款操作权限' : error.message }); }
    return;
  }
  if (pathname === "/api/state" && req.method === "GET") {
    const session = currentSession(req, res);
    if (!session) {
      sendUnauthorized(res);
      return;
    }
    readState()
      .then((state) => {
        if (!permissionSet(state.payload, session.userId).user) {
          sessions.delete(session.token);
          sendUnauthorized(res);
          return;
        }
        send(res, 200, { ...state, payload: publicPayload(state.payload, session.userId) });
      })
      .catch((error) => {
        console.error("MySQL read failed:", error.message);
        send(res, 503, { error: "Database unavailable" });
      });
    return;
  }
  const moduleMatch = pathname.match(/^\/api\/state\/([A-Za-z][A-Za-z0-9_]*)$/);
  if (moduleMatch && req.method === "PUT") {
    const session = currentSession(req, res);
    if (!session) { sendUnauthorized(res); return; }
    const moduleKey = moduleMatch[1];
    const allowedModules = new Set(["clients", "records", "payments", "costs", "dailyExpenses", "companyInfoEntries", "customerInfos", "permissionGroups", "users"]);
    if (!allowedModules.has(moduleKey)) { send(res, 404, { error: "Unsupported module" }); return; }
    readJsonBody(req, STATE_MAX_BYTES).then(async (body) => {
      try {
        const expectedVersion = Number(String(req.headers["if-match"] || "").replace(/^"|"$/g, ""));
        if (!Number.isInteger(expectedVersion) || !Array.isArray(body.items)) { send(res, 400, { error: "Invalid module payload" }); return; }
        const current = await readState();
        if (current.version !== expectedVersion) { send(res, 409, { error: "State conflict", ...current, payload: publicPayload(current.payload, session.userId) }); return; }
        const nextPayload = { ...current.payload, [moduleKey]: body.items };
        const normalized = normalizeIncomingPayload(current.payload, nextPayload, session.userId);
        const saved = await writeState(expectedVersion, normalized);
        if (!saved) { send(res, 409, { error: "State conflict" }); return; }
        send(res, 200, { version: saved.version, updatedAt: saved.updatedAt, module: moduleKey, items: publicPayload(saved.payload, session.userId)[moduleKey] });
      } catch (error) { send(res, error?.message === "FORBIDDEN" ? 403 : error.status || 400, { error: error?.message || "Invalid module payload" }); }
    }).catch(() => send(res, 400, { error: "Invalid JSON" }));
    return;
  }
  if (pathname === "/api/state" && req.method !== "PUT") {
    send(res, 405, { error: "Method not allowed" });
    return;
  }
  if (pathname !== "/api/state") {
    serveStatic(req, res);
    return;
  }
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  readJsonBody(req, STATE_MAX_BYTES)
    .then((body) => {
      (async () => {
        try {
          // Accept both the application's numeric header and the quoted ETag form
          // produced by standards-compliant HTTP clients.
          const expectedVersion = Number(
            String(req.headers["if-match"] || "")
              .trim()
              .replace(/^"|"$/g, ""),
          );
          if (
            !Number.isInteger(expectedVersion) ||
            !body.payload ||
            typeof body.payload !== "object"
          ) {
            send(res, 400, { error: "Invalid state payload" });
            return;
          }
          const current = await readState();
          if (current.version !== expectedVersion) {
            send(res, 409, {
              error: "State conflict",
              version: current.version,
              payload: publicPayload(current.payload, session.userId),
              updatedAt: current.updatedAt,
            });
            return;
          }
          const payload = normalizeIncomingPayload(
            current.payload,
            body.payload,
            session.userId,
          );
          const saved = await writeState(expectedVersion, payload);
          if (!saved) {
            const latest = await readState();
            send(res, 409, {
              error: "State conflict",
              ...latest,
              payload: publicPayload(latest.payload, session.userId),
            });
            return;
          }
          send(res, 200, { ...saved, payload: publicPayload(saved.payload, session.userId) });
        } catch (error) {
          console.error("MySQL write failed:", error.message);
          const databaseError =
            typeof error?.code === "string" && error.code.startsWith("ER_");
          const forbidden = error?.message === "FORBIDDEN";
          const invalidUser = [
            "INVALID_NEW_USER_PASSWORD",
            "INVALID_USERS",
            "INVALID_STATE",
            "DOCUMENT_ID_IMMUTABLE",
            "DUPLICATE_CLIENT_COMPANY",
          ].includes(error?.message);
          send(
            res,
            databaseError ? 503 : forbidden ? 403 : error.status || 400,
            {
              error: databaseError
                ? "Database unavailable"
                : forbidden
                  ? "Forbidden"
                  : invalidUser || error.status
                    ? error.message
                    : "Invalid JSON",
            },
          );
        }
      })();
    })
    .catch((error) =>
      send(res, error?.message === "PAYLOAD_TOO_LARGE" ? 413 : 400, {
        error:
          error?.message === "PAYLOAD_TOO_LARGE"
            ? "Request too large"
            : "Invalid JSON",
      }),
    );
});

async function shutdown(signal) {
  console.log(`${signal} received, closing ${storageMode} storage`);
  if (schedulerTimer) clearInterval(schedulerTimer);
  if (cleanupTimer) clearInterval(cleanupTimer);
  server.close(() =>
    Promise.all([pool?.end?.(), sqliteDb?.close?.()]).finally(() =>
      process.exit(0),
    ),
  );
}

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});
process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});

initDatabase()
  .then(() => {
    server.listen(port, "0.0.0.0", () => {
      const storageLabel =
        storageMode === "sqlite"
          ? `SQLite ${sqlitePath}`
          : `MySQL ${dbConfig.host}:${dbConfig.port}/${dbConfig.database}`;
      console.log(
        `Xinke state API listening on http://127.0.0.1:${port} (${storageLabel})`,
      );
      void runScheduledEmail();
      void cleanCustomerFiles();
      cleanupTimer = setInterval(() => void cleanCustomerFiles(), 5000);
      schedulerTimer = setInterval(() => {
        void runScheduledEmail();
      }, 60000);
    });
  })
  .catch((error) => {
    console.error(
      `Unable to initialize MySQL database ${dbConfig.database} at ${dbConfig.host}:${dbConfig.port}:`,
      error.message,
    );
    console.error(
      "Set MYSQL_HOST, MYSQL_PORT, MYSQL_USER, MYSQL_PASSWORD and MYSQL_DATABASE, or DATABASE_URL.",
    );
    void (pool?.end?.() ?? Promise.resolve()).finally(() => process.exit(1));
  });
