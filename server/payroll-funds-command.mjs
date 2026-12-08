import { payrollCommand } from './payroll.mjs';
import { registerPayrollPayment } from './payroll-payments.mjs';
import { protectReconciledFundsHistory } from './funds-history.mjs';
import { backfillLegacyPayrollPayments } from './payroll-legacy-backfill.mjs';

// 工资域的写入入口只有两类：改工资数据，和登记一笔付款。
// 两者都不动资金账，只写业务状态；已核实的收付证据由统一保护逻辑守住。
export function payrollFundsCommand(payload, userId, command) {
  // 归一化排在最前面：历史已发放记录必须先补成笔级形状，后面的校验、未付金额、
  // 记录级状态才按新模型算。晚于任何校验都会让旧记录被当成草稿处理。
  const healed = backfillLegacyPayrollPayments(payload);
  if (command?.type === 'payroll.payment.register') {
    const executed = registerPayrollPayment(healed, userId, command);
    protectReconciledFundsHistory(payload, executed.payload);
    return executed;
  }
  const executed = payrollCommand(healed, userId, command);
  protectReconciledFundsHistory(payload, executed.payload);
  return executed;
}
