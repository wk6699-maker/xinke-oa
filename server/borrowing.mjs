import { createHash, randomUUID } from 'node:crypto';
import { hasAnyPermission, requireAnyPermission } from './access.mjs';

const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const forbidden = message => Object.assign(new Error(message), { status: 403 });

const BORROWER_DATA_FIELDS = ['id', 'version', 'name', 'cardLast4', 'bank', 'status'];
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
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('借款人员数据不正确');
  if (Object.keys(data).some(key => !BORROWER_DATA_FIELDS.includes(key))) throw new Error('借款人员数据包含不支持字段');
  const name = text(data.name, '姓名', true, 50);
  const cardLast4 = text(data.cardLast4, '银行卡号末四位', false, 4);
  if (cardLast4 && !/^\d{4}$/.test(cardLast4)) throw new Error('银行卡号只允许填写末四位');
  const bank = text(data.bank, '开户行', false, 50);
  if (!STATUSES.includes(data.status)) throw new Error('借款人员状态不正确');
  return { name, cardLast4, bank, status: data.status };
}

function identityKey(borrower) {
  return `${borrower.name}::${borrower.cardLast4 || ''}`;
}

export function borrowingState(payload) {
  const funds = fundsState(payload);
  return { borrowers: structuredClone(borrowingCollections(funds).borrowers) };
}

export function borrowersView(payload, userId) {
  if (!hasAnyPermission(payload, userId, ['borrowingView', 'borrowingEdit'])) throw forbidden('无权查看借款人员');
  const funds = fundsState(payload);
  return { borrowers: structuredClone(borrowingCollections(funds).borrowers), version: funds?.version ?? 0 };
}

export function saveBorrower(payload, userId, command) {
  requireAnyPermission(payload, userId, ['borrowingEdit']);
  if (!command || command.type !== 'borrowing.borrower.save') throw new Error('借款人员命令不正确');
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
  if (command.data.id && !before) throw new Error('借款人员不存在');
  if (before && (command.data.version !== before.version || before.version === Number.MAX_SAFE_INTEGER)) throw new Error('借款人员版本已变化，请刷新后重试');
  if (!before && command.data.version != null) throw new Error('新增借款人不能指定版本');
  const sameIdentity = borrowers.some(item => item.id !== before?.id && identityKey(item) === identityKey({ ...data }));
  if (sameIdentity) throw new Error('同一姓名与银行卡号末四位的借款人已存在');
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
  if (!command || command.type !== 'borrowing.borrower.remove') throw new Error('借款人员命令不正确');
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
  if (!before) throw new Error('借款人员不存在');
  if (command.borrowerVersion !== before.version) throw new Error('借款人员版本已变化，请刷新后重试');
  const referenced = records.some(record => record && record.borrowerId === before.id && record.status !== 'deleted');
  const now = new Date().toISOString();
  const next = structuredClone(current);
  next.audit = Array.isArray(next.audit) ? next.audit : [];
  let action;
  if (referenced) {
    if (before.status === '停用') throw new Error('借款人已停用');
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
