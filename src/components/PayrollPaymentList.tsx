/**
 * 付款明细单号展示：列表列与工资条弹窗共用。
 * 一笔工资可以有多笔付款，单号是资金核实页与工资页之间唯一的对账凭据，必须逐笔列出。
 */
import { payrollPaymentStatusLabels, sortPayrollPayments } from '../services/payrollPayments';
import type { PayrollPayment } from '../types/payroll';

const money = (value: number) => value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// 列表单元格：笔数多时也只列单号，金额与状态留给工资条弹窗，避免把行撑高。
export function PayrollPaymentNumbers({ payments }: { payments: PayrollPayment[] }) {
  if (!payments.length) return null;
  return (
    <ul className="payroll-payment-numbers">
      {payments.map(payment => (
        <li key={payment.id} title={`${payment.date} · ¥${money(payment.amount)} · ${payrollPaymentStatusLabels[payment.status]}`}>
          {payment.recordNumber || '未生成单号'}
        </li>
      ))}
    </ul>
  );
}

// 工资条弹窗：单号、日期、金额、状态逐笔列出，与打印版「付款批次」表同口径。
export function PayrollPaymentList({ payments }: { payments: PayrollPayment[] }) {
  const batches = sortPayrollPayments(payments);
  if (!batches.length) return <p className="payroll-payment-empty">尚未登记付款</p>;
  return (
    <table className="payroll-payment-list">
      <thead><tr><th>付款单号</th><th>付款日期</th><th>付款金额</th><th>状态</th></tr></thead>
      <tbody>
        {batches.map(payment => (
          <tr key={payment.id}>
            <td>{payment.recordNumber || '未生成单号'}</td>
            <td>{payment.date}</td>
            <td>{money(payment.amount)}</td>
            <td>{payrollPaymentStatusLabels[payment.status]}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
