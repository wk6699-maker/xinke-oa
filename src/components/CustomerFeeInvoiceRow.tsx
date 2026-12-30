/**
 * 发票台账中的客户费用行：展示客户费用单据的应开、已开与待开票金额，并提供登记开票入口。
 */
import type { InventoryData } from '../types/inventory';
import type { customerFeeInvoiceRows } from '../services/customerFeeInvoiceRows';
import { invoiceTypes } from '../../shared/invoice-ledger.mjs';
import { InvoiceCustomerLink, type OpenInvoiceCustomer } from './InvoiceCustomerLink';
import { Eye, Plus } from 'lucide-react';

type Source = ReturnType<typeof customerFeeInvoiceRows>[number];
export function CustomerFeeInvoiceRow({ source, data, busy, onRegister, onOpenClient, onView }: { source: Source; data: InventoryData; busy: boolean; onRegister: (source: Source) => void; onOpenClient?: OpenInvoiceCustomer; onView?: (source: Source) => void }) {
  return <tr className="invoice-ledger-parent" data-fee-source={source.sourceId}>
    <td><InvoiceCustomerLink clientId={source.partyId} label={data.clients.find(client => client.id === source.partyId)?.company} onOpen={onOpenClient} /></td><td>{source.date || '-'}</td>
    <td className="invoice-fee-document"><InvoiceCustomerLink clientId={source.partyId} documentId={source.documentId} label={source.documentId} onOpen={onOpenClient} /></td>
    <td>-</td><td>{source.label?.trim() || '-'}<small>客户费用</small></td><td>-</td><td>-</td>
    <td>{source.invoiceType && invoiceTypes[source.invoiceType] || '需要发票'}</td>
    <td>-</td><td>-</td><td>{(source.registeredMinor / 100).toFixed(2)}<small>应开 {(source.expectedMinor / 100).toFixed(2)} · 待开 {(source.remainingMinor / 100).toFixed(2)}</small></td>
    <td className="invoice-fee-actions">{onView && <button type="button" className="icon-btn invoice-row-action" aria-label="查看" title="查看" disabled={busy} onClick={() => onView(source)}><Eye size={16} /></button>}{data.permissions.includes('invoiceLedgerCreate') && source.remainingMinor > 0 && <button type="button" className="icon-btn invoice-row-action" aria-label="登记" title="登记" disabled={busy} onClick={() => onRegister(source)}><Plus size={16} /></button>}</td>
  </tr>;
}
