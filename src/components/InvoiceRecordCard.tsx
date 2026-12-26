/**
 * 发票记录卡片：展示某个方向 / 往来单位（或某条客户费用记录）的已开票 / 已收票记录与汇总。
 * 票 40 起纯只读：不再提供修改、作废、删除或登记操作，仅在「登记发票」弹窗与记录查看弹窗中展示。
 */
import { Paperclip } from 'lucide-react';
import { invoiceTypes } from '../../shared/invoice-ledger.mjs';
import { formatInvoiceQuantity } from '../../shared/invoice-model.mjs';
import type { InvoiceMaster } from '../../shared/invoice-model.mjs';
import { ScrollableRecords } from './Common';

export type InvoiceRecordDirection = 'purchase' | 'customer';

export type InvoiceRecordCardProps = {
  direction: InvoiceRecordDirection;
  invoices: InvoiceMaster[];
  registeredMinor: number;
  expectedMinor: number;
  remainingMinor: number;
  allocatedMinor: (invoice: InvoiceMaster) => number;
  /** 票 41：采购已收票记录的「登记数量」（千分位单位，null 表示无数量登记）；仅采购方向传入时显示该列。 */
  allocatedQuantity?: (invoice: InvoiceMaster) => number | null;
};

export function InvoiceRecordCard({ direction, invoices, registeredMinor, expectedMinor, remainingMinor, allocatedMinor, allocatedQuantity }: InvoiceRecordCardProps) {
  const title = direction === 'purchase' ? '已收票记录' : '已开票记录';
  const verb = direction === 'purchase' ? '已收票' : '已开票';
  const showQuantity = direction === 'purchase' && Boolean(allocatedQuantity);
  const columns = ['发票号码', '发票日期', '发票票种', '发票金额', '已分配金额', ...(showQuantity ? ['登记数量'] : []), '状态', '附件', '备注'];
  const money = (minor: number) => (minor / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return <div className="invoice-record-card" aria-label={title}>
    <div className="invoice-record-head">
      <strong>{title}</strong>
      <span>{`${verb} ¥${money(registeredMinor)} · ${direction === 'purchase' ? '应收' : '应开'} ¥${money(expectedMinor)} · ${direction === 'purchase' ? '待收' : '待开'} ¥${money(remainingMinor)}`}</span>
    </div>
    <ScrollableRecords>
      <table className="invoice-record-table" aria-label={title}>
        <thead><tr>{columns.map(label => <th key={label}>{label}</th>)}</tr></thead>
        <tbody>
          {invoices.map(invoice => {
            const voided = invoice.status === 'voided';
            const quantity = showQuantity ? allocatedQuantity!(invoice) : null;
            return <tr key={invoice.id}>
              <td>{invoice.number || '-'}</td>
              <td>{invoice.date || '-'}</td>
              <td>{invoice.invoiceType ? invoiceTypes[invoice.invoiceType] || invoice.invoiceType : '-'}</td>
              <td>{(invoice.amountMinor / 100).toFixed(2)}</td>
              <td>{(allocatedMinor(invoice) / 100).toFixed(2)}</td>
              {showQuantity && <td>{quantity === null ? '-' : formatInvoiceQuantity(quantity)}</td>}
              <td>{voided ? '已作废' : '有效'}</td>
              <td>{(invoice.attachments || []).map(file => <a key={file.id} href={file.url} target="_blank" rel="noreferrer" title={file.name} aria-label={file.name}><Paperclip size={16} /></a>)}</td>
              <td>{invoice.note || '-'}</td>
            </tr>;
          })}
          {!invoices.length && <tr><td colSpan={columns.length}>暂无{title}</td></tr>}
        </tbody>
      </table>
    </ScrollableRecords>
  </div>;
}
