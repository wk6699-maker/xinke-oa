import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { InventoryData } from '../../src/types/inventory';
import { supplierCostInvoiceRows } from '../../src/services/supplierCostInvoiceRows';
import { SupplierCostInvoiceRow } from '../../src/components/SupplierCostInvoiceRow';

const data = {
  permissions: ['invoiceLedgerView', 'invoiceLedgerCreate'],
  suppliers: [{ id: 'supplier', name: '测试上下游' }],
  invoiceManualSources: [
    { sourceType: 'cost', sourceId: 'cost-1', documentId: '202611190002', clientId: 'client', direction: 'purchase', partyId: 'supplier', expectedMinor: 100000, version: 1, label: '设备费用', invoiceType: 'vat1General' },
    { sourceType: 'fee', sourceId: 'fee-1', documentId: '202611190002', direction: 'customer' },
  ],
  invoiceModel: { invoices: [{ id: 'active', status: 'active' }, { id: 'void', status: 'voided' }], allocations: [
    { invoiceId: 'active', sourceType: 'cost', sourceId: 'cost-1', documentId: '202611190002', amountMinor: 25000 },
    { invoiceId: 'void', sourceType: 'cost', sourceId: 'cost-1', documentId: '202611190002', amountMinor: 50000 },
    { invoiceId: 'active', sourceType: 'cost', sourceId: 'other', documentId: '202611190002', amountMinor: 10000 },
    { invoiceId: 'active', sourceType: 'cost', sourceId: 'cost-1', documentId: 'other', amountMinor: 10000 },
    { invoiceId: 'active', sourceType: 'fee', sourceId: 'cost-1', documentId: '202611190002', amountMinor: 10000 },
  ] },
} as InventoryData;

it('includes manual supplier costs and counts only active exact-source allocations', () => {
  expect(supplierCostInvoiceRows(data)).toMatchObject([{ sourceId: 'cost-1', registeredMinor: 25000, remainingMinor: 75000 }]);
  expect(supplierCostInvoiceRows({ ...data, permissions: [] })).toEqual([]);
  expect(supplierCostInvoiceRows({ ...data, invoiceManualSources: [] })).toEqual([]);
  const voided = { ...data, invoiceModel: { ...data.invoiceModel!, invoices: [] } };
  expect(supplierCostInvoiceRows(voided)).toMatchObject([{ registeredMinor: 0, remainingMinor: 100000 }]);
});

it('renders all eleven purchase columns, source navigation, invoice type and registration permission', () => {
  const source = supplierCostInvoiceRows(data)[0];
  const render = (inventory: InventoryData, remainingMinor = source.remainingMinor, onView?: () => void) => renderToStaticMarkup(createElement(SupplierCostInvoiceRow, {
    source: { ...source, remainingMinor }, data: inventory, busy: false, onRegister: () => {}, onView, onOpenSource: () => {},
  }));
  const html = render(data);
  expect(html.match(/<td[ >]/g)).toHaveLength(11);
  for (const text of ['202611190002', '测试上下游', '设备费用', '1%普票', '250.00', '应收 1000.00', '待收 750.00']) expect(html).toContain(text);
  // 查看 / 登记只保留图标，可访问名（aria-label）与悬停提示（title）不变。
  expect(html).toContain('aria-label="登记"');
  expect(html).toContain('aria-label="查看成本明细 ');
  // 查看按钮由调用方传入回调后渲染，所有行（含已收满）都显示。
  expect(render(data, 0, () => {})).toContain('aria-label="查看"');
  expect(render({ ...data, permissions: ['invoiceLedgerView'] }, 0, () => {})).not.toContain('aria-label="登记"');
  // 票 27：所有行都显示「登记」——未收满、已收满（remainingMinor=0）都保留按钮。
  expect(render(data, 0)).toContain('aria-label="登记"');
  expect(render(data)).not.toContain('>查看<');
  expect(render(data)).not.toContain('查看</button>');
  // 操作列的查看 / 登记按钮是 30px 图标按钮（invoice-fee-actions + invoice-row-action + icon-btn），不带可见文字。
  const actions = render(data, 0, () => {}).match(/<td[^>]*class="invoice-fee-actions"[^>]*>(.*?)<\/td>/)?.[1] ?? '';
  expect(actions).not.toContain('>查看');
  expect(actions).not.toContain('>登记');
  expect(actions.match(/<button/g)).toHaveLength(2);
  expect(actions.match(/<button[^>]*class="[^"]*invoice-row-action[^"]*"/g)).toHaveLength(2);
  expect(actions.match(/<svg/g)).toHaveLength(2);
});
