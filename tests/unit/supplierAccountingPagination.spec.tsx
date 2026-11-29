import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { SupplierAccountingSummary } from '../../src/components/SupplierAccountingSummary';
import type { InventoryData } from '../../src/types/inventory';

it('shows twenty suppliers by default while keeping totals for every supplier', () => {
  const suppliers = Array.from({ length: 21 }, (_, i) => ({ id: `s${i}`, name: `Supplier-${i}` }));
  const documents = suppliers.map(supplier => ({
    id: `purchase-${supplier.id}`, supplierId: supplier.id,
    kind: 'purchase', status: 'confirmed', date: '2026-11-15',
    supplierPaymentStatus: 'unpaid',
    lines: [{ productId: 'p', quantity: 1, amount: 10000, deviceIds: [], serials: [] }],
  }));
  const html = renderToStaticMarkup(createElement(SupplierAccountingSummary, {
    data: { suppliers, documents } as InventoryData,
    standalone: true, onRefresh: () => {}, onDocuments: () => {},
  }));
  expect(html).toContain('Supplier-19');
  expect(html).not.toContain('Supplier-20');
  expect(html).toContain('<option value="20" selected="">20</option>');
  expect(html).toContain('2100.00');
  expect(html).toContain('共 21 条');
});
