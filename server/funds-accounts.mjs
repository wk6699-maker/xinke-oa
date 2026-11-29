import { createHash, randomUUID } from 'node:crypto';
import { permits } from './inventory.mjs';

const rights = ['view', 'post', 'reconcile', 'export', 'correct', 'transfer'];
const kinds = ['bank', 'cash', 'wechat', 'alipay'];
const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const forbidden = message => Object.assign(new Error(message), { status: 403 });

function actor(payload, userId) {
  const user = payload.users?.find(item => item.id === userId && item.status === '正常');
  if (!user) throw forbidden('资金操作用户不可用');
  return user;
}

function text(value, label, required = false, limit = 100) {
  if (typeof value !== 'string' || value.trim().length > limit || (required && !value.trim())) throw new Error(`${label}不正确`);
  return value.trim();
}

function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) throw new Error('账户期初日期不正确');
  return value;
}

function accountData(data, payload) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('账户数据不正确');
  const allowed = ['id', 'version', 'reason', 'name', 'kind', 'ownership', 'custodian', 'institution', 'last4', 'currency', 'openingDate', 'openingBalanceMinor', 'enabled', 'grants'];
  if (Object.keys(data).some(key => !allowed.includes(key))) throw new Error('账户包含不支持字段，请勿提交完整账号');
  if (!kinds.includes(data.kind)) throw new Error('账户类别不正确');
  if (data.currency !== 'CNY') throw new Error('资金账户仅支持人民币');
  if (!['corporate', 'private'].includes(data.ownership)) throw new Error('请选择账户对公或对私归属');
  if (!Number.isSafeInteger(data.openingBalanceMinor)) throw new Error('期初余额须为安全整数分');
  if (typeof data.enabled !== 'boolean') throw new Error('账户启停状态不正确');
  const last4 = text(data.last4, '账户脱敏标识');
  if (last4 && !/^\d{4}$/.test(last4)) throw new Error('账户标识只允许填写末四位');
  if (!Array.isArray(data.grants)) throw new Error('账户授权格式不正确');
  const users = new Set();
  const grants = data.grants.map(grant => {
    if (!grant || Object.keys(grant).some(key => !['userId', 'rights'].includes(key)) || users.has(grant.userId) ||
      !payload.users?.some(user => user.id === grant.userId && user.status === '正常') || !Array.isArray(grant.rights) ||
      !grant.rights.length || new Set(grant.rights).size !== grant.rights.length || grant.rights.some(right => !rights.includes(right))) throw new Error('账户授权用户或权限不正确');
    users.add(grant.userId);
    return { userId: grant.userId, rights: rights.filter(right => grant.rights.includes(right)) };
  });
  return {
    name: text(data.name, '账户名称', true), kind: data.kind, ownership: data.ownership,
    custodian: text(data.custodian, '开户人或保管人', true), institution: text(data.institution, '银行或平台'), last4,
    currency: 'CNY', openingDate: date(data.openingDate), openingBalanceMinor: data.openingBalanceMinor, enabled: data.enabled, grants,
  };
}

export function fundsAccountState(payload) {
  const state = payload.funds;
  if (state == null) return { schemaVersion: 1, version: 1, accounts: [], entries: [], audit: [], operations: {} };
  if (state.schemaVersion !== 1 || !Number.isSafeInteger(state.version) || state.version < 1 ||
    !Array.isArray(state.accounts) || !Array.isArray(state.entries) || !Array.isArray(state.audit) ||
    !state.operations || typeof state.operations !== 'object' || Array.isArray(state.operations) ||
    state.accounts.some(account => !account || typeof account.id !== 'string' || !account.id || !Number.isSafeInteger(account.version) || account.version < 1 || !Array.isArray(account.grants)) ||
    new Set(state.accounts.map(account => account.id)).size !== state.accounts.length ||
    state.entries.some(entry => !entry || !state.accounts.some(account => account.id === entry.accountId))) throw new Error('资金账户存储结构异常');
  return state;
}

export function requireFundsAccount(payload, userId, accountId, right) {
  const user = actor(payload, userId);
  if (!rights.includes(right)) throw new Error('资金账户操作类型不正确');
  const account = fundsAccountState(payload).accounts.find(item => item.id === accountId);
  if (!account) throw new Error('资金账户不存在');
  const permission = { view: 'fundsView', post: 'fundsPost', reconcile: 'fundsReconcile', export: 'fundsExport', correct: 'fundsCorrect', transfer: 'fundsTransfer' }[right];
  if (user.role !== '管理员' && (!(right === 'reconcile' || permits(payload, userId, 'fundsView')) || !permits(payload, userId, permission))) throw forbidden('无此资金账户操作权限');
  if (['post', 'transfer'].includes(right) && !account.enabled) throw new Error('账户已停用，不允许新增收支或转账');
  return account;
}

export function fundsAccountsView(payload, userId) {
  const user = actor(payload, userId);
  if (user.role !== '管理员' && !permits(payload, userId, 'fundsView') && !permits(payload, userId, 'fundsHistoryView')) throw forbidden('无资金查看权限');
  const state = fundsAccountState(payload);
  const accounts = state.accounts;
  return {
    version: state.version,
    // Personnel grants and their historical snapshots are administrator-only.
    audit: user.role === '管理员' ? structuredClone(state.audit.filter(item => item.accountId && item.after?.id === item.accountId)) : [],
    accounts: accounts.map(account => {
      const { grants, ...visible } = account;
      const effectiveRights = rights.filter(right => {
        try { requireFundsAccount(payload, userId, account.id, right); return true; }
        catch { return false; }
      });
      return { ...structuredClone(user.role === '管理员' ? account : visible), effectiveRights };
    }),
  };
}

// Candidate transition only: its caller must persist with app_state CAS, never as a separate write.
export function saveFundsAccount(payload, userId, command) {
  const admin = actor(payload, userId).role === '管理员';
  if (!admin && !permits(payload, userId, 'fundsAccountsView')) throw forbidden('无资金账户维护权限');
  if (!command || command.type !== 'funds.account.save' || typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 200) throw new Error('资金账户命令不正确');
  const current = fundsAccountState(payload);
  const data = accountData(command.data, payload);
  if (!admin && data.grants.length) throw forbidden('仅管理员可维护人员授权');
  const hash = fingerprint({ userId, command });
  const previous = Object.hasOwn(current.operations, command.operationId) ? current.operations[command.operationId] : null;
  if (previous) {
    if (previous.fingerprint !== hash) throw new Error('资金操作ID已用于不同请求');
    return { payload, result: structuredClone(previous.result), replay: true };
  }
  if (command.version !== current.version || current.version === Number.MAX_SAFE_INTEGER) throw new Error('资金账户版本已变化或达到上限');
  const before = command.data.id ? current.accounts.find(account => account.id === command.data.id) : null;
  if (command.data.id && !before) throw new Error('资金账户不存在');
  if (!admin) data.grants = structuredClone(before?.grants || []);
  if (before && (command.data.version !== before.version || before.version === Number.MAX_SAFE_INTEGER)) throw new Error('当前账户版本已变化或达到上限');
  if (!before && command.data.version != null) throw new Error('新增账户不能指定账户版本');
  if (current.accounts.some(account => account.id !== before?.id && account.name === data.name)) throw new Error('资金账户名称已存在');
  if (before && current.entries.some(entry => entry.accountId === before.id) &&
    ['openingDate', 'openingBalanceMinor', 'kind', 'ownership', 'currency'].some(key => before[key] !== data[key])) throw new Error('账户已有分录，期初及账户属性须通过受控更正');
  const reason = before ? text(command.data.reason, '账户变更原因', true, 500) : '';
  const now = new Date().toISOString();
  const account = { ...data, id: before?.id || randomUUID(), version: (before?.version || 0) + 1,
    createdBy: before?.createdBy || userId, createdAt: before?.createdAt || now, updatedBy: userId, updatedAt: now };
  const next = structuredClone(current);
  next.accounts = before ? next.accounts.map(item => item.id === before.id ? account : item) : [...next.accounts, account];
  next.version++;
  next.audit.push({ id: randomUUID(), accountId: account.id, actorId: userId, at: now, reason, before: before ? structuredClone(before) : null, after: structuredClone(account) });
  const { grants, ...visible } = account;
  const result = { version: next.version, account: structuredClone(admin ? account : visible) };
  Object.defineProperty(next.operations, command.operationId, { value: { fingerprint: hash, result: structuredClone(result) }, enumerable: true, writable: true, configurable: true });
  return { payload: { ...payload, funds: next }, result, replay: false };
}
