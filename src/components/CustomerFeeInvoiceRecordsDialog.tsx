/**
 * 客户费用记录的「已开票记录」查看弹窗（票 23）：展示该条客户费用记录的已开票记录与
 * 已开票 / 应开 / 待开汇总，卡片样式与「多业务登记发票」弹窗里的已开票记录卡片一致。
 * 票 40 起纯只读：不再提供修改、删除操作。
 */
import { invoiceTypes } from '../../shared/invoice-ledger.mjs';
import { customerFeeInvoiceRows } from '../services/customerFeeInvoiceRows';
import type { InventoryData } from '../types/inventory';
import { Modal } from './Common';
import { InvoiceRecordCard } from './InvoiceRecordCard';

type Source = ReturnType<typeof customerFeeInvoiceRows>[number];

export type CustomerFeeInvoiceRecordsDialogProps = {
  source: Source;
  data: InventoryData;
  onClose: () => void;
};

export function CustomerFeeInvoiceRecordsDialog({ source, data, onClose }: CustomerFeeInvoiceRecordsDialogProps) {
  // 弹窗打开期间数据会随数据刷新，汇总按最新 data 重算，避免用打开时的旧快照。
  const current = customerFeeInvoiceRows(data).find(item => item.sourceType === source.sourceType && item.sourceId === source.sourceId && item.documentId === source.documentId) || source;
  const invoices = (data.invoiceModel?.invoices || []).filter(invoice => invoice.direction === 'customer' && invoice.partyId === source.partyId
    && (data.invoiceModel?.allocations || []).some(allocation => allocation.invoiceId === invoice.id && allocation.sourceType === 'fee' && allocation.sourceId === source.sourceId && allocation.documentId === source.documentId));
  const allocatedMinor = (invoice: (typeof invoices)[number]) => (data.invoiceModel?.allocations || []).filter(item => item.invoiceId === invoice.id && item.sourceType === 'fee' && item.sourceId === source.sourceId && item.documentId === source.documentId).reduce((sum, item) => sum + item.amountMinor, 0);
  return <Modal title={`已开票记录 · ${source.documentId}`} onClose={onClose} className="customer-fee-invoice-records-modal">
    <p className="invoice-record-meta">{source.label?.trim() || '客户费用'} · {source.invoiceType && invoiceTypes[source.invoiceType] || '需要发票'} · 客户费用单据 {source.documentId}</p>
    <InvoiceRecordCard direction="customer" invoices={invoices} registeredMinor={current.registeredMinor} expectedMinor={current.expectedMinor} remainingMinor={current.remainingMinor} allocatedMinor={allocatedMinor} />
    <div className="modal-actions"><button type="button" className="secondary-btn" aria-label="关闭已开票记录" onClick={onClose}>关闭</button></div>
  </Modal>;
}
