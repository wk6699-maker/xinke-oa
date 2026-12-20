import { createHash } from 'node:crypto';
import { fundsAccountState } from './funds-accounts.mjs';
import { fundsBalanceMinor } from './funds-ledger.mjs';
import { voidFundsTrace } from './funds-void.mjs';

const fail = message => { throw Object.assign(new Error(message), { status: 400 }); };

// 票 06：已入账收付被修改或删除时，先把它原来的资金痕迹作废再按新值补记。
// 作废是追加式标记（见 funds-void.mjs），但作废一笔收入会让账户余额下降：
// 余额因此变负时整个操作失败，候选载荷丢弃，调用方不会写入任何东西。
export function voidSourceFunds(payload, userId, { sourceType, sourceId, reason }) {
  const voided = voidFundsTrace(payload, { sourceType, sourceId, actorId: userId, reason });
  if (!voided.length) return voided;
  const state = fundsAccountState(payload);
  const ids = new Set(voided);
  const affected = (state.entries || []).filter(entry => ids.has(entry.eventId) && entry.affectsBalance !== false);
  for (const accountId of new Set(affected.map(entry => entry.accountId))) {
    const account = (state.accounts || []).find(item => item.id === accountId);
    if (!account) fail('资金账户不存在');
    const days = new Set((state.entries || [])
      .filter(entry => entry.accountId === accountId && entry.affectsBalance !== false && entry.occurredOn >= account.openingDate)
      .map(entry => entry.occurredOn));
    for (const day of days) {
      if (fundsBalanceMinor(payload, accountId, day) < 0) fail('账户余额不足，不能修改或删除这笔已入账收付，请先补记收入或受控修正期初余额');
    }
  }
  return voided;
}

// 已入账事件上的账户分配快照（老事件没有这个字段，回退到分录反查）。
export function eventAccountIds(payload, event) {
  if (!event) return [];
  if (Array.isArray(event.splits) && event.splits.length) return event.splits.map(split => split.accountId);
  return [...new Set((payload?.funds?.entries || [])
    .filter(entry => entry.eventId === event.id && entry.affectsBalance !== false)
    .map(entry => entry.accountId))];
}

// 修改/删除请求的幂等表：同一请求编号重发时直接返回上次结果，避免再次作废已经补记的新事件。
export function correctionFingerprint(userId, command) {
  return createHash('sha256').update(JSON.stringify({ userId, command })).digest('hex');
}

// 幂等表只记请求指纹，不记整份结果载荷：结果里含回到 funds 自身的引用，
// 持久化成 JSON 会成环。重放时由调用方基于当前载荷重建返回值。
export function replayCorrection(payload, userId, command) {
  const previous = payload?.funds?.correctionOperations?.[command?.operationId];
  if (!previous) return false;
  if (previous !== correctionFingerprint(userId, command)) fail('同一修改请求编号不能用于不同请求');
  return true;
}

export function rememberCorrection(payload, userId, command) {
  payload.funds.correctionOperations = {
    ...payload.funds.correctionOperations,
    [command.operationId]: correctionFingerprint(userId, command),
  };
}

// 票 06：登记类命令（不改动已入账记录）的重放表与修改表分开，
// 避免「同一请求重发」被误当作第二次入账。
export function replayPosting(payload, userId, command) {
  const previous = payload?.funds?.postingOperations?.[command?.operationId];
  if (!previous) return false;
  if (previous !== correctionFingerprint(userId, command)) fail('同一收款请求编号不能用于不同请求');
  return true;
}

export function rememberPosting(payload, userId, command) {
  payload.funds.postingOperations = {
    ...payload.funds.postingOperations,
    [command.operationId]: correctionFingerprint(userId, command),
  };
}
