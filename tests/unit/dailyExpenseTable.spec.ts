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
  expect(denied).not.toContain(`aria-label="付款${expense.docId}"`);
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
