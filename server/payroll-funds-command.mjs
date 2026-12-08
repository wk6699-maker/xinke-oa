import { payrollCommand } from './payroll.mjs';
import { registerPayrollPayment } from './payroll-payments.mjs';
import { protectReconciledFundsHistory } from './funds-history.mjs';

// 工资域的写入入口只有两类：改工资数据，和登记一笔付款。
// 两者都不动资金账，只写业务状态；已核实的收付证据由统一保护逻辑守住。
export function payrollFundsCommand(payload, userId, command) {
  if (command?.type === 'payroll.payment.register') {
    const executed = registerPayrollPayment(payload, userId, command);
    protectReconciledFundsHistory(payload, executed.payload);
    return executed;
  }
  const executed = payrollCommand(payload, userId, command);
  protectReconciledFundsHistory(payload, executed.payload);
  return executed;
}
