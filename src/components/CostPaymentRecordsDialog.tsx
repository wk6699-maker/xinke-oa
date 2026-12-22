/**
 * 上下游付款管理页手工成本行的「查看记录」弹窗：只读展示该笔手工成本的全部付款记录，
 * 卡片与表格沿用「登记成本付款」弹窗的付款记录区（.record-attachments + .cost-payment-history-table）。
 */
import { useEffect, useState } from 'react';
import { Paperclip } from 'lucide-react';
import { money } from '../services/formatters';
import { recordNumber } from '../services/recordNumber';
import { isPostedReviewProjection } from '../services/fundsHistoryPresentation';
import type { CostPaymentRecord } from '../types/domain';
import type { FundsAccountsData } from '../types/funds';
import type { SupplierExpense } from '../types/inventory';
import { Modal, ScrollableRecords } from './Common';
import './CostPaymentRecordsDialog.css';

function paymentStatusLabel(record: CostPaymentRecord): string {
  if (!record.paymentReview) return '已入账';
  if (record.paymentReview.status === 'rejected') return `已驳回：${record.paymentReview.rejectionReason}`;
  if (record.paymentReview.status === 'verified' || isPostedReviewProjection(record.paymentReview)) return '已入账';
  return '待补录';
}

export default function CostPaymentRecordsDialog({ expense, onClose }: { expense: SupplierExpense; onClose: () => void }) {
  const [accounts, setAccounts] = useState<FundsAccountsData | null>(null);
  useEffect(() => {
    let cancelled = false;
    void fetch('/api/funds/accounts', { credentials: 'include' })
      .then(async response => {
        if (!response.ok) return;
        const data = await response.json() as FundsAccountsData;
        if (!cancelled) setAccounts(data);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  const records = expense.paymentRecords || [];
  const total = records.reduce((sum, record) => sum + record.totalAmount, 0);
  const accountName = (record: CostPaymentRecord) => {
    const accountId = record.fundsAccountId || record.paymentReview?.accountId;
    if (!accountId) return '—';
    const name = accounts?.accounts.find(account => account.id === accountId)?.name;
    return name || (accounts ? '—' : '正在加载账户');
  };
  return <Modal title={`付款记录 · ${recordNumber(expense)}`} onClose={onClose} className="cost-payment-records-modal">
    <div className="record-attachments" aria-label="付款记录">
      <div className="record-attachments-head"><strong>付款记录</strong><span>合计已付 {money(total)}</span></div>
      {records.length ? <ScrollableRecords className="cost-payment-history-wrap"><table className="cost-payment-history-table" aria-label="付款记录">
        <thead><tr><th scope="col">单据ID</th><th scope="col">付款日期</th><th scope="col">付款金额</th><th scope="col">付款方式</th><th scope="col">操作员</th><th scope="col">入账状态</th><th scope="col">附件</th></tr></thead>
        <tbody>{records.map(record => <tr key={record.id}>
          <td>{(record.recordNumber || record.id).replace(/^FK-(\d{8})-0(\d{4})$/, 'FK$1$2')}</td>
          <td>{record.paymentDate || '-'}</td>
          <td>{money(record.totalAmount)}{record.costIds.length > 1 && <small>合并 {record.costIds.length} 笔</small>}</td>
          <td>{accountName(record)}</td>
          <td>{record.operatorName || '-'}</td>
          <td>{paymentStatusLabel(record)}</td>
          <td>{record.attachments.length ? <div className="cost-payment-history-attachments">{record.attachments.map(file => <a className="icon-btn" key={file.id} href={file.url} title={`打开付款凭证 ${file.name}`} aria-label={`打开付款凭证 ${file.name}`} target="_blank" rel="noreferrer"><Paperclip size={15} /></a>)}</div> : '-'}</td>
        </tr>)}</tbody>
      </table></ScrollableRecords> : <span className="attachment-empty">暂无付款记录</span>}
    </div>
    <div className="modal-actions"><button type="button" className="secondary-btn" aria-label="关闭付款记录" onClick={onClose}>关闭</button></div>
  </Modal>;
}
