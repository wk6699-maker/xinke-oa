import { fundsAccountsView, fundsAccountState, requireFundsAccount } from './funds-accounts.mjs';
import { fundsSourceIndex } from './funds-source.mjs';
import { requireFundsCorrectionSource } from './funds-ledger.mjs';
import { permits } from './inventory.mjs';
import { salaryFields } from './payroll.mjs';

function date(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) throw new Error('资金查询日期不正确');
  return value;
}
function safe(value) {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) throw new Error('资金统计超出安全范围');
  return Number(value);
}

export function fundsTransfersView(payload, userId) {
  const visible = fundsAccountsView(payload, userId);
  if (!permits(payload, userId, 'fundsTransfersView')) throw Object.assign(new Error('无转账记录查看权限'), { status: 403 });
  const ids = new Set(visible.accounts.map(account => account.id));
  const state = fundsAccountState(payload);
  const events = state.events || [];
  return {
    version: state.version,
    transfers: events.filter(event => event.type === 'transfer' && ids.has(event.fromAccountId) && ids.has(event.toAccountId)).map(event => {
      const correction = events.find(item => item.reversesEventId === event.id);
      const canCorrect = !correction && [event.fromAccountId, event.toAccountId].every(id => visible.accounts.find(account => account.id === id).effectiveRights.includes('correct'));
      return { id: event.id, version: event.version, fromAccountId: event.fromAccountId, toAccountId: event.toAccountId, amountMinor: event.amountMinor, feeMinor: event.feeMinor, occurredOn: event.occurredOn, note: event.note, corrected: Boolean(correction), correctionReason: correction?.reason || '', canCorrect };
    }).reverse(),
  };
}

// Account and source-business authorization are independent.
export function fundsLedgerView(payload, userId, query = {}, right = 'view') {
  if (!permits(payload, userId, 'fundsLedgerView')) throw Object.assign(new Error('无账户流水查看权限'), { status: 403 });
  const state = fundsAccountState(payload);
  const from = date(query.from);
  const to = date(query.to);
  if (from && to && from > to) throw new Error('开始日期不能晚于结束日期');
  if (!query.accountId) {
    const visible = fundsAccountsView(payload, userId).accounts;
    for (const account of visible) requireFundsAccount(payload, userId, account.id, right);
    const reports = visible.filter(account => !to || account.openingDate <= to).map(account => fundsLedgerView(payload, userId, { ...query, accountId: account.id }, right));
    const totals = Object.fromEntries(['openingMinor', 'incomeMinor', 'expenseMinor', 'transferInMinor', 'transferOutMinor', 'reversalMinor', 'netMinor', 'closingMinor'].map(key => [key, safe(reports.reduce((sum, report) => sum + BigInt(report[key]), 0n))]));
    return { version: state.version, from: from || reports.map(report => report.from).sort()[0] || '', to, ...totals,
      negativeBalance: reports.some(report => report.negativeBalance),
      entries: reports.flatMap(report => report.entries.map(entry => ({ ...entry, accountId: report.account.id, accountName: report.account.name }))).sort((a, b) => a.occurredOn.localeCompare(b.occurredOn) || a.id.localeCompare(b.id)),
    };
  }
  const account = requireFundsAccount(payload, userId, query.accountId, right);
  const sources = fundsSourceIndex(payload, userId);
  const events = new Map((state.events || []).map(event => [event.id, event]));
  const reversalTypes = ['accountReallocationReversal', 'businessCorrectionReversal'];
  const reallocated = new Set((state.events || []).filter(event => reversalTypes.includes(event.type)).map(event => event.reversesEventId));
  if (to && to < account.openingDate) throw new Error('查询结束日期早于账户期初日期');
  const effectiveFrom = from && from > account.openingDate ? from : account.openingDate;
  let opening = BigInt(account.openingBalanceMinor);
  let income = 0n;
  let expense = 0n;
  let transferIn = 0n;
  let transferOut = 0n;
  let reversal = 0n;
  const entries = [];
  for (const entry of state.entries) {
    if (entry.accountId !== account.id || entry.affectsBalance === false) continue;
    if (!Number.isSafeInteger(entry.amountMinor) || !date(entry.occurredOn) || entry.occurredOn < account.openingDate) throw new Error('资金分录结构异常');
    const amount = BigInt(entry.amountMinor);
    if (entry.occurredOn < effectiveFrom) { opening += amount; continue; }
    if (to && entry.occurredOn > to) continue;
    const event = events.get(entry.eventId);
    // Original and account-correction reversal cancel; count the effective replacement once.
    if (reallocated.has(entry.eventId) || reversalTypes.includes(event?.type)) { /* retained audit entries */ }
    else if (entry.kind === 'transferIn') transferIn += amount;
    else if (entry.kind === 'transferOut') transferOut -= amount;
    else if (entry.kind === 'reversal') reversal += amount;
    else if (amount > 0n) income += amount;
    else expense -= amount;
    const source = event && sources.get(JSON.stringify([event.sourceType, event.sourceId]));
    let correction;
    if (source && event && !event.reversesEventId && !reallocated.has(event.id) && ['income', 'expense'].includes(entry.kind)) {
      try {
        requireFundsCorrectionSource(payload, userId, event);
        const originalEntries = state.entries.filter(item => item.eventId === event.id);
        for (const item of originalEntries) {
          requireFundsAccount(payload, userId, item.accountId, 'view');
          requireFundsAccount(payload, userId, item.accountId, 'correct');
        }
        correction = { eventVersion: event.version, amountMinor: event.amountMinor, splits: originalEntries.map(item => ({ accountId: item.accountId, amountMinor: Math.abs(item.amountMinor) })) };
      } catch { /* Never expose hidden split accounts. */ }
    }
    const canRequestAmountCorrection = Boolean(correction && ['supplierPayment', 'dailyExpensePayment', 'customerReceipt', 'costPayment', 'customerRefund', 'supplierRefund', 'payrollPayment'].includes(event.sourceType) && !event.historical && permits(payload, userId, 'financeApprovalView') && permits(payload, userId, 'financeApprovalRequest') && (event.sourceType !== 'payrollPayment' || permits(payload, userId, 'payrollEdit')));
    const salaryRecords = canRequestAmountCorrection && event.sourceType === 'payrollPayment'
      ? (payload.payroll?.records || []).filter(record => `payroll:${record.id}` === event.sourceId && record.status === 'paid') : [];
    const salaryAmounts = salaryRecords.length === 1 ? Object.fromEntries(salaryFields.map(key => [key, salaryRecords[0][key]])) : undefined;
    entries.push({ id: entry.id, eventId: entry.eventId, occurredOn: entry.occurredOn, amountMinor: entry.amountMinor, kind: entry.kind, category: entry.category || null, ...(source ? { source, counterpartyName: source.counterpartyName, note: source.note } : {}), ...(correction ? { correction } : {}), ...(canRequestAmountCorrection ? { canRequestAmountCorrection: true } : {}), ...(salaryAmounts ? { salaryAmounts } : {}), ...(reallocated.has(entry.eventId) ? { corrected: true } : {}) });
  }
  entries.sort((a, b) => a.occurredOn.localeCompare(b.occurredOn) || a.id.localeCompare(b.id));
  const net = income - expense + transferIn - transferOut + reversal;
  const closing = opening + net;
  return {
    version: state.version, account: { id: account.id, name: account.name, openingDate: account.openingDate, enabled: account.enabled },
    from: effectiveFrom, to, openingMinor: safe(opening), incomeMinor: safe(income), expenseMinor: safe(expense),
    transferInMinor: safe(transferIn), transferOutMinor: safe(transferOut), reversalMinor: safe(reversal),
    netMinor: safe(net), closingMinor: safe(closing), negativeBalance: closing < 0n, entries,
  };
}
