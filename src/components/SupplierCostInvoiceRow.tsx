/**
 * 发票台账的供应商成本行：展示成本来源的日期、供应商、发票要求与应收待收金额，并提供登记收票与查看入口。
 */
import type { InventoryData } from '../types/inventory';
import type { supplierCostInvoiceRows } from '../services/supplierCostInvoiceRows';
import type { BusinessInvoiceSource } from '../services/businessInvoiceSources';
import { invoiceTypes } from '../../shared/invoice-ledger.mjs';

type Source = ReturnType<typeof supplierCostInvoiceRows>[number];
export function SupplierCostInvoiceRow({ source, data, busy, onRegister, onView, onOpenSource }: {
  source: Source; data: InventoryData; busy: boolean;
  onRegister: (source: Source) => void;
  onView?: (source: Source) => void;
  onOpenSource?: (source: BusinessInvoiceSource, clientId?: string) => void;
}) {
  return <tr className="invoice-ledger-parent" data-cost-source={source.sourceId}>
    <td className="invoice-document-id">{onOpenSource && source.clientId ? <button type="button" className="invoice-customer-link" aria-label={`查看成本明细 ${source.documentId} ${source.recordNumber || source.label}`} onClick={() => onOpenSource(source, source.clientId)}>{source.documentId}</button> : source.documentId}<small>{source.recordNumber || '客户成本'}</small></td>
    <td>{source.date || '-'}</td><td>{data.suppliers.find(supplier => supplier.id === source.partyId)?.name || '-'}</td>
    <td>{source.label?.trim() || '-'}<small>客户成本</small></td><td>-</td><td>-</td>
    <td>{source.invoiceType && invoiceTypes[source.invoiceType] || '需要发票'}</td>
    <td>-</td><td>-</td><td>{(source.registeredMinor / 100).toFixed(2)}<small>应收 {(source.expectedMinor / 100).toFixed(2)} · 待收 {(source.remainingMinor / 100).toFixed(2)}</small></td>
    <td className="invoice-fee-actions">{onView && <button type="button" disabled={busy} onClick={() => onView(source)}>查看</button>}{data.permissions.includes('invoiceLedgerCreate') && <button type="button" disabled={busy} onClick={() => onRegister(source)}>登记</button>}</td>
  </tr>;
}
