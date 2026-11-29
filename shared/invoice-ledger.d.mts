import type { InvoiceEntry, InventoryDocument, Product } from '../src/types/inventory';
export function invoiceStockTotals(inventory: { products: Product[]; invoiceEntries?: InvoiceEntry[]; documents: InventoryDocument[] }, products?: Product[]): { unit: string; remaining: number; available: number }[];
export const invoiceTypes: Record<string, string>;
export function invoiceRequired(status?: string): boolean;
export const invoicePermissions: readonly [{ readonly key: 'invoiceLedgerView'; readonly label: string }, { readonly key: 'invoiceLedgerCreate'; readonly label: string }, { readonly key: 'invoiceLedgerEdit'; readonly label: string }, { readonly key: 'invoiceLedgerVoid'; readonly label: string }, { readonly key: 'invoiceLedgerDelete'; readonly label: string }];
export function invoiceLineTotals(entries: InvoiceEntry[], documentId: string, productId: string, lineId?: string, includeUnassigned?: boolean): { quantity: number; amount: number };
export function invoiceProductTotals(inventory: { invoiceEntries?: InvoiceEntry[]; documents: InventoryDocument[] }, productId: string): { received: number; issued: number; pending: number; remaining: number; available: number };
