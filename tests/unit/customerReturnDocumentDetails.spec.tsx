import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { CustomerReturnDocumentDetails } from '../../src/components/CustomerReturnDocumentDetails';
import type { InventoryData, InventoryDocument } from '../../src/types/inventory';

const document = { id: '2026112500001', kind: 'customerReturn', status: 'confirmed', clientId: 'client', feeDocId: 'fee', sourceId: 'sale', date: '2026-11-25', bucket: 'pending', version: 2, lines: [{ productId: 'p', quantity: 1, cost: 9700, serials: [{ serial: 'SN1', mac: 'MAC1' }], deviceIds: [] }] } as InventoryDocument;
const data = { clients: [{ id: 'client', company: '客户公司', name: '客户联系人' }], products: [{ id: 'p', name: '摄像头', specification: 'ds2251', unit: '台' }] } as InventoryData;
function render(doc = document, permissions = ['inventoryCost', 'inventoryCustomerReturnReverse']) {
  return renderToStaticMarkup(<CustomerReturnDocumentDetails document={doc} data={data} can={key => permissions.includes(key)} busy={false} operator={() => '王科'} onSource={() => {}} onClient={() => {}} onReverse={() => {}} actions={<button>编辑</button>} />);
}
it('renders a return sheet with metadata, quantities, totals and related document actions', () => {
  const html = render();
  for (const text of ['客户退货单', '客户公司', '退货日期', '待处理', 'ds2251', '97.00', '原出库单', '查看客户费用单', '撤销', '备注', '附件', 'SN1 / MAC1', '操作信息']) expect(html).toContain(text);
  expect(html).toContain('class="dispatch-sheet-quantity">1<span> 台</span>');
  expect(html).not.toContain('收款信息');
  expect(html).not.toContain('客户联系人');
});
it('hides restricted costs and reversal actions', () => {
  const html = render(document, []);
  expect(html).not.toContain('97.00');
  expect(html).not.toContain('成本金额');
  expect(html).not.toContain('撤销</button>');
});
it('preserves draft actions and displays sellable return disposition', () => {
  const html = render({ ...document, status: 'draft', bucket: 'sellable' });
  expect(html).toContain('草稿');
  expect(html).toContain('<dd>可售</dd>');
  expect(html).toContain('编辑</button>');
});
