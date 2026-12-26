import { createHash, randomUUID } from 'node:crypto';
import { dailyExpenseRevision } from '../shared/daily-expense-model.mjs';
import { dailyExpensePaymentTotals } from '../shared/payment-status.mjs';

function decimalToMinor(value) {
  if (typeof value !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(value)) throw new Error('金额格式不正确');
  const [whole, fraction = ''] = value.split('.');
  const result = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('金额超出范围');
  return Number(result);
}

const signature = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const permissions = ['dailyExpenses', 'dailyExpensePay'];
const methods = { bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' };
function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

// 保存费用时可以一并登记首笔付款（票 01）：钱与费用在同一次写入里落库，
// 付款校验不过就整条不落，不会出现「费用已存、付款动作丢了」的中间态。
// `payment: null` 表示明确不付款（#02 的「未付款」），此时不产生任何付款明细；
// 不传 payment 则沿用旧行为——按费用全额登记首笔付款。
function firstPayment(data, amountMinor, expenseAttachments, { requireFundsAccount, paymentAttachments, payload, userId }) {
  if (data.payment === null) return { account: null, method: null, attachments: null, paymentRecords: [] };
  const source = data.payment ?? { amount: data.amount, date: data.recordDate, method: data.method, accountId: data.accountId };
  if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('首笔付款不正确');
  const account = requireFundsAccount(payload, userId, source.accountId, 'post');
  const method = methods[account.kind];
  if (source.method !== method) throw new Error('付款账户与付款方式不一致');
  const paymentMinor = decimalToMinor(String(source.amount));
  if (paymentMinor <= 0) throw new Error('付款金额须大于零');
  if (paymentMinor > amountMinor) throw new Error('付款金额不能超过费用金额');
  const date = source.date ?? data.recordDate;
  if (!validDate(date)) throw new Error('付款日期不正确');
  if (date < account.openingDate) throw new Error('付款日期不能早于账户期初日期');
  const attachments = source.attachments === undefined ? expenseAttachments : paymentAttachments(source.attachments, '付款凭证');
  return { account, method, attachments, amountMinor: paymentMinor, date, note: typeof source.note === 'string' ? source.note.trim().slice(0, 500) : data.note.trim(), paymentRecords: null };
}

export function saveDailyExpenseForReview(payload, userId, command, { permits, paymentAttachments, requireFundsAccount }) {
  const data = command.data || {};
  // 录入与付款分工：保存日常费用只认录入权限，登记付款（payDailyExpense）才要 dailyExpensePay。
  for (const key of ['dailyExpenses', data.id ? 'dailyExpenseEdit' : 'dailyExpenseCreate']) {
    if (!permits(payload, userId, key)) throw new Error('FORBIDDEN');
  }
  if (typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 180) throw new Error('操作ID不正确');
  const fingerprint = signature({ userId, type: command.type, data });
  const previous = payload.inventory?.operations?.[command.operationId];
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new Error('操作ID已用于不同请求');
    return { payload, result: previous.result, replay: true };
  }
  const existing = data.id ? (payload.dailyExpenses || []).find(item => item.id === data.id) : null;
  if (data.id && !existing) throw new Error('日常费用不存在，请刷新');
  const rejectedPayment = existing?.paymentRecords?.length === 1 && existing.paymentRecords[0].status === 'rejected' ? existing.paymentRecords[0] : null;
  if (existing?.paymentRecords?.length && !rejectedPayment) throw new Error('已登记付款的日常费用不可直接修改');
  if (rejectedPayment && payload.funds?.events?.some(event => event.sourceType === 'dailyExpensePayment' && event.sourceId === `expense:${existing.id}:${rejectedPayment.id}`)) throw new Error('已入账日常费用不可直接修改');
  if (existing && dailyExpenseRevision(existing) !== data.revision) throw new Error('费用已变化，请刷新后重新编辑');
  const amountMinor = decimalToMinor(data.amount);
  if (amountMinor <= 0) throw new Error('费用金额须大于零');
  if (!validDate(data.recordDate)) throw new Error('费用日期不正确');
  /** @type {[string, string, number][]} */
  const textFields = [['expenseType', '费用类型', 100], ['reimburser', '报销人', 100], ['note', '备注', 2000]];
  for (const [key, label, limit] of textFields) {
    if (typeof data[key] !== 'string' || data[key].length > limit || key !== 'note' && !data[key].trim()) throw new Error(`${label}不正确`);
  }
  const operator = payload.users.find(item => item.id === userId);
  const at = new Date().toISOString();
  const metadata = { operatorId: userId, operatorName: operator.name || operator.username || userId, createdAt: at };
  // 费用凭证界面已下掉：新建不再带附件，编辑保持历史附件原样（空数组或缺省都沿用原值）；
  // 老调用方仍可传非空附件，照旧校验。
  const expenseAttachments = Array.isArray(data.attachments) && data.attachments.length
    ? paymentAttachments(data.attachments, '费用凭证')
    : existing
      ? (Array.isArray(existing.attachments) ? existing.attachments : [])
      : [];
  const first = firstPayment(data, amountMinor, expenseAttachments, { requireFundsAccount, paymentAttachments, payload, userId });
  const next = structuredClone(payload);
  next.dailyExpenses ||= [];
  const prefix = at.slice(0, 10).replaceAll('-', '');
  let sequence = 5000;
  while (next.dailyExpenses.some(item => item.docId === `${prefix}${sequence}`)) sequence++;
  const paymentRecords = first.paymentRecords || [{ id: rejectedPayment?.id || command.operationId, amount: first.amountMinor / 100, date: first.date, method: first.method,
    accountId: first.account.id, fundsSubmitted: true, status: 'verified', version: (rejectedPayment?.version || 0) + 1,
    ...(rejectedPayment ? { reviewHistory: [...(rejectedPayment.reviewHistory || []), { action: 'submitted', actorId: userId, at }] } : {}),
    note: first.note, attachments: first.attachments, ...metadata }];
  const result = { ...(existing || {}), id: existing?.id || `de-${randomUUID()}`, docId: existing?.docId || `${prefix}${sequence}`,
    recordDate: data.recordDate, expenseType: data.expenseType.trim(), reimburser: data.reimburser.trim(), amount: amountMinor / 100,
    note: data.note.trim(), attachments: expenseAttachments,
    ...(first.account ? { accountId: first.account.id, method: first.method } : {}), ...metadata,
    paymentRecords };
  // result 从 existing 展开，改过的旧费用可能带着上一版的账户与方式，明确不付款时要把它们清掉。
  if (!first.account) { delete result.accountId; delete result.method; }
  if (existing) next.dailyExpenses[next.dailyExpenses.findIndex(item => item.id === existing.id)] = result;
  else next.dailyExpenses.push(result);
  next.inventory ||= {};
  next.inventory.operations ||= {};
  next.inventory.operations[command.operationId] = { fingerprint, result };
  return { payload: next, result, replay: false };
}

export function dailyExpensePaymentView(payload, userId, id, permits) {
  if (permits && !permissions.every(key => permits(payload, userId, key))) throw new Error('FORBIDDEN');
  const expense = (payload.dailyExpenses || []).find(item => item.id === id);
  if (!expense) throw new Error('日常费用不存在，请刷新');
  // 金额格式由 decimalToMinor 卡住，三态与合计交给共享模块算，服务端与前端不各算一遍。
  const amountMinor = decimalToMinor(String(expense.amount));
  const { paidMinor, status } = dailyExpensePaymentTotals(expense);
  if (!Number.isSafeInteger(paidMinor) || paidMinor < 0 || paidMinor > amountMinor) throw new Error('历史付款金额异常，请先核实');
  // 票 36：明细行直接带上账户名称（与票 26 工资付款一致），弹窗的「方式」列显示真实资金账户名。
  const accountNames = new Map((payload.funds?.accounts || []).map(account => [account.id, account.name]));
  const history = (Array.isArray(expense.paymentRecords) ? expense.paymentRecords : []).map(payment => ({
    ...payment,
    accountName: payment.accountId ? accountNames.get(payment.accountId) || '' : '',
  }));
  // accountId 是保存费用时选定的账户；登记后续付款时若资金请求里没带账户，就回退到它。
  return { id, docId: expense.docId, amountMinor, paidMinor, remainingMinor: amountMinor - paidMinor, status, accountId: expense.accountId ?? null, fingerprint: signature(expense), history };
}

export function payDailyExpense(payload, userId, command, { permits, paymentAttachments }) {
  const context = dailyExpensePaymentView(payload, userId, command.data?.id, permits);
  if (typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 180) throw new Error('操作ID不正确');
  const fingerprint = signature({ userId, type: command.type, data: command.data });
  const previous = payload.inventory?.operations?.[command.operationId];
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new Error('操作ID已用于不同请求');
    return { payload, result: previous.result, replay: true };
  }
  const data = command.data;
  if (data.fingerprint !== context.fingerprint) throw new Error('费用或付款明细已变化，请刷新后重新登记');
  const amountMinor = decimalToMinor(data.amount);
  if (amountMinor <= 0 || amountMinor > context.remainingMinor) throw new Error('付款金额须大于零且不超过未付金额');
  if (!validDate(data.date)) throw new Error('付款日期不正确');
  if (!['银行转账', '转账', '现金', '微信支付', '支付宝'].includes(data.method)) throw new Error('请选择实际付款方式');
  if (data.note !== undefined && (typeof data.note !== 'string' || data.note.length > 500)) throw new Error('付款备注不能超过500字');
  const attachments = paymentAttachments(data.attachments);
  const operator = payload.users.find(item => item.id === userId);
  // 明细必须带账户：核实环节会拿它比对「核实账户须与日常费用付款账户一致」。
  // 实际付款路径的账户来自资金请求的分摊（由 inventoryActualFunds 注入 fundsAccountId），
  // 审批流路径没有资金请求，退回费用保存时选定的账户——两处都是已经校验过权限的账户。
  const accountId = command.fundsAccountId ?? data.accountId ?? context.accountId;
  const account = (payload.funds?.accounts || []).find(item => item.id === accountId);
  if (!account) throw new Error('请选择付款账户');
  if (methods[account.kind] !== data.method) throw new Error('付款账户与付款方式不一致');
  // 票 04：明细登记保存即入账，与保存时写下的首笔付款同形（已入账、带版本）。
  const result = { id: command.operationId, amount: amountMinor / 100, date: data.date, method: data.method, accountId,
    fundsSubmitted: true, status: 'verified', version: 1, note: data.note || '', attachments, operatorId: userId, operatorName: operator.name || operator.username || userId, createdAt: new Date().toISOString() };
  const next = structuredClone(payload);
  const expense = next.dailyExpenses.find(item => item.id === context.id);
  expense.paymentRecords = [...(expense.paymentRecords || []), result];
  next.inventory ||= {};
  next.inventory.operations ||= {};
  next.inventory.operations[command.operationId] = { fingerprint, result };
  return { payload: next, result, replay: false };
}
