// 票 07：已入账的工资付款可以修改与删除。
//
// 修改：先把原资金事件与分录作废（余额变负会被拒），再按新值补记一笔；
// 删除：只作废。业务侧的已付金额与工资状态仍由 payrollRecordStatus 从明细派生。
// 历史未入账（待补录 / 已驳回）的付款明细没有资金事件，编辑后直接按新值补记入账。
import { createHash } from 'node:crypto';
import { paymentAttachments, permits } from './inventory.mjs';
import { requireFundsAccount, fundsAccountState } from './funds-accounts.mjs';
import { payrollRecordStatus } from './payroll.mjs';
import { activeFundsEvent } from './funds-active-event.mjs';
import { previewFundsHistory } from './funds-history.mjs';
import { postFundsEvent } from './funds-ledger.mjs';
import { replayCorrection, rememberCorrection, voidSourceFunds } from './funds-correction.mjs';

const methodsByKind = { bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' };
const allowedMethods = ['银行转账', '转账', '现金', '微信支付', '支付宝'];
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const signature = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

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

// 修改与删除沿用现有权限键：修改要工资域 + payrollEdit，删除要工资域 + payrollDelete。
function correctionPermissions(command) {
  return command.type === 'payroll.payment.delete' ? ['payroll', 'payrollDelete'] : ['payroll', 'payrollEdit'];
}

export function requirePayrollPaymentCorrectionPermission(payload, userId, command) {
  if (!correctionPermissions(command).every(key => permits(payload, userId, key))) fail('FORBIDDEN', 403);
}

export function correctPayrollPayment(payload, userId, command) {
  if (!command || !['payroll.payment.edit', 'payroll.payment.delete'].includes(command.type)) fail('付款更正请求不正确');
  requirePayrollPaymentCorrectionPermission(payload, userId, command);
  if (typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 180) fail('操作ID不正确');
  const data = command.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail('付款更正请求不正确');
  const record = (payload.payroll?.records || []).find(item => item.id === data.id);
  if (!record) fail('工资记录不存在，请刷新', 404);
  if (replayCorrection(payload, userId, command)) {
    return { payload, replay: true, result: { id: record.id, paymentId: data.paymentId, status: payrollRecordStatus(record), version: record.version } };
  }
  const payment = (record.paymentRecords || []).find(item => item.id === data.paymentId);
  if (!payment) fail('付款记录不存在，请刷新后重试', 409);
  // 与登记同一把乐观锁：指纹按整条工资记录计算，读到的上下文过时就拒绝。
  if (data.fingerprint !== signature(record)) fail('工资或付款明细已变化，请刷新后重试', 409);
  const sourceId = `payroll:${record.id}:${payment.id}`;
  const previous = activeFundsEvent(payload, 'payrollPayment', sourceId);
  const candidate = structuredClone(payload);
  const targetRecord = candidate.payroll.records.find(item => item.id === record.id);
  const targetPayment = targetRecord.paymentRecords.find(item => item.id === payment.id);
  const now = new Date().toISOString();
  if (command.type === 'payroll.payment.delete') {
    // 先作废原资金事件（余额变负会在这里失败），再删业务明细。
    if (previous) voidSourceFunds(candidate, userId, { sourceType: 'payrollPayment', sourceId, reason: '删除工资付款记录' });
    targetRecord.paymentRecords = targetRecord.paymentRecords.filter(item => item.id !== payment.id);
    targetRecord.status = payrollRecordStatus(targetRecord);
    targetRecord.version = (targetRecord.version || 0) + 1;
    targetRecord.updatedAt = now;
    rememberCorrection(candidate, userId, command);
    return { payload: candidate, replay: false, result: { id: targetRecord.id, paymentId: payment.id, status: targetRecord.status, version: targetRecord.version } };
  }
  // 修改：新值必须仍满足登记的同一套约束（金额上限按「其它有效明细」重算）。
  const cents = amountMinor(data.amount);
  const others = (targetRecord.paymentRecords || []).filter(item => item.id !== payment.id && item.status !== 'rejected')
    .reduce((sum, item) => sum + Math.round(Number(item.amount) * 100), 0);
  const totalMinor = Math.round(Number(targetRecord.net) * 100);
  if (cents > totalMinor - others) fail('付款金额不得超过未付金额');
  if (!allowedMethods.includes(data.method)) fail('请选择实际付款方式');
  const account = requireFundsAccount(payload, userId, data.accountId, 'post');
  if (methodsByKind[account.kind] !== data.method) fail('付款账户与付款方式不一致');
  if (!validDate(data.date)) fail('付款日期不正确');
  if (data.date < account.openingDate) fail('付款日期不能早于账户期初日期');
  if (data.note !== undefined && (typeof data.note !== 'string' || data.note.length > 500)) fail('付款备注不能超过500字');
  const attachments = paymentAttachments(data.attachments, '付款凭证');
  if (previous) voidSourceFunds(candidate, userId, { sourceType: 'payrollPayment', sourceId, reason: '修改工资付款记录' });
  Object.assign(targetPayment, {
    amount: cents / 100, date: data.date, method: data.method, accountId: account.id, note: data.note || '',
    attachments, status: 'verified', version: (payment.version || 1) + 1, updatedBy: userId, updatedAt: now,
  });
  targetRecord.status = payrollRecordStatus(targetRecord);
  targetRecord.version = (targetRecord.version || 0) + 1;
  targetRecord.updatedAt = now;
  const evidence = previewFundsHistory(candidate, { includePosted: true, omitRecordNumbers: true })
    .pending.find(item => item.sourceType === 'payrollPayment' && item.sourceId === sourceId);
  if (!evidence || evidence.issues.length) fail('付款证据不完整，未执行资金入账');
  const sourceVersion = previous ? previous.sourceVersion + 1 : 1;
  const posted = postFundsEvent(candidate, userId, {
    type: 'funds.post', operationId: previous ? `payroll-payment:${payment.id}:${command.operationId}` : `payroll-payment:${payment.id}`,
    version: fundsAccountState(candidate).version, sourceVersion, splits: [{ accountId: account.id, amountMinor: cents }],
  }, {
    type: 'payrollPayment', id: sourceId, version: sourceVersion, direction: 'out', amountMinor: cents,
    occurredOn: data.date, method: data.method, permissions: ['payroll', 'payrollEdit'],
    allocations: [{ sourceId: payment.id, amountMinor: cents }], evidenceFingerprint: evidence.fingerprint,
  });
  if (!posted.replay) posted.payload.funds.events.at(-1).evidenceFingerprint = evidence.fingerprint;
  rememberCorrection(posted.payload, userId, command);
  return { payload: posted.payload, replay: posted.replay, result: { id: targetRecord.id, paymentId: payment.id, status: targetRecord.status, version: targetRecord.version } };
}
