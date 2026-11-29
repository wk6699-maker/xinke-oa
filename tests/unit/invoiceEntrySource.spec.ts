import { expect, it } from 'vitest';
import { invoiceCustomerDocuments, invoiceEntrySource } from '../../src/services/invoiceEntrySource';
import type { InventoryData, InvoiceEntry } from '../../src/types/inventory';

const data = () => ({ permissions: ['invoiceLedgerView', 'inventoryPurchaseView'], documents: [{ id: 'purchase', kind: 'purchase', lines: [{ id: 'one', productId: 'product' }, { id: 'two', productId: 'product' }] }] } as InventoryData);
const entry = { id: 'entry', kind: 'purchase', documentId: 'purchase', productId: 'product', lineId: 'two' } as InvoiceEntry;

it('separates customer fee documents from actual dispatch documents', () => {
  const inventory = { ...data(), fees: [{ docId: 'fee-1', clientId: 'customer' }] } as InventoryData;
  const manual = { ...entry, kind: 'dispatch', sourceType: 'fee', documentId: 'fee-1', feeDocId: 'fee-1' } as InvoiceEntry;
  expect(invoiceCustomerDocuments(inventory, manual)).toEqual({ feeDocumentId: 'fee-1', dispatchNumber: '-', clientId: 'customer' });
  inventory.documents.push({ id: '2026112400001', kind: 'dispatch', feeDocId: 'sale-1', clientId: 'customer' } as InventoryData['documents'][number]);
  expect(invoiceCustomerDocuments(inventory, { ...manual, sourceType: 'dispatchLine', documentId: '2026112400001' })).toEqual({ feeDocumentId: 'sale-1', dispatchNumber: '2026112400001', clientId: 'customer' });
  expect(invoiceCustomerDocuments(inventory, { ...manual, standalone: true }).dispatchNumber).toBe('-');
  expect(invoiceCustomerDocuments(inventory, { ...manual, sourceType: undefined, documentId: 'missing' }).dispatchNumber).toBe('-');
});

it('resolves exact native and legacy inventory lines without product guessing', () => {
  expect(invoiceEntrySource(data(), entry)).toEqual({ sourceType: 'purchaseLine', sourceId: 'two', documentId: 'purchase' });
  expect(invoiceEntrySource(data(), { ...entry, sourceId: 'one' })?.sourceId).toBe('one');
  expect(invoiceEntrySource(data(), { ...entry, lineId: undefined })).toBeUndefined();
  expect(invoiceEntrySource(data(), { ...entry, lineId: 'missing' })).toBeUndefined();
  const inventory = data();
  inventory.documents[0].lines.pop();
  expect(invoiceEntrySource(inventory, { ...entry, lineId: undefined })?.sourceId).toBe('one');
});

it('does not expose missing, duplicate, standalone or unauthorized sources', () => {
  for (const permissions of [[], ['invoiceLedgerView'], ['inventoryPurchaseView']]) {
    expect(invoiceEntrySource({ ...data(), permissions }, entry)).toBeUndefined();
  }
  expect(invoiceEntrySource(data(), { ...entry, standalone: true })).toBeUndefined();
  expect(invoiceEntrySource(data(), { ...entry, documentId: 'missing' })).toBeUndefined();
  const inventory = data();
  inventory.documents.push(inventory.documents[0]);
  expect(invoiceEntrySource(inventory, entry)).toBeUndefined();
});

it('manual entries only use the server-authorized exact source projection', () => {
  const manual = { ...entry, sourceType: 'cost' as const, sourceId: 'cost' };
  const inventory = data();
  expect(invoiceEntrySource(inventory, manual)).toBeUndefined();
  inventory.invoiceManualSources = [{ sourceType: 'cost', sourceId: 'cost', documentId: 'purchase', direction: 'purchase', partyId: 'supplier', expectedMinor: 100, version: 1, label: 'cost' }];
  expect(invoiceEntrySource(inventory, manual)).toEqual({ sourceType: 'cost', sourceId: 'cost', documentId: 'purchase' });
  expect(invoiceEntrySource(inventory, { ...manual, documentId: 'other' })).toBeUndefined();
  inventory.invoiceManualSources.push(inventory.invoiceManualSources[0]);
  expect(invoiceEntrySource(inventory, manual)).toBeUndefined();
});
