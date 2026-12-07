import { expect, it } from 'vitest';
import { dispatchInvoiceStatus } from '../../src/services/dispatchInvoiceStatus';
import type { InventoryDocument, InvoiceEntry } from '../../src/types/inventory';

it('summarizes requirements and active registrations per exact product line', () => {
  const document = { id: 'd', lines: [{ id: 'l', productId: 'p', quantity: 2, invoiceStatus: 'vat1General' }] } as InventoryDocument;
  const entry = { id: 'i', kind: 'dispatch', documentId: 'd', lineId: 'l', productId: 'p', quantity: 1, amount: 10 } as InvoiceEntry;
  expect(dispatchInvoiceStatus(document, [])).toBe('待开票');
  expect(dispatchInvoiceStatus(document, [entry])).toBe('部分开票');
  expect(dispatchInvoiceStatus(document, [{ ...entry, quantity: 2 }])).toBe('已开票');
  expect(dispatchInvoiceStatus(document, [{ ...entry, voidedAt: '2026-11-23' }])).toBe('待开票');
  expect(dispatchInvoiceStatus(document, [{ ...entry, lineId: 'other' }])).toBe('待开票');
  document.lines[0].invoiceStatus = 'notRequired';
  expect(dispatchInvoiceStatus(document, [])).toBe('无需发票');
  document.lines[0].invoiceStatus = 'unknown';
  expect(dispatchInvoiceStatus(document, [])).toBe('未确定');
  document.lines.push({ ...document.lines[0], id: 'second', invoiceStatus: 'required' });
  expect(dispatchInvoiceStatus(document, [])).toBe('待开票 / 部分未确定');
});
