/**
 * 客户费用记录的「已开票记录」查看弹窗（票 23）：只读展示该条客户费用记录的已开票记录与
 * 已开票 / 应开 / 待开汇总，卡片样式与「多业务登记发票」弹窗里的已开票记录卡片一致。
 */
import { invoiceTypes } from '../../shared/invoice-ledger.mjs';
import type { customerFeeInvoiceRows } from '../services/customerFeeInvoiceRows';
import type { InventoryData } from '../types/inventory';
import { Modal } from './Common';
import { InvoiceRecordCard } from './InvoiceRecordCard';

type Source = ReturnType<typeof customerFeeInvoiceRows>[number];

export function CustomerFeeInvoiceRecordsDialog({ source, data, onClose }: { source: Source; data: InventoryData; onClose: () => void }) {
  const invoices = (data.invoiceModel?.invoices || []).filter(invoice => invoice.direction === 'customer' && invoice.partyId === source.partyId
    && (data.invoiceModel?.allocations || []).some(allocation => allocation.invoiceId === invoice.id && allocation.sourceType === 'fee' && allocation.sourceId === source.sourceId && allocation.documentId === source.documentId));
  const allocatedMinor = (invoice: (typeof invoices)[number]) => (data.invoiceModel?.allocations || []).filter(item => item.invoiceId === invoice.id && item.sourceType === 'fee' && item.sourceId === source.sourceId && item.documentId === source.documentId).reduce((sum, item) => sum + item.amountMinor, 0);
  return <Modal title={`已开票记录 · ${source.documentId}`} onClose={onClose} className="customer-fee-invoice-records-modal">
    <p className="invoice-record-meta">{source.label?.trim() || '客户费用'} · {source.invoiceType && invoiceTypes[source.invoiceType] || '需要发票'} · 客户费用单据 {source.documentId}</p>
    <InvoiceRecordCard direction="customer" invoices={invoices} registeredMinor={source.registeredMinor} expectedMinor={source.expectedMinor} remainingMinor={source.remainingMinor} allocatedMinor={allocatedMinor} />
    <div className="modal-actions"><button type="button" className="secondary-btn" aria-label="关闭已开票记录" onClick={onClose}>关闭</button></div>
  </Modal>;
}
