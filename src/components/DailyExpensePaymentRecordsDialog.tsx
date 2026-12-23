/**
 * 日常费用登记付款页签「查看」弹窗（票 24）：已完成付款（已付清）的行从操作列「查看」打开，
 * 只读展示该费用的付款汇总与逐笔付款记录；交互与客户费用行「已开票记录」的查看弹窗一致——
 * 独立弹窗、只读、底部「关闭」。不提供登记、修改、删除入口。
 */
import { Paperclip } from 'lucide-react';
import type { DailyExpense } from '../types/domain';
import { dailyExpensePaymentRecordStatusLabel, dailyExpenseStatusLabels, dailyExpenseTotals } from '../services/dailyExpensePayment';
import { fundsMinorToDecimal } from '../services/fundsMoney';
import { Modal, ScrollableRecords } from './Common';
import './DailyExpensePaymentRecordsDialog.css';

const money = (minor: number) => '¥' + fundsMinorToDecimal(minor).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export function DailyExpensePaymentRecordsDialog({ expense, onClose }: { expense: DailyExpense; onClose: () => void }) {
  const history = expense.paymentRecords || [];
  const totals = dailyExpenseTotals(expense);
  return <Modal title={`付款记录 · ${expense.docId}`} onClose={onClose} className="daily-expense-payment-records-modal">
    <p className="daily-expense-payment-context">{expense.docId} · {expense.expenseType} · {expense.reimburser}</p>
    <p className="daily-expense-payment-summary">
      <span>费用金额<strong>{money(totals.amountMinor)}</strong></span>
      <span>已付金额<strong>{money(totals.paidMinor)}</strong></span>
      <span>待付金额<strong>{money(totals.remainingMinor)}</strong></span>
      <span>付款状态<strong>{dailyExpenseStatusLabels[totals.status]}</strong></span>
    </p>
    <div className="record-attachments" aria-label="付款记录">
      <div className="record-attachments-head"><strong>付款记录</strong><span>合计已付 {money(totals.paidMinor)}</span></div>
      {history.length ? <ScrollableRecords className="cost-payment-history-wrap"><table className="cost-payment-history-table" aria-label="付款记录">
        <thead><tr>{['付款日期', '金额', '方式', '备注', '附件', '经办人', '状态'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{history.map(payment => <tr key={payment.id}>
          <td>{payment.date}</td>
          <td>{payment.amount.toFixed(2)}</td>
          <td>{payment.method}</td>
          <td>{payment.note || '-'}</td>
          <td>{payment.attachments?.length ? <div className="cost-payment-history-attachments">{payment.attachments.map(file => <a className="icon-btn" key={file.id} href={file.url} title={`打开付款凭证 ${file.name}`} aria-label={`打开付款凭证 ${file.name}`} target="_blank" rel="noreferrer"><Paperclip size={15} /></a>)}</div> : '-'}</td>
          <td>{payment.operatorName || payment.operatorId || '-'}</td>
          <td className={payment.status === 'rejected' ? 'funds-rejected-status' : ''}>{dailyExpensePaymentRecordStatusLabel(payment.status)}</td>
        </tr>)}</tbody>
      </table></ScrollableRecords> : <span className="attachment-empty">暂无付款记录</span>}
    </div>
    <div className="modal-actions"><button type="button" className="secondary-btn" aria-label="关闭付款记录" onClick={onClose}>关闭</button></div>
  </Modal>;
}
