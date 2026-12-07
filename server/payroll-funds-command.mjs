import { createHash } from 'node:crypto';
import { payrollCommand } from './payroll.mjs';
import { previewFundsHistory, protectReconciledFundsHistory, activeFundsEvent } from './funds-history.mjs';
import { postFundsEvent } from './funds-ledger.mjs';
import { requireFundsAccount } from './funds-accounts.mjs';

export function payrollFundsCommand(payload, userId, command) {
  const posted = activeFundsEvent(payload, 'payrollPayment', `payroll:${command?.id}`);
  if (!command?.funds) {
    if (command?.type === 'pay' && posted) throw new Error('已入账工资须使用原资金请求重试');
    const executed = payrollCommand(payload, userId, command);
    if (command?.type === 'save' && Object.hasOwn(command.data || {}, 'accountId')) {
      const account = requireFundsAccount(payload, userId, command.data.accountId, 'post');
      if ({ bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' }[account.kind] !== executed.result.method) throw new Error('付款账户与付款方式不一致');
      if (executed.result.paymentDate < account.openingDate) throw new Error('发放日期不能早于账户期初日期');
    }
    if (command?.type === 'pay' && executed.result.net !== 0) throw new Error('请选择实际发放资金账户');
    protectReconciledFundsHistory(payload, executed.payload);
    return executed;
  }
  if (command.type !== 'pay' || typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 180 ||
      Object.keys(command).some(key => !['type', 'id', 'version', 'paymentDate', 'method', 'operationId', 'funds'].includes(key)) ||
      typeof command.funds !== 'object' || Array.isArray(command.funds) || Object.keys(command.funds).some(key => !['version', 'splits'].includes(key)) ||
      !['银行转账', '转账', '微信支付', '支付宝', '现金'].includes(command.method)) throw new Error('工资实际发放请求不正确');
  const operationId = `payroll-actual:${command.operationId}`;
  const replay = Object.hasOwn(payload.funds?.operations || {}, operationId);
  const { funds: _funds, operationId: _operationId, method, ...business } = command;
  let executed;
  if (replay) {
    const record = payload.payroll?.records?.find(item => item.id === command.id && item.status === 'paid');
    if (!record) throw new Error('原工资发放证据不存在');
    executed = { payload, result: record };
  } else {
    executed = payrollCommand(payload, userId, business);
    executed.result.method = method;
  }
  const evidence = previewFundsHistory(executed.payload, { includePosted: true }).pending.find(item => item.sourceType === 'payrollPayment' && item.sourceId === `payroll:${command.id}`);
  if (!evidence || evidence.issues.length) throw new Error('工资实际发放证据不完整');
  const result = postFundsEvent(executed.payload, userId, { type: 'funds.post', operationId, version: command.funds.version, sourceVersion: 1, splits: command.funds.splits }, {
    type: 'payrollPayment', id: evidence.sourceId, version: 1, direction: 'out', amountMinor: evidence.amountMinor,
    occurredOn: evidence.occurredOn, method: evidence.method, permissions: ['payroll', 'payrollPay'],
    allocations: [{ sourceId: evidence.sourceId, amountMinor: evidence.amountMinor }], evidenceFingerprint: evidence.fingerprint,
    requestFingerprint: createHash('sha256').update(JSON.stringify(command)).digest('hex'),
  });
  if (!result.replay) result.payload.funds.events.at(-1).evidenceFingerprint = evidence.fingerprint;
  protectReconciledFundsHistory(payload, result.payload);
  return { ...executed, payload: result.payload, replay: result.replay };
}
