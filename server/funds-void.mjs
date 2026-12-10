// 删除已驳回记录时，业务对象消失了，它的资金痕迹也必须一起消失：
// 账户流水里那笔实际收入与它的冲销记录、以及「本期实际收入/冲销净额」都要同步更新。
//
// 作废是标记而不是物理删除：事件与分录原样留着，只是打上 voided，读路径一律跳过。
// 这样审计链不断（谁在什么时候因为什么作废了哪几条都还查得到），
// 也延续了资金账既有的追加式范式——撤销核实同样是追加冲销而不是抹掉原记录。
const VOIDED = 'voided';

export function isVoided(record) {
  return record?.[VOIDED] === true;
}

// 作废某个业务来源的全部资金痕迹：原事件、它的冲销事件，以及这些事件下的分录。
// payload 必须是调用方已经深拷贝过的候选载荷。
export function voidFundsTrace(payload, { sourceType, sourceId, actorId, reason, at = new Date().toISOString() }) {
  const state = payload?.funds;
  if (!state) return [];
  const events = state.events || [];
  const ids = new Set(events.filter(event => event.sourceType === sourceType && event.sourceId === sourceId).map(event => event.id));
  // 冲销事件通常与原事件同源，但这里仍按 reversesEventId 补齐，避免上游换写法后漏掉。
  for (const event of events) if (event.reversesEventId && ids.has(event.reversesEventId)) ids.add(event.id);
  const targets = events.filter(event => ids.has(event.id) && !isVoided(event));
  if (!targets.length) return [];
  for (const event of targets) Object.assign(event, { [VOIDED]: true, voidedBy: actorId, voidedAt: at, voidedReason: reason });
  const voidedEvents = new Set(targets.map(event => event.id));
  for (const entry of state.entries || []) {
    if (!voidedEvents.has(entry.eventId) || isVoided(entry)) continue;
    Object.assign(entry, { [VOIDED]: true, voidedBy: actorId, voidedAt: at, voidedReason: reason });
  }
  return targets.map(event => event.id);
}
