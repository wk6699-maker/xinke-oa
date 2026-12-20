import { createHash, randomUUID } from 'node:crypto';
import { hasAnyPermission, requireAnyPermission } from './access.mjs';
import { fundsAccountState } from './funds-accounts.mjs';
import { previewFundsHistory, protectReconciledFundsHistory } from './funds-history.mjs';
import { postFundsEvent } from './funds-ledger.mjs';
import { activeFundsEvent } from './funds-active-event.mjs';
import { voidSourceFunds } from './funds-correction.mjs';

const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const forbidden = message => Object.assign(new Error(message), { status: 403 });

const BORROWER_DATA_FIELDS = ['id', 'version', 'name', 'phone', 'cardNumber', 'status'];
const STATUSES = ['启用', '停用'];

function fundsState(payload) {
  const funds = payload?.funds;
  return funds && typeof funds === 'object' && !Array.isArray(funds) ? funds : null;
}

function baseFunds(payload) {
  const funds = fundsState(payload);
  return funds || { schemaVersion: 1, version: 0, accounts: [], entries: [], audit: [], operations: {} };
}

function borrowingCollections(funds) {
  return {
    borrowers: Array.isArray(funds?.borrowers) ? funds.borrowers : [],
    records: Array.isArray(funds?.borrowingRecords) ? funds.borrowingRecords : [],
  };
}

function text(value, label, required = false, limit = 100) {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || value.trim().length > limit || (required && !value.trim())) throw new Error(`${label}不正确`);
  return value.trim();
}

function borrowerData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('借还人数据不正确');
  if (Object.keys(data).some(key => !BORROWER_DATA_FIELDS.includes(key))) throw new Error('借还人数据包含不支持字段');
  const name = text(data.name, '姓名', true, 50);
  const phone = text(data.phone, '电话', false, 20);
  if (phone && !/^[0-9+\-() ]{3,20}$/.test(phone)) throw new Error('电话格式不正确');
  const cardNumber = text(data.cardNumber, '银行卡号', false, 30);
  if (!STATUSES.includes(data.status)) throw new Error('借还人状态不正确');
  return { name, phone, cardNumber, status: data.status };
}

function identityKey(borrower) {
  return `${borrower.name}::${borrower.cardNumber || borrower.cardLast4 || ''}`;
}

export function borrowingState(payload) {
  const funds = fundsState(payload);
  return { borrowers: structuredClone(borrowingCollections(funds).borrowers) };
}

function normalizeBorrower(borrower) {
  const next = { ...borrower, phone: borrower.phone ?? '', cardNumber: borrower.cardNumber ?? borrower.cardLast4 ?? '' };
  delete next.cardLast4;
  delete next.bank;
  return next;
}

export function borrowersView(payload, userId) {
  if (!hasAnyPermission(payload, userId, ['borrowingView', 'borrowingEdit'])) throw forbidden('无权查看借还人');
  const funds = fundsState(payload);
  return { borrowers: structuredClone(borrowingCollections(funds).borrowers.map(normalizeBorrower)), version: funds?.version ?? 0 };
}

export function saveBorrower(payload, userId, command) {
  requireAnyPermission(payload, userId, ['borrowingEdit']);
  if (!command || command.type !== 'borrowing.borrower.save') throw new Error('借还人命令不正确');
  if (typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 200) throw new Error('操作编号不正确');
  const current = baseFunds(payload);
  const { borrowers } = borrowingCollections(current);
  const hash = fingerprint({ userId, command });
  const operations = current.borrowingOperations && typeof current.borrowingOperations === 'object' ? current.borrowingOperations : {};
  const previous = Object.hasOwn(operations, command.operationId) ? operations[command.operationId] : null;
  if (previous) {
    if (previous.fingerprint !== hash) throw new Error('操作编号已用于不同请求');
    return { payload, result: structuredClone(previous.result), replay: true };
  }
  if (command.version !== current.version || current.version === Number.MAX_SAFE_INTEGER) throw new Error('资金数据版本已变化，请刷新后重试');
  const data = borrowerData(command.data);
  const before = command.data.id ? borrowers.find(item => item.id === command.data.id) : null;
  if (command.data.id && !before) throw new Error('借还人不存在');
  if (before && (command.data.version !== before.version || before.version === Number.MAX_SAFE_INTEGER)) throw new Error('借还人版本已变化，请刷新后重试');
  if (!before && command.data.version != null) throw new Error('新增借还人不能指定版本');
  const sameIdentity = borrowers.some(item => item.id !== before?.id && identityKey(item) === identityKey({ ...data }));
  if (sameIdentity) throw new Error('同一姓名与银行卡号的借还人已存在');
  const now = new Date().toISOString();
  const borrower = {
    ...data,
    id: before?.id || randomUUID(),
    version: (before?.version || 0) + 1,
    createdBy: before?.createdBy || userId,
    createdAt: before?.createdAt || now,
    updatedBy: userId,
    updatedAt: now,
  };
  const next = structuredClone(current);
  next.borrowers = before ? next.borrowers.map(item => item.id === before.id ? borrower : item) : [...borrowers, borrower];
  next.borrowingOperations = { ...operations, [command.operationId]: { fingerprint: hash, result: { version: next.version + 1, borrower: structuredClone(borrower) } } };
  next.audit = Array.isArray(next.audit) ? next.audit : [];
  next.version = current.version + 1;
  next.audit.push({ id: randomUUID(), kind: 'borrowing.borrower.save', actorId: userId, at: now, before: before ? structuredClone(before) : null, after: structuredClone(borrower) });
  return { payload: { ...payload, funds: next }, result: { version: next.version, borrower: structuredClone(borrower) }, replay: false };
}

export function removeBorrower(payload, userId, command) {
  requireAnyPermission(payload, userId, ['borrowingEdit']);
  if (!command || command.type !== 'borrowing.borrower.remove') throw new Error('借还人命令不正确');
  if (typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 200) throw new Error('操作编号不正确');
  const current = baseFunds(payload);
  const { borrowers, records } = borrowingCollections(current);
  const operations = current.borrowingOperations && typeof current.borrowingOperations === 'object' ? current.borrowingOperations : {};
  const hash = fingerprint({ userId, command });
  const previous = Object.hasOwn(operations, command.operationId) ? operations[command.operationId] : null;
  if (previous) {
    if (previous.fingerprint !== hash) throw new Error('操作编号已用于不同请求');
    return { payload, result: structuredClone(previous.result), replay: true };
  }
  if (command.version !== current.version || current.version === Number.MAX_SAFE_INTEGER) throw new Error('资金数据版本已变化，请刷新后重试');
  const before = borrowers.find(item => item.id === command.borrowerId);
  if (!before) throw new Error('借还人不存在');
  if (command.borrowerVersion !== before.version) throw new Error('借还人版本已变化，请刷新后重试');
  const referenced = records.some(record => record && record.borrowerId === before.id && record.status !== 'deleted');
  const now = new Date().toISOString();
  const next = structuredClone(current);
  next.audit = Array.isArray(next.audit) ? next.audit : [];
  let action;
  if (referenced) {
    if (before.status === '停用') throw new Error('借还人已停用');
    const borrower = { ...before, status: '停用', version: before.version + 1, updatedBy: userId, updatedAt: now };
    next.borrowers = borrowers.map(item => item.id === before.id ? borrower : item);
    action = 'disabled';
    next.borrowingOperations = { ...operations, [command.operationId]: { fingerprint: hash, result: { version: next.version + 1, action, borrower: structuredClone(borrower) } } };
    next.audit.push({ id: randomUUID(), kind: 'borrowing.borrower.disable', actorId: userId, at: now, before: structuredClone(before), after: structuredClone(borrower) });
  } else {
    next.borrowers = borrowers.filter(item => item.id !== before.id);
    action = 'deleted';
    next.borrowingOperations = { ...operations, [command.operationId]: { fingerprint: hash, result: { version: next.version + 1, action, borrower: structuredClone(before) } } };
    next.audit.push({ id: randomUUID(), kind: 'borrowing.borrower.delete', actorId: userId, at: now, before: structuredClone(before), after: null });
  }
  next.version = current.version + 1;
  const result = { version: next.version, action, borrower: structuredClone(action === 'disabled' ? next.borrowers.find(item => item.id === before.id) : before) };
  return { payload: { ...payload, funds: next }, result, replay: false };
}
const RECORD_TYPES = ['借出', '收回', '借入', '归还'];
const RECORD_DATA_FIELDS = ['id', 'version', 'type', 'borrowerId', 'amountMinor', 'accountId', 'occurredOn', 'externalDocNumber', 'note', 'attachments'];

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

function recordData(data, payload) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('借款记录数据不正确');
  if (Object.keys(data).some(key => !RECORD_DATA_FIELDS.includes(key))) throw new Error('借款记录数据包含不支持字段');
  if (!RECORD_TYPES.includes(data.type)) throw new Error('借款类型不正确');
  if (!Number.isSafeInteger(data.amountMinor) || data.amountMinor <= 0) throw new Error('借款金额须为正数（精确到分）');
  const occurredOn = text(data.occurredOn, '发生日期', true, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(occurredOn) || new Date(occurredOn).toISOString().slice(0, 10) !== occurredOn) throw new Error('发生日期不正确');
  if (occurredOn > today()) throw new Error('发生日期不能晚于今天');
  const accounts = fundsAccountStateSafe(payload).accounts;
  const account = accounts.find(item => item.id === data.accountId);
  if (!account) throw new Error('所选资金账户不存在');
  if (!account.enabled) throw new Error('所选资金账户已停用');
  if (occurredOn < account.openingDate) throw new Error('发生日期不能早于资金账户期初日期');
  const borrower = borrowingCollections(fundsState(payload)).borrowers.find(item => item.id === data.borrowerId);
  if (!borrower) throw new Error('借还人不存在');
  if (borrower.status !== '启用') throw new Error('借还人已停用，不能新增借款记录');
  if (!Array.isArray(data.attachments) || data.attachments.length === 0) throw new Error('请至少上传一份凭证');
  const attachments = data.attachments.map(item => {
    if (!item || typeof item.id !== 'string' || !item.id || typeof item.url !== 'string' || !item.url) throw new Error('附件格式不正确');
    return { id: item.id, name: typeof item.name === 'string' ? item.name : '', url: item.url };
  });
  return {
    type: data.type,
    borrowerId: borrower.id,
    borrowerName: borrower.name,
    borrowerCardNumber: borrower.cardNumber || borrower.cardLast4 || '',
    amountMinor: data.amountMinor,
    accountId: account.id,
    occurredOn,
    externalDocNumber: text(data.externalDocNumber, '外部借条号', false, 100),
    note: text(data.note, '备注', false, 500),
    attachments,
  };
}

function fundsAccountStateSafe(payload) {
  const funds = fundsState(payload);
  const accounts = Array.isArray(funds?.accounts) ? funds.accounts : [];
  return { accounts };
}

export function borrowingOptionsView(payload, userId) {
  if (!hasAnyPermission(payload, userId, ['borrowingView', 'borrowingEdit'])) throw forbidden('无权查看借还人');
  const funds = fundsState(payload);
  return {
    borrowers: structuredClone(borrowingCollections(funds).borrowers),
    accounts: (Array.isArray(funds?.accounts) ? funds.accounts : []).map(item => ({ id: item.id, name: item.name, kind: item.kind, enabled: item.enabled, openingDate: item.openingDate })),
    today: today(),
    version: funds?.version ?? 0,
  };
}

export function borrowingRecordsView(payload, userId) {
  if (!hasAnyPermission(payload, userId, ['borrowingView', 'borrowingEdit'])) throw forbidden('无权查看借款记录');
  const funds = fundsState(payload);
  const borrowers = borrowingCollections(funds).borrowers;
  const records = structuredClone(borrowingCollections(funds).records)
    .sort((a, b) => (b.occurredOn || '').localeCompare(a.occurredOn || '') || String(b.recordNumber || '').localeCompare(String(a.recordNumber || '')));
  return { records, borrowers, accounts: (Array.isArray(funds?.accounts) ? funds.accounts : []).map(item => ({ id: item.id, name: item.name, enabled: item.enabled, openingDate: item.openingDate })), today: today(), version: funds?.version ?? 0 };
}

export function saveBorrowingRecord(payload, userId, command) {
  requireAnyPermission(payload, userId, ['borrowingEdit']);
  if (!command || command.type !== 'borrowing.record.save') throw new Error('借款记录命令不正确');
  if (typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 200) throw new Error('操作编号不正确');
  const current = baseFunds(payload);
  const { records } = borrowingCollections(current);
  const hash = fingerprint({ userId, command });
  const operations = current.borrowingOperations && typeof current.borrowingOperations === 'object' ? current.borrowingOperations : {};
  const previous = Object.hasOwn(operations, command.operationId) ? operations[command.operationId] : null;
  if (previous) {
    if (previous.fingerprint !== hash) throw new Error('操作编号已用于不同请求');
    return { payload, result: structuredClone(previous.result), replay: true };
  }
  if (command.version !== current.version || current.version === Number.MAX_SAFE_INTEGER) throw new Error('资金数据版本已变化，请刷新后重试');
  const data = recordData(command.data, payload);
  const before = command.data.id ? records.find(item => item.id === command.data.id) : null;
  if (command.data.id && !before) throw new Error('借款记录不存在');
  if (before && (command.data.version !== before.version || before.version === Number.MAX_SAFE_INTEGER)) throw new Error('借款记录版本已变化，请刷新后重试');
  // 票 07：已入账的借款记录可以修改——先作废原资金事件（余额变负则拒绝），再按新值补记。
  if (!before && command.data.version != null) throw new Error('新增借款记录不能指定版本');
  const now = new Date().toISOString();
  const record = {
    ...data,
    id: before?.id || randomUUID(),
    version: (before?.version || 0) + 1,
    // 票 04：借款记录保存即入账，直接落成已入账状态。
    status: 'verified',
    reviewVersion: before?.reviewVersion || 0,
    createdBy: before?.createdBy || userId,
    createdAt: before?.createdAt || now,
    updatedBy: userId,
    updatedAt: now,
  };
  const next = structuredClone(current);
  next.borrowingRecords = before ? next.borrowingRecords.map(item => item.id === before.id ? record : item) : [...records, record];
  next.borrowingOperations = { ...operations, [command.operationId]: { fingerprint: hash, result: { version: next.version + 1, record: structuredClone(record) } } };
  next.audit = Array.isArray(next.audit) ? next.audit : [];
  next.audit.push({ id: randomUUID(), kind: 'borrowing.record.save', actorId: userId, at: now, before: before ? structuredClone(before) : null, after: structuredClone(record) });
  next.version = current.version + 1;
  const fundsPayload = { ...payload, funds: next };
  const previousEvent = before ? activeFundsEvent(payload, 'borrowing', `borrowing:${before.id}`) : null;
  if (previousEvent) voidSourceFunds(fundsPayload, userId, { sourceType: 'borrowing', sourceId: `borrowing:${before.id}`, reason: '修改借款记录' });
  const posted = postBorrowingRecord(fundsPayload, userId, record, previousEvent
    ? { operationId: `borrowing:${record.id}:${command.operationId}`, sourceVersion: previousEvent.sourceVersion + 1 }
    : {});
  protectReconciledFundsHistory(payload, posted.payload);
  return { ...posted, result: { version: posted.payload.funds.version, record: structuredClone(record) } };
}

const methodByKind = { bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' };

// 票 04：借款记录登记保存即入账。借款证据只收记录自己的稳定事实，
// 方向按类型判定，付款方式由账户种类决定。
// 票 07：修改已入账记录时带上新的资金操作编号与递增后的来源版本；新登记走默认值。
function postBorrowingRecord(payload, userId, record, options = /** @type {{ operationId?: string, sourceVersion?: number }} */ ({})) {
  const { operationId, sourceVersion } = options;
  const account = fundsAccountState(payload).accounts.find(item => item.id === record.accountId);
  const direction = ['收回', '借入'].includes(record.type) ? 'in' : 'out';
  const sourceId = `borrowing:${record.id}`;
  const evidence = previewFundsHistory(payload, { includePosted: true, omitRecordNumbers: true })
    .pending.find(item => item.sourceType === 'borrowing' && item.sourceId === sourceId);
  // 借款记录本身没有付款方式（方式由账户种类决定），预览 facts.method 恒为 null，
  // 只要求证据存在，不按 methodEvidenceMissing 拦。
  if (!evidence) throw new Error('借款证据不完整，未执行资金入账');
  const amountMinor = record.amountMinor;
  const posted = postFundsEvent(payload, userId, {
    type: 'funds.post', operationId: operationId || `borrowing:${record.id}`, version: fundsAccountState(payload).version,
    sourceVersion: sourceVersion || 1, splits: [{ accountId: record.accountId, amountMinor }],
  }, {
    type: 'borrowing', id: sourceId, version: sourceVersion || 1, direction, amountMinor,
    occurredOn: record.occurredOn, method: methodByKind[account.kind], permissions: ['borrowingEdit'],
    allocations: [{ sourceId: record.id, amountMinor }], evidenceFingerprint: evidence.fingerprint,
  });
  if (!posted.replay) posted.payload.funds.events.at(-1).evidenceFingerprint = evidence.fingerprint;
  return posted;
}

export function removeBorrowingRecord(payload, userId, command) {
  requireAnyPermission(payload, userId, ['borrowingEdit']);
  if (!command || command.type !== 'borrowing.record.delete') throw new Error('借款记录命令不正确');
  if (typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 200) throw new Error('操作编号不正确');
  const current = baseFunds(payload);
  const { records } = borrowingCollections(current);
  const hash = fingerprint({ userId, command });
  const operations = current.borrowingOperations && typeof current.borrowingOperations === 'object' ? current.borrowingOperations : {};
  const previous = Object.hasOwn(operations, command.operationId) ? operations[command.operationId] : null;
  if (previous) {
    if (previous.fingerprint !== hash) throw new Error('操作编号已用于不同请求');
    return { payload, result: structuredClone(previous.result), replay: true };
  }
  if (command.version !== current.version || current.version === Number.MAX_SAFE_INTEGER) throw new Error('资金数据版本已变化，请刷新后重试');
  const before = records.find(item => item.id === command.recordId);
  if (!before) throw new Error('借款记录不存在');
  if (command.recordVersion !== before.version) throw new Error('借款记录版本已变化，请刷新后重试');
  // 票 07：已入账的借款记录可以删除——先作废原资金事件（余额变负则拒绝），再删记录。
  const now = new Date().toISOString();
  const next = structuredClone(current);
  next.borrowingRecords = next.borrowingRecords.filter(item => item.id !== before.id);
  next.borrowingOperations = { ...operations, [command.operationId]: { fingerprint: hash, result: { version: next.version + 1, recordId: before.id } } };
  next.audit = Array.isArray(next.audit) ? next.audit : [];
  next.audit.push({ id: randomUUID(), kind: 'borrowing.record.delete', actorId: userId, at: now, before: structuredClone(before), after: null });
  next.version = current.version + 1;
  const fundsPayload = { ...payload, funds: next };
  voidSourceFunds(fundsPayload, userId, { sourceType: 'borrowing', sourceId: `borrowing:${before.id}`, reason: '删除借款记录' });
  protectReconciledFundsHistory(payload, fundsPayload);
  return { payload: fundsPayload, result: { version: next.version, recordId: before.id }, replay: false };
}
