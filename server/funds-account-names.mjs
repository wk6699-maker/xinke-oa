// 票 36：付款记录界面要显示真实资金账户名。已入账事件的账户只保存在资金事件的分摊快照里
// （老事件没有 splits 时回退到分录），这里统一翻译成账户名；多账户分摊按「；」连接。

export function eventAccountIds(payload, event) {
  if (!event) return [];
  if (Array.isArray(event.splits) && event.splits.length) return event.splits.map(split => split.accountId);
  return [...new Set((payload?.funds?.entries || [])
    .filter(entry => entry.eventId === event.id && entry.affectsBalance !== false)
    .map(entry => entry.accountId))];
}

export function fundsEventAccountNames(payload, event) {
  if (!event) return '';
  const names = eventAccountIds(payload, event).map(id => payload?.funds?.accounts?.find(account => account.id === id)?.name).filter(Boolean);
  return [...new Set(names)].join('；');
}
