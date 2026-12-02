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
import { fundsAuditView, fundsLedgerView, fundsTransfersView } from './server/funds-report.mjs';
import { borrowersView, borrowingRecordsView, borrowingOptionsView, saveBorrower, removeBorrower, saveBorrowingRecord, removeBorrowingRecord } from './server/borrowing.mjs';
import { handleBorrowingRoutes } from './server/handlers/borrowing.mjs';
import { deleteCustomer, protectCustomerDeletion, cleanCustomerAttachments, customerCleanupPending } from "./server/customer-lifecycle.mjs";
import { inventoryView, customerRefundView, protectInventorySync, redactInventory, permits } from "./server/inventory.mjs";
import { canReadAllocatedInvoice, canReadInvoiceHistory } from './server/invoice-access.mjs';
import { financeApprovalView } from './server/finance-approvals.mjs';
import { dailyExpensePaymentView } from './server/daily-expense-payments.mjs';
import { existsSync } from "node:fs";
import { createCipheriv, createDecipheriv, createHash, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { port, dbConfig, sqlitePath, allowSqliteFallback, storagePreference, smtpConfig, uploadsDir, STATE_MAX_BYTES } from './server/config.mjs';
import { send, sendWithHeaders, sendUnauthorized, readJsonBody, requestPath } from './server/http.mjs';
import { sessions, pendingUploads, sessionCookie, currentSession } from './server/session.mjs';
import { publicUser, publicPayload, permissionSet, requireAnyPermission, requireArrayChangePermission, sameValue } from './server/access.mjs';
import { uploadFilePath, attachmentPermission } from './server/uploads.mjs';
import { serveStatic } from './server/static.mjs';
import { handleLogout, handleMe, handleLogin, handleChangePassword, handleResetPassword } from './server/handlers/auth.mjs';
import { handleEmailStatus, handleEmailTest } from './server/handlers/email.mjs';
import { handleCompanyInfoPassword } from './server/handlers/company-info.mjs';
import { handleDeleteClient } from './server/handlers/clients.mjs';
import { handleInventoryRoutes } from './server/handlers/inventory-routes.mjs';
import { handleFundsRoutes } from './server/handlers/funds-routes.mjs';
import { handleCustomerReceipts } from './server/handlers/customer-receipts.mjs';
import { handleCostPayments } from './server/handlers/cost-payments.mjs';
import { createRouter } from './server/router.mjs';
import { handlePayroll } from './server/handlers/payroll.mjs';
import { handleCustomerInvoiceSuppliers } from './server/handlers/catalog.mjs';
import { handleStateGet } from './server/handlers/state.mjs';
import { handleUploadRead, handleUploadCreate, handleUploadDelete } from './server/handlers/uploads.mjs';

let sqliteDb;
let storageMode = "mysql";
let pool;
let smtpTransport;
let schedulerTimer;
let cleanupTimer;
let cleanupRunning = false;
const emailTestAttempts = new Map();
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

const router = createRouter({
  readState,
  writeState,
  normalizeIncomingPayload,
  deleteCustomer,
  cleanCustomerFiles,
  customerCleanupPending,
  verifyPassword,
  passwordHash,
  validPassword,
  normalizeRecipients,
  sendReminderEmail,
  emailTestAttempts,
  decryptCompanyInfoPassword,
  payrollView,
  payrollFundsCommand,
  inventoryView,
  dailyExpensePaymentView,
  financeApprovalView,
  customerRefundView,
  inventoryFundsCommand,
  redactInventory,
  permits,
  fundsTransfersView,
  fundsLedgerView,
  fundsAuditView,
  fundsHistoryView,
  fundsAccountsView,
  supplierPaymentCorrection,
  reconcileFundsHistory,
  revokeFundsReconciliation,
  rejectCustomerReceipt,
  deleteRejectedCustomerReceipt,
  rejectCostPayment,
  rejectSubmittedPayment,
  deleteRejectedPayment,
  reallocateFundsEvent,
  correctFundsTransfer,
  transferFunds,
  saveFundsAccount,
  borrowersView,
  borrowingRecordsView,
  borrowingOptionsView,
  saveBorrower,
  removeBorrower,
  saveBorrowingRecord,
  removeBorrowingRecord,
  receiveCustomerPaymentWithFunds,
  submitCustomerReceiptForReview,
  receiptReviewView,
  requireAnyPermission,
  publicPayload,
  savePaidCostForReview,
  submitCostPaymentForReview,
  pendingUploads,
  uploadFilePath,
});

const server = createServer((req, res) => router(req, res));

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
