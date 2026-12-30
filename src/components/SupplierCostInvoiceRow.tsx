/**
 * 发票台账的上下游成本行：展示成本来源的日期、上下游、发票要求与应收待收金额，并提供登记收票与查看入口。
 */
import type { InventoryData } from '../types/inventory';
import type { supplierCostInvoiceRows } from '../services/supplierCostInvoiceRows';
import type { BusinessInvoiceSource } from '../services/businessInvoiceSources';
import { invoiceTypes } from '../../shared/invoice-ledger.mjs';
import { Eye, Plus } from 'lucide-react';

type Source = ReturnType<typeof supplierCostInvoiceRows>[number];
export function SupplierCostInvoiceRow({ source, data, busy, onRegister, onView, onOpenSource }: {
  source: Source; data: InventoryData; busy: boolean;
  onRegister: (source: Source) => void;
  onView?: (source: Source) => void;
  onOpenSource?: (source: BusinessInvoiceSource, clientId?: string) => void;
}) {
  return <tr className="invoice-ledger-parent" data-cost-source={source.sourceId}>
    <td>{data.suppliers.find(supplier => supplier.id === source.partyId)?.name || '-'}</td><td>{source.date || '-'}</td>
    <td className="invoice-document-id">{onOpenSource && source.clientId ? <button type="button" className="invoice-customer-link" aria-label={`查看成本明细 ${source.documentId} ${source.recordNumber || source.label}`} onClick={() => onOpenSource(source, source.clientId)}>{source.documentId}</button> : source.documentId}<small>{source.recordNumber || '客户成本'}</small></td>
    <td>{source.label?.trim() || '-'}<small>客户成本</small></td><td>-</td><td>-</td>
    <td>{source.invoiceType && invoiceTypes[source.invoiceType] || '需要发票'}</td>
    <td>-</td><td>-</td><td>{(source.registeredMinor / 100).toFixed(2)}<small>应收 {(source.expectedMinor / 100).toFixed(2)} · 待收 {(source.remainingMinor / 100).toFixed(2)}</small></td>
    <td className="invoice-fee-actions">{onView && <button type="button" className="icon-btn invoice-row-action" aria-label="查看" title="查看" disabled={busy} onClick={() => onView(source)}><Eye size={16} /></button>}{data.permissions.includes('invoiceLedgerCreate') && <button type="button" className="icon-btn invoice-row-action" aria-label="登记" title="登记" disabled={busy} onClick={() => onRegister(source)}><Plus size={16} /></button>}</td>
  </tr>;
}
