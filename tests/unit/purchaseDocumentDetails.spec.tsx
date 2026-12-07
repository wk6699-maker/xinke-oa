import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PurchaseDocumentDetails } from '../../src/components/PurchaseDocumentDetails';
import type { InventoryData, InventoryDocument } from '../../src/types/inventory';

const document = { id: '2026112500001', kind: 'purchase', status: 'confirmed', supplierName: '供应商', date: '2026-11-25', version: 3, lines: [{ id: 'line1', productId: 'p1', quantity: 1, unitPrice: 5000, supplierPaymentStatus: 'onAccount', invoiceStatus: 'included', serials: [], deviceIds: [] }] } as InventoryDocument;
const data = { products: [{ id: 'p1', name: '服务器', specification: 'Server', unit: '台' }] } as InventoryData;
function render(doc = document, permissions = ['inventoryCost', 'invoiceLedgerView', 'inventoryPurchaseReverse']) {
  return renderToStaticMarkup(<PurchaseDocumentDetails document={doc} data={data} can={key => permissions.includes(key)} busy={false} operator={() => '操作员'} onInvoice={() => {}} onReverse={() => {}} />);
}
it('uses current document settlement after a formerly unpaid purchase is paid in full', () => {
  const html = render({ ...document, supplierPaidAmount: 5000 });
  expect(html).toContain('<dt>付款状态</dt><dd>已付款</dd>');
  expect(html).not.toContain('挂账');
  for (const text of ['采购入库单', '采购单价', '采购金额', '发票要求', '5000.00', '发票明细', '撤销', '备注', '附件']) expect(html).toContain(text);
  expect(html).toContain('class="dispatch-sheet-quantity">1<span> 台</span>');
});
it('shows partial, unpaid and unknown settlement without inventing per-line payments', () => {
  expect(render({ ...document, supplierPaidAmount: 2000 })).toContain('<dd>部分付款</dd>');
  expect(render()).toContain('<dd>未付款</dd>');
  const unknown = { ...document, lines: document.lines.map(line => ({ ...line, supplierPaymentStatus: undefined })) };
  expect(render(unknown)).toContain('<dd>待核实</dd>');
});
it('accounts for return offsets and preserves their records', () => {
  const html = render({ ...document, supplierPaidAmount: 4000, supplierOffsets: [{ id: 'offset', amount: 1000, date: '2026-11-25' }] } as InventoryDocument);
  expect(html).toContain('<dd>已结清</dd>');
  expect(html).toContain('退货冲抵明细');
  expect(html).toContain('1000.00');
});
it('does not expose restricted amounts or operations', () => {
  const html = render({ ...document, supplierPaidAmount: 5000, freight: 12500 }, []);
  for (const text of ['5000.00', '125.00', '采购单价', '采购金额', '发票明细', '撤销</button>']) expect(html).not.toContain(text);
});
it('keeps drafts distinct from confirmed settlement and retains serial details', () => {
  const html = render({ ...document, status: 'draft', lines: document.lines.map(line => ({ ...line, serials: [{ serial: 'SN123', mac: 'MAC123' }] })) });
  expect(html).toContain('<dt>付款状态</dt><dd>-</dd>');
  expect(html).toContain('草稿');
  expect(html).toContain('SN123 / MAC123');
});
it('uses the current supplier name instead of the supplier contact', () => {
  const currentData = { ...data, suppliers: [{ id: 's', name: '供应商公司', contact: '供应商联系人', phone: '' }] };
  const html = renderToStaticMarkup(<PurchaseDocumentDetails document={{ ...document, supplierId: 's', supplierName: '旧供应商名称' }} data={currentData} can={() => false} busy={false} operator={() => ''} onInvoice={() => {}} onReverse={() => {}} />);
  expect(html).toContain('供应商公司');
  expect(html).not.toContain('供应商联系人');
  expect(html).not.toContain('旧供应商名称');
});
it('shows the actual account or a legacy placeholder and puts edit before invoice', () => {
  const renderAccount = (name?: string, allowed = true) => renderToStaticMarkup(<PurchaseDocumentDetails document={{ ...document, lines: document.lines.map(line => ({ ...line, paymentAccountName: name })) }} data={data} can={() => allowed} busy={false} operator={() => ''} onInvoice={() => {}} onPayment={() => {}} onReverse={() => {}} />);
  expect(renderAccount()).toContain('请选择账户');
  const html = renderAccount('公司基本户');
  expect(html).toContain('<th>付款账户</th>');
  expect(html).toContain('公司基本户');
  expect(html.indexOf('title="修改付款账户"')).toBeLessThan(html.indexOf('title="发票明细"'));
  expect(renderAccount('公司基本户', false)).not.toContain('修改付款账户');
});
