import { jsonEqual } from './json-compare.mjs';
import { permits } from './inventory.mjs';
import { receiptReviewView } from './customer-receipt-review.mjs';
import { costPaymentReviewView } from './cost-payment-review.mjs';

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
      const posted = (funds?.events || []).find(event => event.sourceType === 'customerReceipt' && event.sourceId === `payment:${payment.id}` && !event.voided);
      const review = receiptReviewView(payload, payment.id) || (posted ? { status: 'verified', version: 0, accountId: '', rejectionReason: '' } : null);
      // 票 06：已入账回款的账户只保存在资金事件里，编辑回填账户要从这里带出来。
      const fundsAccountId = posted ? (posted.splits?.[0]?.accountId || '') : '';
      return { ...payment, ...(review ? { receiptReview: review } : {}), ...(fundsAccountId ? { fundsAccountId } : {}) };
    }),
    deletedClientIds: customerLifecycle?.deletedClientIds || [],
    borrowingBorrowers: Array.isArray(funds?.borrowers) ? funds.borrowers : [],
    costs: (publicState.costs || []).map(cost => ({ ...cost, ...(cost.paymentRecords ? { paymentRecords: cost.paymentRecords.map(payment => {
      const posted = (funds?.events || []).find(event => event.sourceType === 'costPayment' && event.sourceId === `cost:${payment.id}` && !event.voided);
      const fundsAccountId = posted ? (posted.splits?.[0]?.accountId || '') : '';
      return { ...payment, ...(costPaymentReviewView(payload, payment.id) ? { paymentReview: costPaymentReviewView(payload, payment.id) } : {}), ...(fundsAccountId ? { fundsAccountId } : {}) };
    }) } : {}) })),
    // 票 36：日常费用付款记录同样随记录下发真实资金账户名，付款记录界面「付款方式」列直接显示账户。
    dailyExpenses: (publicState.dailyExpenses || []).map(expense => expense.paymentRecords?.length ? { ...expense, paymentRecords: expense.paymentRecords.map(payment => {
      const account = payment.accountId ? (funds?.accounts || []).find(item => item.id === payment.accountId) : null;
      return account ? { ...payment, accountName: account.name } : payment;
    }) } : expense),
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
