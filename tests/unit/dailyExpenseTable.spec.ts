import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DailyExpenseTable } from '../../src/components/DailyExpenseTable';
import type { DailyExpense } from '../../src/types/domain';

const expense: DailyExpense = { id: 'expense', docId: '2026112600001', recordDate: '2026-11-26', expenseType: 'Office', reimburser: 'Alice', amount: 50, note: '' };
const payment = { id: 'payment', amount: 50, date: '2026-11-26', method: 'cash', note: '', attachments: [] };

function render(record: DailyExpense, allowed = true) {
  return renderToStaticMarkup(createElement(DailyExpenseTable, {
    expenses: [record], permissions: { pay: allowed, edit: allowed, delete: allowed },
    dateDescending: true, onToggleDateSort: () => {}, onPay: () => {}, onEdit: () => {}, onDelete: () => {},
  }));
}

function disabled(html: string, action: string) {
  const button = html.match(new RegExp(`<button[^>]*aria-label="${action}${expense.docId}"[^>]*>`));
  expect(button).not.toBeNull();
  return button![0].includes('disabled');
}

it('keeps unpaid expenses editable and deletable only with permission', () => {
  const allowed = render(expense);
  expect(disabled(allowed, '编辑')).toBe(false);
  expect(disabled(allowed, '删除')).toBe(false);
  const denied = render(expense, false);
  expect(disabled(denied, '编辑')).toBe(true);
  expect(disabled(denied, '删除')).toBe(true);
  expect(denied).not.toContain(`aria-label="登记付款${expense.docId}"`);
});

it('locks submitted payments but permits editing a single rejected payment', () => {
  const submitted = render({ ...expense, paymentRecords: [{ ...payment, status: 'pending' }] });
  expect(disabled(submitted, '编辑')).toBe(true);
  expect(disabled(submitted, '删除')).toBe(true);
  const rejected = render({ ...expense, paymentRecords: [{ ...payment, status: 'rejected' }] });
  expect(rejected).toContain('已驳回');
  expect(disabled(rejected, '编辑')).toBe(false);
  expect(disabled(rejected, '删除')).toBe(true);
  expect(disabled(render({ ...expense, paymentRecords: [{ ...payment, status: 'rejected' }] }, false), '编辑')).toBe(true);
  expect(disabled(render({ ...expense, paymentRecords: [{ ...payment, status: 'rejected' }, { ...payment, id: 'second', status: 'rejected' }] }), '编辑')).toBe(true);
});

it('renders paid, remaining and status columns from the payment records', () => {
  const unpaid = render(expense);
  for (const label of ['已付金额（元）', '待付金额（元）', '付款状态']) expect(unpaid).toContain(label);
  expect(unpaid).toContain('<span>¥0.00</span><span>¥50.00</span><span class="funds-unpaid-status">未付款</span>');
});

it('counts only verified payments as fully paid and keeps pending money unpaid', () => {
  const verified = render({ ...expense, paymentRecords: [{ ...payment, status: 'verified' }] });
  expect(verified).toContain('<span>¥50.00</span><span>¥0.00</span><span class="funds-paid-status">已付款</span>');
  // 金额够了但明细还待核实：钱登记了不等于钱出去了，仍是未付清。
  const pending = render({ ...expense, paymentRecords: [{ ...payment, status: 'pending' }] });
  expect(pending).toContain('<span>¥50.00</span><span>¥0.00</span><span class="funds-unpaid-status">未付清</span>');
});

it('shows a partial payment as unpaid with the remaining amount', () => {
  const partial = render({ ...expense, paymentRecords: [{ ...payment, amount: 20, status: 'verified' }] });
  expect(partial).toContain('<span>¥20.00</span><span>¥30.00</span><span class="funds-unpaid-status">未付清</span>');
});

it('does not count a rejected payment as paid', () => {
  const rejected = render({ ...expense, paymentRecords: [{ ...payment, status: 'rejected' }] });
  expect(rejected).toContain('<span>¥0.00</span><span>¥50.00</span><span class="funds-unpaid-status">未付款</span>');
});

it('offers the payment registration entry only to permitted accounts', () => {
  const allowed = render(expense);
  expect(allowed).toContain(`aria-label="登记付款${expense.docId}"`);
  expect(disabled(allowed, '登记付款')).toBe(false);
  expect(render(expense, false)).not.toContain(`aria-label="登记付款${expense.docId}"`);
});
