/**
 * 采购收票行的「已收票记录」查看弹窗（票 27）：只读展示该采购商品行或手工成本行的已收票记录与
 * 「已收票 / 应收 / 待收」汇总，卡片样式与「多业务登记发票」弹窗里的已收票记录卡片一致。
 * 票 46 起在备注之后提供「修改」「删除」操作列：传入权限与回调时由调用方决定可用动作，不传则只读。
 */
import { invoiceTypes } from '../../shared/invoice-ledger.mjs';
import { invoiceQuantityThousandths } from '../../shared/invoice-model.mjs';
import type { InventoryData } from '../types/inventory';
import { Modal } from './Common';
import { InvoiceRecordCard } from './InvoiceRecordCard';

export type PurchaseInvoiceRecordSource = {
  sourceType: 'purchaseLine' | 'cost';
  sourceId: string;
  documentId: string;
  partyId: string;
  expectedMinor: number;
  registeredMinor: number;
  remainingMinor: number;
  label?: string;
  recordNumber?: string;
  invoiceType?: string;
};

export type PurchaseInvoiceRecordsDialogProps = {
  source: PurchaseInvoiceRecordSource;
  data: InventoryData;
  onClose: () => void;
  canEditInvoice?: boolean;
  /** 一步删除 active 发票（作废 + 删除）需要同时具备作废与删除权限。 */
  canDeleteInvoice?: boolean;
  canDeleteVoided?: boolean;
  onEditInvoice?: (invoiceId: string) => void;
  onDeleteInvoice?: (invoiceId: string) => Promise<boolean>;
  onDeleteVoided?: (invoiceId: string) => Promise<boolean>;
};

export function PurchaseInvoiceRecordsDialog({ source, data, onClose, canEditInvoice = false, canDeleteInvoice = false, canDeleteVoided = false, onEditInvoice, onDeleteInvoice, onDeleteVoided }: PurchaseInvoiceRecordsDialogProps) {
  const sameSource = (item: { sourceType: string; sourceId: string; documentId?: string }) => item.sourceType === source.sourceType && item.sourceId === source.sourceId && item.documentId === source.documentId;
  const invoices = (data.invoiceModel?.invoices || []).filter(invoice => invoice.direction === 'purchase' && invoice.partyId === source.partyId
    && (data.invoiceModel?.allocations || []).some(allocation => allocation.invoiceId === invoice.id && sameSource(allocation)));
  const allocatedMinor = (invoice: (typeof invoices)[number]) => (data.invoiceModel?.allocations || []).filter(item => item.invoiceId === invoice.id && sameSource(item)).reduce((sum, item) => sum + item.amountMinor, 0);
  // 票 41：该发票对本采购来源的登记数量（历史数量按各自精度换算到千分位）；无数量登记返回 null。
  const allocatedQuantity = (invoice: (typeof invoices)[number]) => {
    let total: number | null = null;
    for (const item of (data.invoiceModel?.allocations || []).filter(allocation => allocation.invoiceId === invoice.id && sameSource(allocation))) {
      const units = invoiceQuantityThousandths(item.quantityUnits ?? NaN, item.quantityPrecision ?? NaN);
      if (units !== null) total = (total ?? 0) + units;
    }
    return total;
  };
  return <Modal title={`已收票记录 · ${source.documentId}`} onClose={onClose} className="purchase-invoice-records-modal">
    <p className="invoice-record-meta">{[source.label?.trim() || '采购业务', source.invoiceType && invoiceTypes[source.invoiceType] || '需要发票', `采购单据 ${source.documentId}`].join(' · ')}</p>
    <InvoiceRecordCard direction="purchase" invoices={invoices} registeredMinor={source.registeredMinor} expectedMinor={source.expectedMinor} remainingMinor={source.remainingMinor} allocatedMinor={allocatedMinor} allocatedQuantity={allocatedQuantity}
      canEditInvoice={canEditInvoice} canDeleteInvoice={canDeleteInvoice} canDeleteVoided={canDeleteVoided}
      onEditInvoice={onEditInvoice} onDeleteInvoice={onDeleteInvoice} onDeleteVoided={onDeleteVoided} />
    <div className="modal-actions"><button type="button" className="secondary-btn" aria-label="关闭已收票记录" onClick={onClose}>关闭</button></div>
  </Modal>;
}
