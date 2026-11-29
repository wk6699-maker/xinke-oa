import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PaymentRecordRow } from '../../src/components/ModulePages';

const record = { id: 'payment-1', docId: 'DOC-1', paymentDate: '2026-11-21', method: '现金', amount: 100 };
const props = { record, formatMoney: String, canEdit: false, canDelete: false, onEdit: () => {}, onDelete: () => {} };

it('marks the entire rejected receipt row red, including document ID, amount and status', () => {
  const html = renderToStaticMarkup(<PaymentRecordRow {...props} record={{ ...record, receiptReview: {
    status: 'rejected', version: 1, accountId: 'account', rejectionReason: 'private reason',
  } }} />);
  expect(html).toContain('class="record-grid payment-detail-grid payment-rejected-row"');
  expect(html).toContain('<strong class="payment-rejected-value">DOC-1</strong>');
  expect(html).toContain('<strong class="payment-rejected-value">100</strong>');
  expect(html).toContain('class="funds-rejected-status payment-rejected-value">已驳回</small>');
  expect(html).not.toContain('private reason');
});

it('keeps other receipt amounts green', () => {
  const html = renderToStaticMarkup(<PaymentRecordRow {...props} />);
  expect(html).toContain('<strong class="green">100</strong>');
  expect(html).not.toContain('payment-rejected-value');
  expect(html).not.toContain('payment-rejected-row');
});

it('does not expose an invoice entry without an authorized callback', () => {
  expect(renderToStaticMarkup(<PaymentRecordRow {...props} />)).not.toContain('查看回款关联发票');
});

it('allows invoice viewing independently of payment edit and deletion', () => {
  const html = renderToStaticMarkup(<PaymentRecordRow {...props} onViewInvoices={() => {}} />);
  expect(html).toContain('aria-label="查看回款关联发票 payment-1"');
  expect(html).toContain('business-invoice-detail-icon');
  expect(html).toContain('title="发票明细"');
  expect(html).not.toContain('发票明细</button>');
  expect((html.match(/disabled=""/g) || [])).toHaveLength(2);
});

it('hides the invoice button for documents not requiring invoices', () => {
  const html = renderToStaticMarkup(<PaymentRecordRow {...props} invoiceDetailsDisabled onViewInvoices={() => {}} />);
  expect(html).not.toContain('查看回款关联发票');
  expect(html).not.toContain('lucide-file-text');
  expect((html.match(/disabled=""/g) || [])).toHaveLength(2);
});
