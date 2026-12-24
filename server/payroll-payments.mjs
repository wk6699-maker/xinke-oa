import { createHash, randomUUID } from 'node:crypto';
import { paymentAttachments, permits } from './inventory.mjs';
import { requireFundsAccount } from './funds-accounts.mjs';
import { payrollRecordStatus } from './payroll.mjs';
import { backfillLegacyPayrollPayments } from './payroll-legacy-backfill.mjs';

// 付款方式与账户类型必须一一对应，登记时按账户类型反推允许的方式。
const methodsByKind = { bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' };
const allowedMethods = ['银行转账', '转账', '现金', '微信支付', '支付宝'];
const permissions = ['payroll', 'payrollPay'];

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const signature = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const minor = value => typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 100) : null;

// 金额以元登记、最多两位小数；非正数与超精度一律拒绝。
function amountMinor(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) fail('付款金额须大于零');
  const cents = Math.round(value * 100);
  if (!Number.isSafeInteger(cents) || Math.abs(value * 100 - cents) > 0.00001) fail('付款金额最多两位小数');
  return cents;
}

function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

function salaryRecord(payload, userId, id) {
  if (!permissions.every(permission => permits(payload, userId, permission))) fail('FORBIDDEN', 403);
  const record = (payload.payroll?.records || []).find(item => item.id === id);
  if (!record) fail('工资记录不存在，请刷新', 404);
  return record;
}

// 只读上下文：未付金额与指纹都由服务端算，前端不参与口径。
// 上下文同样先跑历史归一化：否则历史已发放记录会报出「未登记 8000」，
// 而且它的指纹与命令入口归一化后的记录对不上，登记时必然被判成「已变化」。
export function payrollPaymentView(payload, userId, id) {
  const healed = backfillLegacyPayrollPayments(payload);
  const record = salaryRecord(healed, userId, id);
  const totalMinor = minor(record.net);
  if (totalMinor === null) fail('工资实发金额异常，请先修正工资');
  // 被驳回的一笔没有付出去，不占未付金额：否则驳回之后既不能更正重登，
  // 又要先走删除才能腾出额度，而删除是另一条命令。
  const payments = (Array.isArray(record.paymentRecords) ? record.paymentRecords : [])
    .filter(payment => payment.status !== 'rejected');
  const paidMinor = payments.reduce((sum, payment) => {
    const amount = minor(payment.amount);
    if (amount === null || amount <= 0) fail('历史付款金额异常，请先核实');
    return sum + amount;
  }, 0);
  if (paidMinor > totalMinor) fail('历史付款金额异常，请先核实');
  // 明细随上下文一起下发：弹窗要在一屏里展示「汇总 → 明细 → 登记表单」三段，
  // 明细与汇总必须来自同一次读取，否则登记后刷新会出现汇总已变、明细还旧的半截状态。
  // 票 26：明细行直接带上账户名称，弹窗的「方式」列显示真实账户（不再显示方式文字或占位「—」）。
  const accountNames = new Map((healed.funds?.accounts || []).map(account => [account.id, account.name]));
  const history = (Array.isArray(record.paymentRecords) ? record.paymentRecords : []).map(payment => ({
    id: payment.id, date: payment.date, amount: payment.amount, method: payment.method, note: payment.note || '',
    // 票 07：明细行带上账户与版本，编辑表单要按原账户回填、按当前版本提交。
    accountId: payment.accountId || '', accountName: payment.accountId ? accountNames.get(payment.accountId) || '' : '', version: payment.version || 1,
    attachments: Array.isArray(payment.attachments) ? payment.attachments : [],
    operatorId: payment.operatorId || '', operatorName: payment.operatorName || '', status: payment.status,
    recordNumber: payment.recordNumber || '',
  }));
  return { id: record.id, docId: record.recordNumber || record.id, amountMinor: totalMinor, paidMinor, remainingMinor: totalMinor - paidMinor, fingerprint: signature(record), history };
}

// 登记一笔付款：校验顺序固定，任一校验失败整体不落库。
export function registerPayrollPayment(payload, userId, command) {
  if (command?.type !== 'payroll.payment.register') fail('登记付款请求不正确');
  if (typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 180) fail('操作ID不正确');
  const data = command.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail('登记付款请求不正确');
  const fingerprint = signature({ userId, type: command.type, data });
  const previous = payload.payroll?.paymentOperations?.[command.operationId];
  if (previous) {
    if (previous.fingerprint !== fingerprint) fail('操作ID已用于不同请求');
    return { payload, result: previous.result, replay: true };
  }
  const context = payrollPaymentView(payload, userId, data.id);
  if (data.fingerprint !== context.fingerprint) fail('工资或付款明细已变化，请刷新后重新登记');
  const cents = amountMinor(data.amount);
  if (cents > context.remainingMinor) fail('付款金额不得超过未付金额');
  if (!allowedMethods.includes(data.method)) fail('请选择实际付款方式');
  const account = requireFundsAccount(payload, userId, data.accountId, 'post');
  if (methodsByKind[account.kind] !== data.method) fail('付款账户与付款方式不一致');
  if (!validDate(data.date)) fail('付款日期不正确');
  if (data.date < account.openingDate) fail('付款日期不能早于账户期初日期');
  if (data.note !== undefined && (typeof data.note !== 'string' || data.note.length > 500)) fail('付款备注不能超过500字');
  const attachments = paymentAttachments(data.attachments, '付款凭证');
  const operator = payload.users.find(item => item.id === userId);
  const at = new Date().toISOString();
  const result = {
    id: randomUUID(), amount: cents / 100, date: data.date, method: data.method, accountId: account.id,
    note: data.note || '', attachments, operatorId: userId,
    operatorName: operator?.name || operator?.username || userId, createdAt: at,
    status: 'pending', version: 1,
  };
  const next = structuredClone(payload);
  const record = next.payroll.records.find(item => item.id === context.id);
  record.paymentRecords = [...(record.paymentRecords || []), result];
  record.status = payrollRecordStatus(record);
  // 登记改了记录级状态，版本必须跟着走，否则按版本判新鲜的调用方会看到陈旧值。
  record.version = (record.version || 0) + 1;
  next.payroll.paymentOperations = { ...(next.payroll.paymentOperations || {}), [command.operationId]: { fingerprint, result: structuredClone(result) } };
  return { payload: next, result, replay: false };
}
