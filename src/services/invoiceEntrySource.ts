/**
 * 发票条目来源：反查出库/费用单号与客户，定位可开票来源，校验权限与行唯一性。
 */
import type { InventoryData, InvoiceEntry } from '../types/inventory';
import type { BusinessInvoiceSource } from './businessInvoiceSources';
import { recordNumber } from './recordNumber';

export function invoiceCustomerDocuments(data: InventoryData, entry: InvoiceEntry) {
  if (entry.standalone) return { feeDocumentId: undefined, dispatchNumber: '-', clientId: entry.clientId };
  const document = entry.sourceType === 'fee' || entry.sourceType === 'cost' ? undefined
    : data.documents.find(item => item.id === entry.documentId && item.kind === 'dispatch');
  const feeDocumentId = document?.feeDocId || (entry.sourceType === 'fee' ? entry.documentId : entry.feeDocId);
  return {
    feeDocumentId,
    dispatchNumber: document ? recordNumber(document) : '-',
    clientId: document?.clientId || entry.clientId || data.fees.find(fee => fee.docId === feeDocumentId)?.clientId,
  };
}

export function invoiceEntrySource(data: InventoryData, entry: InvoiceEntry): BusinessInvoiceSource | undefined {
  if (!data.permissions.includes('invoiceLedgerView') || entry.standalone) return;
  if (entry.sourceType === 'fee' || entry.sourceType === 'cost') {
    const sources = data.invoiceManualSources?.filter(source => source.sourceType === entry.sourceType && source.sourceId === entry.sourceId && source.documentId === entry.documentId) || [];
    if (sources.length === 1) return { sourceType: sources[0].sourceType, sourceId: sources[0].sourceId, documentId: sources[0].documentId };
    return;
  }
  const documents = data.documents.filter(document => document.id === entry.documentId && document.kind === entry.kind);
  if (documents.length !== 1) return;
  const document = documents[0];
  const permission = document.kind === 'purchase' ? 'inventoryPurchaseView' : 'inventoryDispatchView';
  if (!data.permissions.includes(permission)) return;
  const lineId = entry.sourceId || entry.lineId;
  const lines = document.lines.filter(line => lineId ? line.id === lineId : line.productId === entry.productId);
  if (lines.length !== 1 || !lines[0].id) return;
  return { sourceType: document.kind === 'purchase' ? 'purchaseLine' : 'dispatchLine', sourceId: lines[0].id, documentId: document.id };
}
