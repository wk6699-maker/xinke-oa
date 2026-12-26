/**
 * 日常费用登记付款页签「查看」弹窗（票 24）：已完成付款（已付清）的行从操作列「查看」打开，
 * 展示该费用的付款汇总与逐笔付款记录；交互与客户费用行「已开票记录」的查看弹窗一致——
 * 独立弹窗、底部「关闭」。
 * 票 34：有修改/删除权限时在操作列提供修改与删除入口——修改关闭本弹窗并进入登记付款弹窗的编辑态，
 * 删除在本弹窗内二次确认后调用传入的删除回调，成功后留在本弹窗并展示最新记录。
 */
import { useState } from 'react';
import { Paperclip, Pencil, Trash2 } from 'lucide-react';
import type { DailyExpense } from '../types/domain';
import { dailyExpensePaymentRecordStatusLabel, dailyExpenseStatusLabels, dailyExpenseTotals } from '../services/dailyExpensePayment';
import { fundsMinorToDecimal } from '../services/fundsMoney';
import { Modal, ScrollableRecords } from './Common';
import './DailyExpensePaymentRecordsDialog.css';

type PaymentRecord = NonNullable<DailyExpense['paymentRecords']>[number];

const money = (minor: number) => '¥' + fundsMinorToDecimal(minor).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export function DailyExpensePaymentRecordsDialog({ expense, onClose, canEditPayment = false, canDeletePayment = false, onEditPayment, onDeletePayment }: {
  expense: DailyExpense;
  onClose: () => void;
  canEditPayment?: boolean;
  canDeletePayment?: boolean;
  onEditPayment?: (payment: PaymentRecord) => void;
  onDeletePayment?: (payment: PaymentRecord) => Promise<void>;
}) {
  const [pendingDelete, setPendingDelete] = useState<PaymentRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const history = expense.paymentRecords || [];
  const totals = dailyExpenseTotals(expense);
  const canAct = canEditPayment || canDeletePayment;
  const confirmDelete = async () => {
    const payment = pendingDelete;
    if (!payment || deleting || !onDeletePayment) return;
    setDeleting(true); setError('');
    try {
      await onDeletePayment(payment);
      setPendingDelete(null);
    } catch (failure) {
      setPendingDelete(null);
      setError(failure instanceof Error ? failure.message : '删除失败');
    } finally { setDeleting(false); }
  };
  return <>
    <Modal title={`付款记录 · ${expense.docId}`} onClose={onClose} className="daily-expense-payment-records-modal">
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
          <thead><tr>{['付款日期', '金额', '方式', '备注', '附件', '经办人', '状态', ...(canAct ? ['操作'] : [])].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{history.map(payment => <tr key={payment.id}>
            <td>{payment.date}</td>
            <td>{payment.amount.toFixed(2)}</td>
            <td>{payment.accountName || payment.method || '—'}</td>
            <td>{payment.note || '-'}</td>
            <td>{payment.attachments?.length ? <div className="cost-payment-history-attachments">{payment.attachments.map(file => <a className="icon-btn" key={file.id} href={file.url} title={`打开付款凭证 ${file.name}`} aria-label={`打开付款凭证 ${file.name}`} target="_blank" rel="noreferrer"><Paperclip size={15} /></a>)}</div> : '-'}</td>
            <td>{payment.operatorName || payment.operatorId || '-'}</td>
            <td className={payment.status === 'rejected' ? 'funds-rejected-status' : ''}>{dailyExpensePaymentRecordStatusLabel(payment.status)}</td>
            {canAct && <td><div className="cost-payment-history-actions">
              {canEditPayment && <button type="button" className="icon-btn" disabled={deleting} title="修改付款记录" aria-label={`修改日常费用付款 ${payment.date}`} onClick={() => onEditPayment?.(payment)}><Pencil size={15} /></button>}
              {canDeletePayment && <button type="button" className="icon-btn danger" disabled={deleting} title="删除付款记录" aria-label={`删除日常费用付款 ${payment.date}`} onClick={() => { setError(''); setPendingDelete(payment); }}><Trash2 size={15} /></button>}
            </div></td>}
          </tr>)}</tbody>
        </table></ScrollableRecords> : <span className="attachment-empty">暂无付款记录</span>}
        {error && <p className="red" role="alert">{error}</p>}
      </div>
      <div className="modal-actions"><button type="button" className="secondary-btn" aria-label="关闭付款记录" onClick={onClose}>关闭</button></div>
    </Modal>
    {pendingDelete && <Modal title="删除日常费用付款" onClose={() => { if (!deleting) setPendingDelete(null); }} className="confirm-modal" backdropClassName="confirm-backdrop">
      <p className="confirm-message">确定删除这笔 {pendingDelete.amount.toFixed(2)} 元的日常费用付款吗？删除后原资金分录作废、账户余额同步恢复。</p>
      <div className="modal-actions"><button type="button" className="secondary-btn" disabled={deleting} onClick={() => setPendingDelete(null)}>取消</button><button type="button" className="primary-btn" disabled={deleting} onClick={() => void confirmDelete()}><Trash2 size={16} />确认删除</button></div>
    </Modal>}
  </>;
}
