import { jsonEqual } from './json-compare.mjs';
import { permits } from './inventory.mjs';
import { receiptReviewView } from './customer-receipt-review.mjs';
import { costPaymentReviewView } from './cost-payment-review.mjs';

function publicUser(user) {
  if (!user || typeof user !== "object") return user;
  const { password, passwordHash: ignoredHash, ...safe } = user;
  return safe;
}

// 票 51：publicPayload 原来对每一笔回款/成本付款都用 find 线性扫一遍资金事件与账户，
// 记录一多就是 O(笔数 × 事件数)。这里一次遍历建好索引，查询与 find 同义：
// 跳过已作废事件、同一来源取第一条；账户同 id 也取第一条。
function firstLiveEventIndex(events) {
  const bySource = new Map();
  for (const event of events || []) {
    if (event.voided) continue;
    let ids = bySource.get(event.sourceType);
    if (!ids) bySource.set(event.sourceType, (ids = new Map()));
    if (!ids.has(event.sourceId)) ids.set(event.sourceId, event);
  }
  return (sourceType, sourceId) => bySource.get(sourceType)?.get(sourceId);
}

function firstAccountIndex(accounts) {
  const byId = new Map();
  for (const account of accounts || []) if (!byId.has(account.id)) byId.set(account.id, account);
  return byId;
}

function publicPayload(payload, userId) {
  if (!payload || typeof payload !== "object") return payload;
  const { inventory, supplierEntities, customerLifecycle, payroll, funds, recordNumbering, ...publicState } = payload;
  const postedEvent = firstLiveEventIndex(funds?.events);
  const accountById = firstAccountIndex(funds?.accounts);
  if (inventory && !permits(payload, userId, 'inventorySalePrice')) {
    const hiddenDocs = new Set((payload.records || []).filter(item => item.sourceId).map(item => item.docId));
    publicState.records = (payload.records || []).filter(item => !hiddenDocs.has(item.docId));
    publicState.payments = (payload.payments || []).filter(item => !hiddenDocs.has(item.docId));
  }
  return {
    ...publicState,
    payments: (publicState.payments || []).map(payment => {
      const posted = postedEvent('customerReceipt', `payment:${payment.id}`);
      const review = receiptReviewView(payload, payment.id) || (posted ? { status: 'verified', version: 0, accountId: '', rejectionReason: '' } : null);
      // 票 06：已入账回款的账户只保存在资金事件里，编辑回填账户要从这里带出来。
      const fundsAccountId = posted ? (posted.splits?.[0]?.accountId || '') : '';
      return { ...payment, ...(review ? { receiptReview: review } : {}), ...(fundsAccountId ? { fundsAccountId } : {}) };
    }),
    deletedClientIds: customerLifecycle?.deletedClientIds || [],
    borrowingBorrowers: Array.isArray(funds?.borrowers) ? funds.borrowers : [],
    costs: (publicState.costs || []).map(cost => ({ ...cost, ...(cost.paymentRecords ? { paymentRecords: cost.paymentRecords.map(payment => {
      const posted = postedEvent('costPayment', `cost:${payment.id}`);
      const fundsAccountId = posted ? (posted.splits?.[0]?.accountId || '') : '';
      const paymentReview = costPaymentReviewView(payload, payment.id);
      return { ...payment, ...(paymentReview ? { paymentReview } : {}), ...(fundsAccountId ? { fundsAccountId } : {}) };
    }) } : {}) })),
    // 票 36：日常费用付款记录同样随记录下发真实资金账户名，付款记录界面「付款方式」列直接显示账户。
    dailyExpenses: (publicState.dailyExpenses || []).map(expense => expense.paymentRecords?.length ? { ...expense, paymentRecords: expense.paymentRecords.map(payment => {
      const account = payment.accountId ? accountById.get(payment.accountId) : null;
      return account ? { ...payment, accountName: account.name } : payment;
    }) } : expense),
    ...(payload.inventory && !['cost', 'clientProfitAnalysis', 'inventoryCost', 'costPaymentStatistics'].some(permission => permits(payload, userId, permission)) ? { costs: [] } : {}),
    users: Array.isArray(payload.users) ? payload.users.map(publicUser) : [],
    companyInfoEntries: Array.isArray(payload.companyInfoEntries)
      ? payload.companyInfoEntries.map((entry) => ({ ...entry, password: "", passwordProtected: Boolean(entry.password) }))
      : [],
  };
}

// permissionSet 每次调用都线性 find users / permissionGroups；读路径每个请求会
// 调若干次。这里按数组引用建一次 Map（WeakMap，数组被回收即释放），数组长度
// 变化时重建，避免原地 push 后拿到陈旧索引。
const userIndexCache = new WeakMap();
const groupByIdCache = new WeakMap();
const groupByNameCache = new WeakMap();

function indexById(list, cache) {
  if (!Array.isArray(list)) return new Map();
  const cached = cache.get(list);
  if (cached && cached.length === list.length) return cached.map;
  const map = new Map();
  for (const item of list) {
    if (item && item.id != null && !map.has(String(item.id))) map.set(String(item.id), item);
  }
  cache.set(list, { length: list.length, map });
  return map;
}

function indexByName(list, cache) {
  if (!Array.isArray(list)) return new Map();
  const cached = cache.get(list);
  if (cached && cached.length === list.length) return cached.map;
  const map = new Map();
  for (const item of list) {
    if (item && item.name && !map.has(item.name)) map.set(item.name, item);
  }
  cache.set(list, { length: list.length, map });
  return map;
}

function permissionSet(payload, userId) {
  const user = indexById(payload?.users, userIndexCache).get(String(userId)) || null;
  if (!user || user.status === "停用") return { user: null, permissions: new Set() };
  if (user.role === "管理员") return { user, permissions: new Set(["*"]) };
  const group =
    indexById(payload?.permissionGroups, groupByIdCache).get(
      String(user.permissionGroupId),
    ) || indexByName(payload?.permissionGroups, groupByNameCache).get(user.role) || null;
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
  // 键序无关：JSON.stringify 会把 {a,b} 与 {b,a} 判成不同，从而把「原样回传」的
  // 记录误判成改动，进而要求用户本没有的编辑权限。
  return jsonEqual(left, right);
}

export {
  publicUser,
  publicPayload,
  permissionSet,
  hasAnyPermission,
  requireAnyPermission,
  requireArrayChangePermission,
  sameValue,
};
