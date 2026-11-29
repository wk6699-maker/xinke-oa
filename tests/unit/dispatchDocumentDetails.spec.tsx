import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DispatchDocumentDetails } from '../../src/components/DispatchDocumentDetails';
import type { InventoryData, InventoryDocument } from '../../src/types/inventory';

const document = { id: '2026112510001', kind: 'dispatch', status: 'confirmed', mode: 'sale', clientId: 'c1', feeDocId: 'sale-1', date: '2026-11-25', version: 3, employee: '王科', attachments: [], lines: [{ id: 'line1', productId: 'p1', productName: '摄像头', quantity: 2, unitPrice: 150, cost: 19400, paymentStatus: 'paid', paymentMethod: '银行转账', invoiceStatus: 'vat1General', serials: [], deviceIds: [] }] } as InventoryDocument;
const data = { clients: [{ id: 'c1', name: '客户联系人', company: '客户公司名称' }], products: [{ id: 'p1', name: '摄像头', specification: 'ds2251', unit: '台', serialized: false }] } as InventoryData;
function render(permissions: string[]) {
  return renderToStaticMarkup(<DispatchDocumentDetails document={document} data={data} can={key => permissions.includes(key)} busy={false} operator={() => '王科'} onPayment={() => {}} onInvoice={() => {}} onClient={() => {}} onPrint={() => {}} onReverse={() => {}} />);
}
it('renders document summary, line actions and correctly calculated totals', () => {
  const html = render(['inventoryCost', 'inventorySalePrice', 'paymentEdit', 'clients', 'invoiceLedgerView', 'inventoryExport', 'inventoryDispatchReverse']);
  expect(html).toContain('商品出库单');
  expect(html).toContain('客户公司名称');
  expect(html).not.toContain('客户联系人');
  expect(html).toContain('2026112510001');
  expect(html).toContain('修改支付方式');
  expect(html).toContain('aria-label="修改支付方式"');
  expect(html).not.toContain('修改支付方式</button>');
  expect(html).not.toContain('发票明细</button>');
  expect(html).toContain('未选择账户');
  expect(html).not.toContain('银行转账');
  expect(html).toContain('发票明细');
  expect(html).toContain('300.00');
  expect(html).toContain('194.00');
  expect(html).not.toContain('序列号 / MAC');
  expect(html).toContain('class="dispatch-sheet-quantity">2<span> 台</span>');
  expect(html).not.toContain('采购来源');
  expect(html).toContain('查看客户费用单');
});
it('shows the linked collection account instead of the payment category', () => {
  const linked = { ...document, lines: document.lines.map(line => ({ ...line, paymentAccountName: '公司建设银行' })) };
  const html = renderToStaticMarkup(<DispatchDocumentDetails document={linked} data={data} can={() => false} busy={false} operator={() => ''} onPayment={() => {}} onInvoice={() => {}} onClient={() => {}} onPrint={() => {}} onReverse={() => {}} />);
  expect(html).toContain('公司建设银行');
  expect(html).not.toContain('银行转账');
});
it('does not expose restricted amounts or commands without permissions', () => {
  const html = render([]);
  for (const text of ['194.00', '300.00', '修改支付方式', '发票明细', '打印</button>', '撤销</button>']) expect(html).not.toContain(text);
});

it('uses the same sheet for historical, multi-product and inactive independent sales', () => {
  for (const status of ['draft', 'confirmed', 'reversed', 'cancelled'] as const) {
    const sale = { ...document, status, lines: [document.lines[0], { ...document.lines[0], id: 'line2', quantity: 1, unitPrice: 200, cost: 10000, paymentStatus: 'unpaid' as const, invoiceStatus: 'notRequired' as const }] };
    const html = renderToStaticMarkup(<DispatchDocumentDetails document={sale} data={data} can={() => true} busy={false} operator={() => '王科'} onPayment={() => {}} onInvoice={() => {}} onClient={() => {}} onPrint={() => {}} onReverse={() => {}} />);
    expect(html).toContain('class="dispatch-sheet"');
    for (const heading of ['序号', '商品名称', '型号', '数量', '成本金额', '销售金额', '收款信息', '发票要求', '操作']) expect(html).toContain(`<th>${heading}</th>`);
    expect(html).toContain('500.00');
    expect(html).toContain('294.00');
    expect(html).not.toContain('序列号 / MAC');
    expect((html.match(/aria-label="发票明细"/g) || []).length).toBe(1);
    expect((html.match(/aria-label="修改支付方式"/g) || []).length).toBe(status === 'confirmed' ? 1 : 0);
  }
});
