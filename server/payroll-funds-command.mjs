import { payrollCommand, payrollRecordStatus } from './payroll.mjs';
import { registerPayrollPayment } from './payroll-payments.mjs';
import { protectReconciledFundsHistory, previewFundsHistory } from './funds-history.mjs';
import { fundsAccountState } from './funds-accounts.mjs';
import { postFundsEvent } from './funds-ledger.mjs';
import { backfillLegacyPayrollPayments } from './payroll-legacy-backfill.mjs';
import { correctPayrollPayment } from './payroll-payment-correction.mjs';

// 工资域的写入入口：改工资数据、登记一笔付款、修改/删除已入账的付款。
// 票 04：付款明细登记保存即入账；改工资数据不动资金账。
// 票 07：付款明细的修改与删除走 correctPayrollPayment（作废原事件，改则按新值补记）。
export function payrollFundsCommand(payload, userId, command) {
  // 归一化排在最前面：历史已发放记录必须先补成笔级形状，后面的校验、未付金额、
  // 记录级状态才按新模型算。晚于任何校验都会让旧记录被当成草稿处理。
  const healed = backfillLegacyPayrollPayments(payload);
  if (command?.type === 'payroll.payment.edit' || command?.type === 'payroll.payment.delete') {
    const executed = correctPayrollPayment(healed, userId, command);
    protectReconciledFundsHistory(payload, executed.payload);
    return executed;
  }
  if (command?.type === 'payroll.payment.register') {
    const executed = registerPayrollPayment(healed, userId, command);
    const posted = executed.replay ? executed : postPayrollPayment(executed, userId, command);
    protectReconciledFundsHistory(payload, posted.payload);
    return posted;
  }
  const executed = payrollCommand(healed, userId, command);
  protectReconciledFundsHistory(payload, executed.payload);
  return executed;
}

// 明细先落成已入账形状，再按预览证据写一条资金流水。证据只收这笔付款自己的
// 稳定事实（不含状态与单号），所以改工资数据、补发单号都不会让指纹变样。
function postPayrollPayment(executed, userId, command) {
  const next = executed.payload;
  const record = next.payroll.records.find(item => item.id === command.data.id);
  const payment = record.paymentRecords.find(item => item.id === executed.result.id);
  payment.status = 'verified';
  record.status = payrollRecordStatus(record);
  const sourceId = `payroll:${record.id}:${payment.id}`;
  const evidence = previewFundsHistory(next, { includePosted: true, omitRecordNumbers: true })
    .pending.find(item => item.sourceType === 'payrollPayment' && item.sourceId === sourceId);
  if (!evidence || evidence.issues.length) throw new Error('付款证据不完整，未执行资金入账');
  const amountMinor = Math.round(Number(payment.amount) * 100);
  const posted = postFundsEvent(next, userId, {
    type: 'funds.post', operationId: `payroll-payment:${payment.id}`, version: fundsAccountState(next).version,
    sourceVersion: 1, splits: [{ accountId: payment.accountId, amountMinor }],
  }, {
    type: 'payrollPayment', id: sourceId, version: 1, direction: 'out', amountMinor,
    occurredOn: payment.date, method: payment.method, permissions: ['payroll', 'payrollPay'],
    allocations: [{ sourceId: payment.id, amountMinor }], evidenceFingerprint: evidence.fingerprint,
  });
  if (!posted.replay) posted.payload.funds.events.at(-1).evidenceFingerprint = evidence.fingerprint;
  executed.result.status = 'verified';
  return { ...executed, payload: posted.payload };
}
