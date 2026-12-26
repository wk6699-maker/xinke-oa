import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { InvoiceDetailDialog } from '../../src/components/InvoiceDetailDialog';
import type { InventoryData, InvoiceEntry } from '../../src/types/inventory';

const entry: InvoiceEntry = {
  id: 'entry-1', kind: 'purchase', number: 'DETAIL-1', date: '2026-12-20', invoiceType: 'vat13Special', amount: 120.5,
  partyName: 'Detail supplier', productName: 'Detail item', documentId: 'doc-1', standalone: false,
  registryInvoiceId: 'invoice-1', createdBy: 'admin', note: 'Detail note',
  attachments: [{ id: 'file-1', name: 'detail.pdf', url: '/files/detail.pdf' }],
} as unknown as InvoiceEntry;

function render(overrides: Partial<InvoiceEntry> = {}, dataOverrides: Partial<InventoryData> = {}) {
  const data = {
    documents: [], products: [], clients: [], suppliers: [], operators: [{ id: 'admin', name: '王柯' }],
    invoiceModel: { schemaVersion: 2, invoices: [], allocations: [
      { id: 'allocation-1', invoiceId: 'invoice-1', sourceType: 'purchaseLine', sourceId: 'line-1', documentId: 'doc-1', amountMinor: 12050 },
      { id: 'allocation-2', invoiceId: 'other-invoice', sourceType: 'fee', sourceId: 'fee-1', documentId: 'fee-doc', amountMinor: 999 },
    ], issues: [] },
    ...dataOverrides,
  } as unknown as InventoryData;
  return renderToStaticMarkup(createElement(InvoiceDetailDialog, { entry: { ...entry, ...overrides }, data, onClose: () => {} }));
}

it('shows the invoice fields, its own allocations and attachments read-only', () => {
  const html = render();
  expect(html).toContain('发票详情');
  for (const text of ['DETAIL-1', '2026-12-20', '13%专票', '120.50', '有效', '采购收票', 'Detail supplier', 'Detail item', 'doc-1', '王柯', 'Detail note', 'detail.pdf']) expect(html).toContain(text);
  expect(html).toContain('业务来源分配');
  expect(html).toContain('采购入库 · doc-1 / line-1');
  expect(html).toContain('120.50');
  // 只列本发票的分配，不混入其它发票的分配。
  expect(html).not.toContain('fee-1');
  // 纯只读：没有输入控件，没有修改 / 作废 / 删除按钮。
  expect(html).not.toContain('<input');
  expect(html).not.toContain('<select');
  expect(html).not.toContain('<textarea');
  expect(html).not.toMatch(/aria-label="(修改|作废|删除)[^"]*"/);
  expect(html).toContain('aria-label="关闭发票详情"');
});

it('shows the void reason and status for a voided invoice', () => {
  const html = render({ voidedAt: '2026-12-21T00:00:00.000Z', voidReason: '重复登记' });
  expect(html).toContain('已作废');
  expect(html).toContain('作废信息');
  expect(html).toContain('作废原因：重复登记');
  expect(html).not.toContain('aria-label="删除');
});

it('shows the standalone fallback and empty attachment state', () => {
  const html = render({ standalone: true, documentId: '', registryInvoiceId: undefined, attachments: [], invoiceType: 'vat1General' });
  expect(html).toContain('独立登记');
  expect(html).toContain('独立登记发票，无业务来源分配');
  expect(html).toContain('暂无附件');
  expect(html).toContain('1%普票');
  expect(html).not.toContain('作废信息');
});
