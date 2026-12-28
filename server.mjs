import { createServer } from "node:http";
import { resolve } from "node:path";
import { assignRecordNumbers, normalizeRecordNumbers } from './server/record-numbering.mjs';
import { syncLegacyRecordNumbers } from './server/invoice-registry.mjs';
import { payrollView } from './server/payroll.mjs';
import { payrollPaymentView } from './server/payroll-payments.mjs';
import { payrollFundsCommand } from './server/payroll-funds-command.mjs';
import { stampRecordOperators } from "./server/record-operators.mjs";
import { prepareCustomerInvoiceSources } from './server/customer-invoice-sources.mjs';
import { validateCustomerPayments } from './server/customer-payment-validation.mjs';
import { syncInventoryCustomerRecords } from "./server/inventory-customer-records.mjs";
import { payCustomerCostsWithFunds, savePaidCostWithFunds } from './server/cost-payment-funds.mjs';
import { receiveCustomerPaymentWithFunds } from './server/customer-receipt-funds.mjs';
import { inventoryFundsCommand } from './server/inventory-funds-command.mjs';
import { fundsAccountsView, saveFundsAccount } from './server/funds-accounts.mjs';
import { protectReconciledFundsHistory } from './server/funds-history.mjs';
import { migrateLegacyFundsHistory } from './server/funds-history-migration.mjs';
import { backfillCostPaymentStatus } from './server/cost-payment-status-backfill.mjs';
import { correctFundsTransfer, transferFunds } from './server/funds-ledger.mjs';
import { fundsLedgerView, fundsTransfersView } from './server/funds-report.mjs';
import { borrowersView, borrowingRecordsView, borrowingOptionsView, saveBorrower, removeBorrower, saveBorrowingRecord, removeBorrowingRecord } from './server/borrowing.mjs';
import { deleteCustomer, protectCustomerDeletion, cleanCustomerAttachments, customerCleanupPending, cleanupEarliestDueAt } from "./server/customer-lifecycle.mjs";
import { inventoryView, customerRefundView, protectInventorySync, redactInventory, permits } from "./server/inventory.mjs";
import { dailyExpensePaymentView } from './server/daily-expense-payments.mjs';
import { existsSync, mkdirSync } from "node:fs";
import { createCompanyInfoCipher, resolveEncryptionKey } from './server/company-info-crypto.mjs';
import { passwordHash, verifyPassword, validPassword } from './server/passwords.mjs';
import { port, dbConfig, sqlitePath, allowSqliteFallback, storagePreference, smtpConfig, uploadsDir } from './server/config.mjs';
import { pendingUploads } from './server/session.mjs';
import { publicPayload, requireAnyPermission, requireArrayChangePermission, sameValue } from './server/access.mjs';
import { uploadFilePath } from './server/uploads.mjs';
import { createRouter } from './server/router.mjs';
import { createCachedStateReader, createStateCache } from './server/state-cache.mjs';
import { createLogger, createHttpLogger, createRequestBoundary, applyRequestTimeout, attachProcessErrorHooks, startEventLoopMonitor } from './server/logging.mjs';

// 票 04：结构化日志。必须在模块体里创建（而不是在 logging.mjs 顶层读环境变量），
// 因为 ./server/config.mjs 的 loadDotEnv() 发生在它的模块求值阶段；所有 import 都
// 先于本行执行，所以此时 .env 里的 LOG_LEVEL 已经生效。
const log = createLogger();
const reportsDir = resolve(process.cwd(), process.env.NODE_REPORTS_DIR || "data/reports");

let sqliteDb;
let storageMode = "mysql";
let pool;
let smtpTransport;
let schedulerTimer;
let cleanupTimer;
let cleanupRunning = false;
const emailTestAttempts = new Map();
// 票 03：按 version 缓存只读快照。写入每次都让 version + 1，所以版本号相同即内容相同。
// 只服务纯 GET 入口；带 FOR UPDATE 的写路径、命令入口、启动迁移、定时任务一律走
// 不带缓存的 readState —— 命中缓存拿到的是共享引用，任何会写它、或要读事务内最新快照
// 的调用方都不能经过这里。
const stateCache = createStateCache();
// 只建一次：createCachedStateReader 内部的 inflight 分桶是「同一时刻共用一次整包解析」的关键，
// 每次调用都新建一个 reader 等于每个请求各自解析一份，缓存就白做了。
const readStateCached = createCachedStateReader({
  readState: () => readState(),
  readStateVersion: () => readStateVersion(),
  cache: stateCache,
  onMiss: (version) =>
    log.debug(
      { event: "state_cache_miss", version },
      "state cache miss; parsing full payload",
    ),
});
// 密钥不在这里解析：票 07 要求缺失即拒绝启动，而解析失败必须发生在数据库初始化
// 之后、监听端口之前（见文件末尾的启动链）。这里只声明绑定，监听前一定已赋值。
let companyInfoCipher;
function requireCompanyInfoCipher() {
  if (!companyInfoCipher) throw new Error("Company info cipher is not initialized; refusing to handle passwords.");
  return companyInfoCipher;
}
function encryptCompanyInfoPassword(value) {
  return requireCompanyInfoCipher().encrypt(value);
}
function decryptCompanyInfoPassword(value) {
  return requireCompanyInfoCipher().decrypt(value);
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
  // 票 06：已入账收付可以改删，来源页整包保存不再要求保留旧的核实字段与账户投影。
  // 这些字段只是 publicPayload 从资金事件派生的展示值，整包保存时直接丢弃，
  // 真正的已入账保护由资金事件与 protectReconciledFundsHistory 负责。
  for (const cost of next.costs || []) {
    if (cost.paymentRecords) cost.paymentRecords = cost.paymentRecords.map(({ paymentReview, fundsAccountId, accountName, ...payment }) => payment);
  }
  next.payments = (next.payments || []).map(({ receiptReview, fundsAccountId, ...payment }) => payment);
  // 票 36：accountName 与 paymentReview/fundsAccountId 一样是读路径派生的展示值，整包保存时丢弃。
  for (const expense of next.dailyExpenses || []) {
    if (expense.paymentRecords) expense.paymentRecords = expense.paymentRecords.map(({ accountName, ...payment }) => payment);
  }
  if (next.inventory && Array.isArray(next.inventory.documents)) {
    next.inventory = { ...next.inventory, documents: next.inventory.documents.map(document => document.supplierPayments?.length ? { ...document, supplierPayments: document.supplierPayments.map(({ fundsAccountId, ...payment }) => payment) } : document) };
  }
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
  // 每个 key 只算一次：sameValue 走 canonicalJson 全量序列化，一次 PUT 里
  // clients 会被 changed() 问两次，其它 key 也可能被重复问到。结果按 key 缓存。
  const changedCache = new Map();
  const changed = (key) => {
    if (!changedCache.has(key)) changedCache.set(key, !sameValue(current[key], next[key]));
    return changedCache.get(key);
  };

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
    if (before?.paymentRecords?.length && (cost.paymentStatus !== before.paymentStatus || cost.amount !== before.amount || cost.supplier !== before.supplier)) throw Object.assign(new Error('已登记付款的成本不能修改金额、上下游或付款状态'), { status: 400 });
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
  if ((current.dailyExpenses || []).some(item => item.paymentRecords?.length && !(next.dailyExpenses || []).some(expense => expense.id === item.id))) throw Object.assign(new Error('已付款费用不可直接删除，请先撤销核实'), { status: 400 });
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
    log.info(
      { event: "storage_ready", storage: "sqlite", sqlitePath },
      `Using local SQLite state at ${sqlitePath}.`,
    );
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
    log.warn(
      {
        event: "storage_fallback",
        storage: "sqlite",
        sqlitePath,
        reason: error.message,
      },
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
      payload: normalizeRecordNumbers(syncInventoryCustomerRecords(JSON.parse(row.payload))),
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
    payload: normalizeRecordNumbers(syncInventoryCustomerRecords(JSON.parse(row.payload))),
    updatedAt: row.updated_at,
  };
}

// 轻量版本探针：只读 version 与 updated_at 两列，不解析整包 payload。
// 轮询先取它，版本没变就不必拉全量 /api/state（票 52）。
async function readStateVersion() {
  if (storageMode === "sqlite") {
    const row = sqliteDb
      .prepare("SELECT version, updated_at FROM app_state WHERE id = 1")
      .get();
    if (!row) return { version: 0, updatedAt: null };
    return { version: Number(row.version), updatedAt: row.updated_at };
  }
  const [rows] = await (await getPool()).query(
    "SELECT version, updated_at FROM app_state WHERE id = 1",
  );
  const row = rows[0];
  if (!row) return { version: 0, updatedAt: null };
  return { version: Number(row.version), updatedAt: row.updated_at };
}

async function writeState(expectedVersion, payload, approvedReplacementEventId = null) {
  if (storageMode === "sqlite") {
    const current = await readState();
    if (current.version !== expectedVersion) return null;
    protectReconciledFundsHistory(current.payload, payload, approvedReplacementEventId);
    assignRecordNumbers(current.payload, payload);
    syncLegacyRecordNumbers(payload);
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
    syncLegacyRecordNumbers(payload);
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

// 每 5 秒的清理扫描。队列为空或所有任务都在退避时，这一轮不可能产生任何
// 删除或写回，却要付一次 1.5MB 整包读 + JSON.parse（实测 15.5ms/轮，每小时
// 约 11 秒主线程）。因此先短路，判据有两条，缺一不可：
//   - 时钟到期：cleanupSweepDueAt 是上一轮算出的最早退避到期时刻。到点就必须
//     真扫——退避任务到期时版本号是不变的，只看版本会让它永远不被重试。
//   - 版本变化：跨进程唯一能新增队列任务的途径，用一次只读一列的探针
//     （实测 0.3ms）代替整包读。
// 没活时不碰整包，定时器照常每 5 秒醒来。
// 232 的 MySQL 实测（1.5MB state，空队列，45 秒 = 9 轮）：Com_begin 增量 0，
// Com_select 增量 10（每轮一次 0.3ms 探针）；空库时同样 9 轮则是 begin 9。
let cleanupSweepVersion = null;
let cleanupSweepDueAt = 0;

async function cleanCustomerFiles() {
  if (cleanupRunning) return;
  cleanupRunning = true;
  let connection;
  try {
    // 时钟已到期就直接全量扫，省掉一次多余的版本往返。
    if (Date.now() < cleanupSweepDueAt) {
      let probeVersion;
      if (storageMode === "sqlite") {
        const probe = sqliteDb.prepare("SELECT version FROM app_state WHERE id = 1").get();
        probeVersion = probe ? Number(probe.version) : null;
      } else {
        connection = await (await getPool()).getConnection();
        const [probeRows] = await connection.query("SELECT version FROM app_state WHERE id = 1");
        probeVersion = probeRows[0] ? Number(probeRows[0].version) : null;
      }
      if (probeVersion !== null && probeVersion === cleanupSweepVersion) return;
    }
    if (storageMode === "sqlite") {
      sqliteDb.exec("BEGIN IMMEDIATE");
      try {
        const row = sqliteDb.prepare("SELECT version, payload FROM app_state WHERE id = 1").get();
        if (row) {
          const payload = JSON.parse(row.payload);
          const changed = cleanCustomerAttachments(payload, uploadsDir);
          cleanupSweepVersion = Number(row.version);
          cleanupSweepDueAt = cleanupEarliestDueAt(payload.customerLifecycle);
          if (changed) {
            const nextVersion = Number(row.version) + 1;
            sqliteDb.prepare("UPDATE app_state SET version = ?, payload = ?, updated_at = ? WHERE id = 1").run(nextVersion, JSON.stringify(payload), new Date().toISOString());
            cleanupSweepVersion = nextVersion;
          }
        }
        sqliteDb.exec("COMMIT");
      } catch (error) { sqliteDb.exec("ROLLBACK"); throw error; }
    } else {
      if (!connection) connection = await (await getPool()).getConnection();
      await connection.beginTransaction();
      const state = await readState(connection, true);
      if (state.payload) {
        const changed = cleanCustomerAttachments(state.payload, uploadsDir);
        cleanupSweepVersion = state.version;
        cleanupSweepDueAt = cleanupEarliestDueAt(state.payload.customerLifecycle);
        if (changed) {
          const nextVersion = state.version + 1;
          await connection.query("UPDATE app_state SET version = ?, payload = ?, updated_at = ? WHERE id = 1", [nextVersion, JSON.stringify(state.payload), new Date()]);
          cleanupSweepVersion = nextVersion;
        }
      }
      await connection.commit();
    }
  } catch {
    if (connection) await connection.rollback().catch(() => {});
    // Pending tasks stay durable even if persisting their completion fails.
    // 出错时让下一轮重新探测，不要因为缓存而永久跳过重试。
    cleanupSweepVersion = null;
    cleanupSweepDueAt = 0;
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
      log.warn(
        { event: "scheduled_email_version_conflict", recipients: recipients.length },
        "Scheduled email sent, but state version changed before last-send timestamp could be saved.",
      );
    else
      log.info(
        { event: "scheduled_email_sent", recipients: recipients.length },
        `Scheduled reminder email sent to ${recipients.length} recipient(s).`,
      );
  } catch (error) {
    if (error?.message === "SMTP_NOT_CONFIGURED") return;
    log.error(
      {
        err: error instanceof Error ? error : undefined,
        event: "scheduled_email_failed",
        message: error?.message || String(error),
      },
      "Scheduled reminder email failed",
    );
  }
}

const router = createRouter({
  readState,
  // 只给纯读入口用；哪些 handler 的哪些分支用它，由 handler 自己按 method 决定，
  // 写路径、命令入口、登录一律继续用上面的 readState。handler 里一律写成
  // `deps.readStateCached || deps.readState`，这样只注入 readState 的既有单测不受影响。
  readStateCached,
  readStateVersion,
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
  payrollPaymentView,
  payrollFundsCommand,
  inventoryView,
  dailyExpensePaymentView,
  customerRefundView,
  inventoryFundsCommand,
  redactInventory,
  permits,
  fundsTransfersView,
  fundsLedgerView,
  fundsAccountsView,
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
  requireAnyPermission,
  publicPayload,
  savePaidCostWithFunds,
  payCustomerCostsWithFunds,
  pendingUploads,
  uploadFilePath,
});

// 票 04：router 内部 183 行一行不动，只在装配层外套请求日志与错误边界。
//   - httpLogger 给每个请求生成 reqId、记一条完成行（含 method/url/statusCode/responseTime）；
//   - requestBoundary 截住 handler 的同步抛错与 rejected Promise，统一回 500 且进程不崩。
const httpLogger = createHttpLogger(log);
const requestBoundary = createRequestBoundary({
  handler: router,
  httpLogger,
  log,
});
const server = createServer(requestBoundary);
// 请求超时：handler 卡住时由本进程给出 503，而不是一直挂着等客户端放弃。
//
// 这里刻意用 server.timeout + 'timeout' 事件，**不是** requestTimeout：
// requestTimeout 只管「接收请求头与请求体」的时长，请求体读完就停止计时，
// 完全不管 handler 处理时长。实测（Node v22.23.5）：handler 内慢 3000ms +
// requestTimeout=1000 → 3011ms 后照常 200；慢 6000ms + requestTimeout=2000 →
// 6006ms 后照常 200。换成 server.timeout=1000 后，慢 8000ms 的 handler 在
// 1010ms 时收到 503。
//
// 取值 55 秒（见 .scratch/runtime-diagnostics/spec.md 第 34 行）：232 上前置
// nginx 实测 proxy_read_timeout 120s（/etc/nginx/sites-enabled/20-xinke-oa.conf:7-8），
// 55 秒比它短，卡住的请求由我们自己给出错误，而不是等 nginx 记一条 504。
// 55 秒是 applyRequestTimeout 的默认值；REQUEST_TIMEOUT_MS 可覆盖，只为验证与调优。
// requestTimeout 保留在下面：它防的是慢速请求体攻击（另一个问题），
// 但它不承担「释放卡死 handler」的职责。
applyRequestTimeout(server, log);
// 慢速请求体（Slowloris 一类）：收不完的请求头/体在 55 秒内切断。
// 注意这一行与上面的 server.timeout 管的是两件不同的事，不能互相替代。
server.requestTimeout = 55_000;
attachProcessErrorHooks(server, log, { port });

async function shutdown(signal) {
  log.info(
    { event: "shutdown", signal, storage: storageMode },
    `${signal} received, closing ${storageMode} storage`,
  );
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

try {
  // 崩溃报告目录（Node --report-directory 的落点）：默认放在 data/reports，
  // 该目录已被 .gitignore 忽略，绝不进版本库；systemd 部署时用 NODE_REPORTS_DIR
  // 指到仓库外的持久目录（见 deploy/systemd/xinke-oa.service）。
  mkdirSync(reportsDir, { recursive: true });
} catch (error) {
  log.warn(
    { err: error, reportsDir, event: "reports_dir_unavailable" },
    "crash report directory is not writable, crash reports may be lost",
  );
}
log.info(
  {
    event: "runtime_started",
    reportsDir,
    crashReports: process.execArgv.includes("--report-uncaught-exception"),
  },
  "runtime started",
);

initDatabase()
  .then(async () => {
    // 票 07：密钥缺失（或仍是那个随源码公开的兜底）时拒绝启动。
    // 位置刻意放在数据库初始化之后、监听之前：
    //   - 数据库连不上的既有失败路径保持原样（tests/unit/localDatabaseStartup.spec.ts
    //     断言的就是那条 stderr），两类配置错误不互相掩盖；
    //   - 监听前密钥必须已就绪，否则请求路径上的 encryptCompanyInfoPassword
    //     会抛 "not initialized"，把配置错误拖到用户操作时才暴露。
    try {
      companyInfoCipher = createCompanyInfoCipher(resolveEncryptionKey());
    } catch (error) {
      log.fatal(
        { event: "encryption_key_missing", message: error?.message || String(error) },
        "encryption key unusable, refusing to start",
      );
      console.error(error.message);
      console.error(
        "Refusing to start: company information passwords would otherwise be stored without real encryption.",
      );
      void (pool?.end?.() ?? Promise.resolve()).finally(() => process.exit(1));
      return;
    }
    // 票 05：资金核实下线后的一次性历史迁移（已选账户且证据完整的待核实记录自动入账，
    // 其余标「待补录」）。放在数据库就绪之后、监听之前：迁移完成前不接请求。
    try {
      const state = await readState();
      if (state.payload) {
        const migrated = migrateLegacyFundsHistory(state.payload);
        if (migrated.changed && !(await writeState(state.version, migrated.payload))) {
          throw new Error('资金历史迁移写入冲突');
        }
        if (migrated.changed) log.info({ event: 'funds_history_migrated', backfill: migrated.payload.funds?.historyBackfill?.pending || {} }, 'legacy funds history migrated');
      }
    } catch (error) {
      log.error({ event: 'funds_history_migration_failed', message: error?.message || String(error) }, 'legacy funds history migration failed');
    }
    // 票 22：早期手工成本缺 paymentStatus 时「登记成本付款」「查看记录」都不显示，
    // 启动时一次性补成 unpaid（只补没有 paymentStatus 的手工成本，已有记录不动）。
    try {
      const state = await readState();
      if (state.payload) {
        const backfilled = backfillCostPaymentStatus(state.payload);
        if (backfilled.changed && !(await writeState(state.version, backfilled.payload))) {
          throw new Error('成本付款状态补录写入冲突');
        }
        if (backfilled.changed) log.info({ event: 'cost_payment_status_backfilled', filled: backfilled.payload.costPaymentStatusBackfill.filled }, 'legacy cost payment status backfilled');
      }
    } catch (error) {
      log.error({ event: 'cost_payment_status_backfill_failed', message: error?.message || String(error) }, 'legacy cost payment status backfill failed');
    }
    server.listen(port, "0.0.0.0", () => {
      const storageLabel =
        storageMode === "sqlite"
          ? `SQLite ${sqlitePath}`
          : `MySQL ${dbConfig.host}:${dbConfig.port}/${dbConfig.database}`;
      log.info(
        { event: "server_listening", port, storage: storageLabel },
        `Xinke state API listening on http://127.0.0.1:${port} (${storageLabel})`,
      );
      // 事件循环延迟常驻采样：每 60 秒一条 p50/p99/max（毫秒）。
      startEventLoopMonitor(log);
      void runScheduledEmail();
      void cleanCustomerFiles();
      cleanupTimer = setInterval(() => void cleanCustomerFiles(), 5000);
      schedulerTimer = setInterval(() => {
        void runScheduledEmail();
      }, 60000);
    });
  })
  .catch((error) => {
    // 结构化行给 journalctl + jq 用；下面两行 stderr 原文保持不变：
    // tests/unit/localDatabaseStartup.spec.ts 断言的就是它，也是人眼最直接的提示。
    log.fatal(
      {
        event: "database_unavailable",
        database: dbConfig.database,
        host: dbConfig.host,
        port: dbConfig.port,
        message: error?.message || String(error),
      },
      "database unavailable, refusing to start",
    );
    console.error(
      `Unable to initialize MySQL database ${dbConfig.database} at ${dbConfig.host}:${dbConfig.port}:`,
      error.message,
    );
    console.error(
      "Set MYSQL_HOST, MYSQL_PORT, MYSQL_USER, MYSQL_PASSWORD and MYSQL_DATABASE, or DATABASE_URL.",
    );
    void (pool?.end?.() ?? Promise.resolve()).finally(() => process.exit(1));
  });
