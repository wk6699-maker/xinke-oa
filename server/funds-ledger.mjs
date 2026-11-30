import { createHash, randomUUID } from 'node:crypto';
import { fundsAccountState, requireFundsAccount } from './funds-accounts.mjs';
import { permits } from './inventory.mjs';

const sourceTypes = ['customerReceipt', 'supplierPayment', 'costPayment', 'customerRefund', 'supplierRefund', 'payrollPayment', 'dailyExpensePayment', 'borrowing'];
const fail = message => { throw new Error(message); };
const safe = value => {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) fail('资金金额超出安全范围');
  return Number(value);
};
const amount = value => {
  if (!Number.isSafeInteger(value) || value <= 0) fail('资金金额须为正整数分');
  return value;
};
const date = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) fail('实际收付日期不正确');
  return value;
};
function begin(payload, userId, command, type, extra) {
  const user = payload.users?.find(item => item.id === userId && item.status === '正常');
  if (!user) throw Object.assign(new Error('资金操作用户不可用'), { status: 403 });
  if (!command || command.type !== type || typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 200) fail('资金命令不正确');
  const current = fundsAccountState(payload);
  const fingerprint = createHash('sha256').update(JSON.stringify({ userId, command, extra })).digest('hex');
  const previous = Object.hasOwn(current.operations, command.operationId) ? current.operations[command.operationId] : null;
  if (previous) {
    if (previous.fingerprint !== fingerprint) fail('资金操作ID已用于不同请求');
    return { replay: true, payload, result: structuredClone(previous.result) };
  }
  if (command.version !== current.version || current.version === Number.MAX_SAFE_INTEGER) fail('资金版本已变化或达到上限');
  return { current, fingerprint, next: structuredClone(current), now: new Date().toISOString() };
}
function commit(payload, userId, command, transition, events, entries, reason = '') {
  const { next, now, fingerprint } = transition;
  next.events = [...(next.events || []), ...events];
  next.entries.push(...entries);
  next.version++;
  next.audit.push({ id: randomUUID(), actorId: userId, at: now, type: command.type, reason, eventIds: events.map(event => event.id) });
  const result = { version: next.version, eventIds: events.map(event => event.id) };
  Object.defineProperty(next.operations, command.operationId, { value: { fingerprint, result: structuredClone(result) }, enumerable: true, configurable: true, writable: true });
  return { payload: { ...payload, funds: next }, result, replay: false };
}

export function fundsBalanceMinor(payload, accountId, asOf) {
  const state = fundsAccountState(payload);
  const account = state.accounts.find(item => item.id === accountId);
  if (!account) fail('资金账户不存在');
  if (asOf != null && date(asOf) < account.openingDate) fail('查询日期早于账户期初日期');
  let balance = BigInt(account.openingBalanceMinor);
  for (const entry of state.entries) {
    if (entry.accountId !== accountId || entry.affectsBalance === false || asOf && entry.occurredOn > asOf) continue;
    if (!Number.isSafeInteger(entry.amountMinor) || typeof entry.occurredOn !== 'string' || entry.occurredOn < account.openingDate) fail('资金分录结构异常');
    balance += BigInt(entry.amountMinor);
  }
  return safe(balance);
}

function ensureCoverage(payload, entries, occurredOn) {
  const state = fundsAccountState(payload);
  for (const accountId of new Set(entries.filter(entry => entry.amountMinor < 0 && entry.affectsBalance).map(entry => entry.accountId))) {
    const dates = new Set([occurredOn, ...[...state.entries, ...entries].filter(entry => entry.accountId === accountId && entry.affectsBalance !== false && entry.occurredOn >= occurredOn).map(entry => entry.occurredOn)]);
    for (const day of dates) {
      const delta = entries.filter(entry => entry.accountId === accountId && entry.affectsBalance && entry.occurredOn <= day).reduce((sum, entry) => sum + BigInt(entry.amountMinor), 0n);
      if (BigInt(fundsBalanceMinor(payload, accountId, day)) + delta < 0n) fail('账户余额不足，请先核实漏记收入或受控修正期初余额');
    }
  }
  for (const accountId of new Set(entries.map(entry => entry.accountId))) {
    const delta = entries.filter(entry => entry.accountId === accountId && entry.affectsBalance).reduce((sum, entry) => sum + BigInt(entry.amountMinor), 0n);
    safe(BigInt(fundsBalanceMinor(payload, accountId)) + delta);
  }
}

// Only business services may supply the trusted source after authorizing and executing it.
// Do not expose this function as an HTTP command accepting a client-supplied source.
export function postFundsEvent(payload, userId, command, source) {
  if (source?.historical != null && typeof source.historical !== 'boolean') fail('历史核实标记不正确');
  if (!source || !sourceTypes.includes(source.type) || typeof source.id !== 'string' || !source.id || !Number.isSafeInteger(source.version) || source.version < 1 || !Array.isArray(source.permissions) || !source.permissions.length) fail('实际收付来源不正确');
  const user = payload.users?.find(item => item.id === userId && item.status === '正常');
  if (!user || user.role !== '管理员' && source.permissions.some(permission => !permits(payload, userId, permission))) throw Object.assign(new Error('无来源业务付款权限'), { status: 403 });
  const transition = begin(payload, userId, command, source.historical ? 'funds.reconcile' : 'funds.post', source);
  if (transition.replay) {
    for (const split of command.splits || []) requireFundsAccount(payload, userId, split.accountId, source.historical ? 'reconcile' : 'post');
    return transition;
  }
  const total = amount(source.amountMinor);
  const occurredOn = date(source.occurredOn);
  if (!['in', 'out'].includes(source.direction) || typeof source.method !== 'string' || !source.method || source.method === '来往顶账') fail('实际收付方式或方向不正确');
  if (!Array.isArray(source.allocations) || !source.allocations.length || source.allocations.some(item => !item || typeof item.sourceId !== 'string' || !item.sourceId)) fail('业务分配不正确');
  if (new Set(source.allocations.map(item => item.sourceId)).size !== source.allocations.length) fail('业务分配来源重复');
  if (source.allocations.reduce((sum, item) => sum + BigInt(amount(item.amountMinor)), 0n) !== BigInt(total)) fail('业务分配金额与实际收付总额不一致');
  // A revoked reconciliation keeps its original event; only an unreversed event blocks re-posting.
  const reversed = new Set((transition.current.events || []).filter(event => event.type === 'fundsReconciliationReversal').map(event => event.reversesEventId));
  if ((transition.current.events || []).some(event => event.sourceType === source.type && event.sourceId === source.id && event.type !== 'fundsReconciliationReversal' && !reversed.has(event.id))) fail('实际收付来源已经入账');
  if (command.sourceVersion !== source.version) fail('实际收付来源版本已变化');
  const splits = command.splits;
  if (!Array.isArray(splits) || !splits.length || splits.some(split => !split || typeof split.accountId !== 'string') || new Set(splits.map(split => split.accountId)).size !== splits.length) fail('账户分配不正确或重复');
  if (splits.reduce((sum, split) => sum + BigInt(amount(split.amountMinor)), 0n) !== BigInt(total)) fail('账户分配金额与实际收付总额不一致');
  const event = { id: randomUUID(), version: 1, sourceType: source.type, sourceId: source.id, sourceVersion: source.version, direction: source.direction, amountMinor: total, occurredOn, method: source.method, historical: source.historical === true, allocations: structuredClone(source.allocations), actorId: userId, at: transition.now };
  const entries = splits.map(split => {
    const account = requireFundsAccount(payload, userId, split.accountId, source.historical ? 'reconcile' : 'post');
    if (!source.historical && occurredOn < account.openingDate) fail('新增实际收付日期不能早于账户期初日期');
    return { id: randomUUID(), eventId: event.id, accountId: account.id, occurredOn, amountMinor: split.amountMinor * (source.direction === 'in' ? 1 : -1), affectsBalance: occurredOn >= account.openingDate, kind: source.direction === 'in' ? 'income' : 'expense' };
  });
  if (!source.historical || source.requireCoverage === true) ensureCoverage(payload, entries, occurredOn);
  else for (const entry of entries) safe(BigInt(fundsBalanceMinor(payload, entry.accountId)) + (entry.affectsBalance ? BigInt(entry.amountMinor) : 0n));
  return commit(payload, userId, command, transition, [event], entries);
}

export function transferFunds(payload, userId, command) {
  const transition = begin(payload, userId, command, 'funds.transfer');
  if (transition.replay) {
    requireFundsAccount(payload, userId, command.data?.fromAccountId, 'transfer');
    requireFundsAccount(payload, userId, command.data?.toAccountId, 'transfer');
    return transition;
  }
  const data = command.data;
  if (!data || Object.keys(data).some(key => !['fromAccountId', 'toAccountId', 'amountMinor', 'feeMinor', 'occurredOn', 'note'].includes(key))) fail('内部转账数据不正确');
  const from = requireFundsAccount(payload, userId, data.fromAccountId, 'transfer');
  const to = requireFundsAccount(payload, userId, data.toAccountId, 'transfer');
  if (from.id === to.id || from.currency !== to.currency) fail('内部转账须为不同且同币种账户');
  const occurredOn = date(data.occurredOn);
  if (occurredOn < from.openingDate || occurredOn < to.openingDate) fail('转账日期不能早于账户期初日期');
  const total = amount(data.amountMinor);
  const fee = data.feeMinor ?? 0;
  if (!Number.isSafeInteger(fee) || fee < 0) fail('转账手续费须为非负整数分');
  safe(BigInt(total) + BigInt(fee));
  if (typeof data.note !== 'string' || data.note.length > 500) fail('转账备注不正确');
  const event = { id: randomUUID(), version: 1, type: 'transfer', fromAccountId: from.id, toAccountId: to.id, amountMinor: total, feeMinor: fee, occurredOn, note: data.note.trim(), actorId: userId, at: transition.now };
  const entries = [
    { id: randomUUID(), eventId: event.id, accountId: from.id, occurredOn, amountMinor: -total, affectsBalance: true, kind: 'transferOut' },
    { id: randomUUID(), eventId: event.id, accountId: to.id, occurredOn, amountMinor: total, affectsBalance: true, kind: 'transferIn' },
    ...(fee ? [{ id: randomUUID(), eventId: event.id, accountId: from.id, occurredOn, amountMinor: -fee, affectsBalance: true, kind: 'expense', category: 'transferFee' }] : []),
  ];
  ensureCoverage(payload, entries, occurredOn);
  return commit(payload, userId, command, transition, [event], entries);
}

// Transfer corrections retain the original entries and commit reversal/replacement together.
export function correctFundsTransfer(payload, userId, command) {
  if (!permits(payload, userId, 'fundsTransfersView')) throw Object.assign(new Error('无转账记录操作权限'), { status: 403 });
  const transition = begin(payload, userId, command, 'funds.transfer.correct');
  const state = fundsAccountState(payload);
  const original = (state.events || []).find(event => event.id === command.eventId && event.type === 'transfer');
  if (!original) fail('原转账记录不存在');
  const originalEntries = state.entries.filter(entry => entry.eventId === original.id);
  if (!originalEntries.length) fail('原转账分录不存在');
  for (const entry of originalEntries) requireFundsAccount(payload, userId, entry.accountId, 'correct');
  if (command.replacement != null) {
    requireFundsAccount(payload, userId, command.replacement.fromAccountId, 'correct');
    requireFundsAccount(payload, userId, command.replacement.toAccountId, 'correct');
  }
  if (transition.replay) {
    if (command.replacement) {
      requireFundsAccount(payload, userId, command.replacement.fromAccountId, 'transfer');
      requireFundsAccount(payload, userId, command.replacement.toAccountId, 'transfer');
    }
    return transition;
  }
  if (typeof command.reason !== 'string' || !command.reason.trim() || command.reason.length > 500) fail('冲销更正必须填写原因');
  if (command.eventVersion !== original.version) fail('原转账版本已变化');
  if ((state.events || []).some(event => event.reversesEventId === original.id)) fail('原转账已经冲销');
  const reversal = { id: randomUUID(), version: 1, type: 'transferReversal', reversesEventId: original.id, actorId: userId, at: transition.now, reason: command.reason.trim() };
  const entries = originalEntries.map(entry => ({ ...entry, id: randomUUID(), eventId: reversal.id, reversesEntryId: entry.id, amountMinor: -entry.amountMinor, kind: 'reversal' }));
  const events = [reversal];
  if (command.replacement != null) {
    const candidate = { ...payload, funds: { ...state, entries: [...state.entries, ...entries] } };
    const replaced = transferFunds(candidate, userId, { type: 'funds.transfer', operationId: randomUUID(), version: state.version, data: command.replacement });
    const replacementEvent = replaced.payload.funds.events.at(-1);
    replacementEvent.correctsEventId = original.id;
    events.push(replacementEvent);
    entries.push(...replaced.payload.funds.entries.slice(candidate.funds.entries.length));
  }
  ensureCoverage(payload, entries, entries.reduce((earliest, entry) => entry.occurredOn < earliest ? entry.occurredOn : earliest, original.occurredOn));
  return commit(payload, userId, command, transition, events, entries, command.reason.trim());
}

const correctionPermissions = {
  customerReceipt: ['payment', 'paymentEdit'], customerRefund: ['customerRefunds', 'customerRefundEdit'],
  supplierPayment: ['supplierPurchaseView', 'supplierPaymentCreate', 'inventoryCost'],
  supplierRefund: ['supplierReturnView', 'supplierRefundCreate', 'inventoryCost'],
  costPayment: ['costPaymentStatistics', 'costPaymentEdit'], payrollPayment: ['payroll', 'payrollPay'],
  dailyExpensePayment: ['dailyExpenses', 'dailyExpensePay'],
};

export function requireFundsCorrectionSource(payload, userId, event) {
  const user = payload.users?.find(item => item.id === userId && item.status === '正常');
  const permissions = correctionPermissions[event?.sourceType];
  if (!user || !permissions || user.role !== '管理员' && !permissions.every(permission => permits(payload, userId, permission))) {
    throw Object.assign(new Error('无来源业务更正权限'), { status: 403 });
  }
}

// Account-only correction. Business amount, date, method and original evidence remain immutable.
export function reallocateFundsEvent(payload, userId, command) {
  if (!command || Object.keys(command).some(key => !['type', 'operationId', 'version', 'eventId', 'eventVersion', 'reason', 'splits'].includes(key))) fail('账户更正字段不正确');
  const transition = begin(payload, userId, command, 'funds.event.reallocate');
  const state = fundsAccountState(payload);
  const original = (state.events || []).find(event => event.id === command.eventId && sourceTypes.includes(event.sourceType) && !event.reversesEventId);
  if (!original) fail('原收付记录不存在');
  requireFundsCorrectionSource(payload, userId, original);
  const originalEntries = state.entries.filter(entry => entry.eventId === original.id);
  if (!originalEntries.length || originalEntries.some(entry => !['income', 'expense'].includes(entry.kind))) fail('原收付分录异常');
  if (!['in', 'out'].includes(original.direction) || originalEntries.some(entry => !Number.isSafeInteger(entry.amountMinor) || entry.amountMinor === 0 || entry.occurredOn !== original.occurredOn || (entry.amountMinor > 0) !== (original.direction === 'in')) || originalEntries.reduce((sum, entry) => sum + BigInt(Math.abs(entry.amountMinor)), 0n) !== BigInt(amount(original.amountMinor))) fail('原收付金额或方向异常');
  for (const entry of originalEntries) {
    requireFundsAccount(payload, userId, entry.accountId, 'view');
    requireFundsAccount(payload, userId, entry.accountId, 'correct');
  }
  if (!Array.isArray(command.splits) || !command.splits.length || new Set(command.splits.map(split => split?.accountId)).size !== command.splits.length) fail('更正账户分配不正确或重复');
  for (const split of command.splits) {
    if (!split || Object.keys(split).some(key => !['accountId', 'amountMinor'].includes(key))) fail('更正账户分配字段不正确');
    requireFundsAccount(payload, userId, split?.accountId, 'view');
    requireFundsAccount(payload, userId, split.accountId, 'correct');
    requireFundsAccount(payload, userId, split.accountId, original.historical ? 'reconcile' : 'post');
  }
  if (transition.replay) return transition;
  if (typeof command.reason !== 'string' || !command.reason.trim() || command.reason.length > 500) fail('账户更正必须填写原因');
  if (command.eventVersion !== original.version) fail('原收付版本已变化');
  if ((state.events || []).some(event => event.reversesEventId === original.id)) fail('原收付已经冲销');
  if (command.splits.reduce((sum, split) => sum + BigInt(amount(split.amountMinor)), 0n) !== BigInt(amount(original.amountMinor))) fail('更正账户金额与原收付总额不一致');
  const previousSplits = new Map(originalEntries.map(entry => [entry.accountId, Math.abs(entry.amountMinor)]));
  if (command.splits.length === previousSplits.size && command.splits.every(split => previousSplits.get(split.accountId) === split.amountMinor)) fail('账户分配没有变化');
  const reversal = { id: randomUUID(), version: 1, type: 'accountReallocationReversal', reversesEventId: original.id, sourceType: original.sourceType, sourceId: original.sourceId, reason: command.reason.trim(), actorId: userId, at: transition.now };
  const replacement = { ...structuredClone(original), id: randomUUID(), correctsEventId: original.id, reason: command.reason.trim(), actorId: userId, at: transition.now };
  const entries = originalEntries.map(entry => ({ ...entry, id: randomUUID(), eventId: reversal.id, reversesEntryId: entry.id, amountMinor: -entry.amountMinor, kind: 'reversal' }));
  for (const split of command.splits) {
    const account = state.accounts.find(item => item.id === split.accountId);
    if (!original.historical && original.occurredOn < account.openingDate) fail('实际收付日期不能早于替换账户期初日期');
    entries.push({ id: randomUUID(), eventId: replacement.id, accountId: account.id, occurredOn: original.occurredOn, amountMinor: split.amountMinor * (original.direction === 'in' ? 1 : -1), affectsBalance: original.occurredOn >= account.openingDate, kind: original.direction === 'in' ? 'income' : 'expense' });
  }
  ensureCoverage(payload, entries, original.occurredOn);
  return commit(payload, userId, command, transition, [reversal, replacement], entries, command.reason.trim());
}

// Trusted business services only: source facts must come from a validated business candidate.
export function replaceFundsBusinessEvent(payload, userId, command, source) {
  if (!command || Object.keys(command).some(key => !['type', 'operationId', 'version', 'eventId', 'eventVersion', 'reason', 'splits'].includes(key))) fail('金额更正字段不正确');
  const transition = begin(payload, userId, command, 'funds.event.replaceApproved', source);
  const state = fundsAccountState(payload);
  const original = (state.events || []).find(event => event.id === command.eventId && !event.reversesEventId && sourceTypes.includes(event.sourceType));
  if (!original || original.historical) fail('原实际付款不存在或属于历史核实');
  requireFundsCorrectionSource(payload, userId, original);
  if (!source || source.type !== original.sourceType || source.id !== original.sourceId || source.direction !== original.direction || source.occurredOn !== original.occurredOn || source.method !== original.method || typeof source.evidenceFingerprint !== 'string') fail('更正来源与原业务不一致');
  const oldEntries = state.entries.filter(entry => entry.eventId === original.id);
  if (!oldEntries.length || oldEntries.some(entry => !['income', 'expense'].includes(entry.kind))) fail('原付款分录异常');
  if (!['in', 'out'].includes(original.direction) || oldEntries.some(entry => !Number.isSafeInteger(entry.amountMinor) || entry.amountMinor === 0 || entry.occurredOn !== original.occurredOn || (entry.amountMinor > 0) !== (original.direction === 'in')) || oldEntries.reduce((sum, entry) => sum + BigInt(Math.abs(entry.amountMinor)), 0n) !== BigInt(amount(original.amountMinor))) fail('原付款金额或方向异常');
  for (const entry of oldEntries) {
    requireFundsAccount(payload, userId, entry.accountId, 'view');
    requireFundsAccount(payload, userId, entry.accountId, 'correct');
  }
  if (!Array.isArray(command.splits) || !command.splits.length || new Set(command.splits.map(split => split?.accountId)).size !== command.splits.length) fail('更正账户分配不正确');
  for (const split of command.splits) {
    if (!split || Object.keys(split).some(key => !['accountId', 'amountMinor'].includes(key))) fail('更正账户分配字段不正确');
    requireFundsAccount(payload, userId, split.accountId, 'view');
    requireFundsAccount(payload, userId, split.accountId, 'correct');
    requireFundsAccount(payload, userId, split.accountId, 'post');
  }
  if (transition.replay) return transition;
  if (command.eventVersion !== original.version || (state.events || []).some(event => event.reversesEventId === original.id)) fail('原付款已更正或版本已变化');
  if (typeof command.reason !== 'string' || !command.reason.trim() || command.reason.length > 500) fail('金额更正必须填写原因');
  const total = amount(source.amountMinor);
  if (total === original.amountMinor || command.splits.reduce((sum, split) => sum + BigInt(amount(split.amountMinor)), 0n) !== BigInt(total)) fail('更正金额未变化或账户分配不一致');
  if (!Array.isArray(source.allocations) || !source.allocations.length || source.allocations.reduce((sum, allocation) => sum + BigInt(amount(allocation.amountMinor)), 0n) !== BigInt(total)) fail('更正业务分配不一致');
  if (source.allocations.some(allocation => typeof allocation.sourceId !== 'string' || !allocation.sourceId.trim()) || new Set(source.allocations.map(allocation => allocation.sourceId)).size !== source.allocations.length) fail('更正业务分配来源不正确或重复');
  const reversal = { id: randomUUID(), version: 1, type: 'businessCorrectionReversal', reversesEventId: original.id, sourceType: original.sourceType, sourceId: original.sourceId, reason: command.reason.trim(), actorId: userId, at: transition.now };
  const replacement = { ...structuredClone(original), id: randomUUID(), amountMinor: total, allocations: structuredClone(source.allocations), evidenceFingerprint: source.evidenceFingerprint, correctsEventId: original.id, reason: command.reason.trim(), actorId: userId, at: transition.now };
  const entries = oldEntries.map(entry => ({ ...entry, id: randomUUID(), eventId: reversal.id, reversesEntryId: entry.id, amountMinor: -entry.amountMinor, kind: 'reversal' }));
  for (const split of command.splits) {
    const account = state.accounts.find(item => item.id === split.accountId);
    if (original.occurredOn < account.openingDate) fail('付款日期早于替换账户期初日期');
    entries.push({ id: randomUUID(), eventId: replacement.id, accountId: account.id, occurredOn: original.occurredOn, amountMinor: split.amountMinor * (original.direction === 'in' ? 1 : -1), affectsBalance: true, kind: original.direction === 'in' ? 'income' : 'expense' });
  }
  ensureCoverage(payload, entries, original.occurredOn);
  return commit(payload, userId, command, transition, [reversal, replacement], entries, command.reason.trim());
}
