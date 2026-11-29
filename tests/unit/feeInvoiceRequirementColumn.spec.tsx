import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { FeeRecordRow, FeeRecordTableHeader, type FeeRecordRowItem } from '../../src/components/ModulePages';

it('includes a separate customer invoice requirement header', () => {
  expect(renderToStaticMarkup(<FeeRecordTableHeader />)).toContain('<span>客户发票要求</span>');
});

it('keeps the fee document and source link without showing the secondary record number', () => {
  const html = renderToStaticMarkup(<FeeRecordRow
    record={{ id: 'fee', docId: 'sale-2026112510001-1', recordNumber: 'FY-20261125-00001', fee: 150 }}
    paid={150} formatMoney={String} canEdit canAddPayment canDelete
    onEdit={() => {}} onAddPayment={() => {}} onDelete={() => {}} onNotify={() => {}}
    onViewSource={() => {}}
  />);
  expect(html).toContain('<strong>sale-2026112510001-1</strong>');
  expect(html).toContain('来源单据');
  expect(html).not.toContain('记录编号');
  expect(html).not.toContain('FY-20261125-00001');
});

it.each(['required', 'notRequired', 'unknown', undefined] as const)('places invoice action after edit and disables only notRequired (%s)', status => {
  const html = renderToStaticMarkup(<FeeRecordRow
    record={{ id: 'fee', fee: 100, invoiceRequirement: status ? { status } : undefined }}
    paid={0} formatMoney={String} canEdit canAddPayment canDelete
    onEdit={() => {}} onAddPayment={() => {}} onDelete={() => {}} onNotify={() => {}}
    onViewInvoices={() => {}}
  />);
  const buttons = html.match(/<button\b[^>]*>/g) || [];
  expect(buttons[0]).toContain('aria-label="编辑费用明细"');
  expect(buttons[1]).toContain('aria-label="查看费用发票"');
  expect(buttons[1].includes('disabled')).toBe(status === 'notRequired');
  expect(buttons[2]).toContain('aria-label="添加回款"');
});

it('hides the invoice action when viewing invoices is not permitted', () => {
  const html = renderToStaticMarkup(<FeeRecordRow record={{ id: 'fee', fee: 100 }}
    paid={0} formatMoney={String} canEdit canAddPayment canDelete
    onEdit={() => {}} onAddPayment={() => {}} onDelete={() => {}} onNotify={() => {}} />);
  expect(html).not.toContain('aria-label="查看费用发票"');
});

it.each([
  ['required', '需要发票'],
  ['notRequired', '不需要发票'],
  ['unknown', '请选择'],
  [undefined, '请选择'],
] as const)('displays invoice requirement %s as %s', (status, label) => {
  const record: FeeRecordRowItem = {
    id: 'fee', fee: 100,
    invoiceRequirement: status ? { status } : undefined,
  };
  const html = renderToStaticMarkup(<FeeRecordRow
    record={record} paid={0} formatMoney={String}
    canEdit canAddPayment canDelete
    onEdit={() => {}} onAddPayment={() => {}} onDelete={() => {}} onNotify={() => {}}
  />);
  expect(html).toContain(`<span class="fee-invoice-requirement">${label}</span>`);
  expect(html).toContain('detail-attachment-icons"><span class="record-empty-value">-</span>');
  expect(html).not.toContain('无附件');
  expect(html).toContain('fee-note-cell record-empty-value">-</span>');
});

it.each(['vat1General', 'vat1Special', 'vat3General', 'vat3Special', 'vat6Special', 'vat9Special', 'vat13Special'])('displays concrete invoice type %s', async invoiceType => {
  const { invoiceTypes } = await import('../../shared/invoice-ledger.mjs');
  const html = renderToStaticMarkup(<FeeRecordRow record={{ id: 'fee', fee: 100, invoiceRequirement: { status: 'required', invoiceType } }} paid={0} formatMoney={String} canEdit canAddPayment canDelete onEdit={() => {}} onAddPayment={() => {}} onDelete={() => {}} onNotify={() => {}} />);
  expect(html).toContain(`<span class="fee-invoice-requirement">${invoiceTypes[invoiceType]}</span>`);
});
