import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DailyExpensePaymentRecordsDialog } from '../../src/components/DailyExpensePaymentRecordsDialog';
import type { DailyExpense } from '../../src/types/domain';

const proof = { id: 'upload-a', name: 'proof.png', url: '/uploads/upload-a', mime: 'image/png', size: 128 };
const base: DailyExpense = {
  id: 'expense', docId: '2026121400001', recordDate: '2026-12-14', expenseType: '办公用品', reimburser: '刘洋', amount: 500, note: '备注',
  paymentRecords: [
    { id: 'p1', amount: 200, date: '2026-12-14', method: '现金', accountId: 'acct-cash', accountName: '现金备用金', note: '第一次', attachments: [proof], status: 'verified' as never, operatorName: '王科' },
    { id: 'p2', amount: 300, date: '2026-12-20', method: '银行转账', accountId: 'acct-bank', accountName: '工商银行基本户', note: '', attachments: [], status: 'verified' as never, operatorName: '王科' },
  ],
};

type Actions = {
  canEditPayment?: boolean;
  canDeletePayment?: boolean;
  onEditPayment?: (payment: NonNullable<DailyExpense['paymentRecords']>[number]) => void;
  onDeletePayment?: (payment: NonNullable<DailyExpense['paymentRecords']>[number]) => Promise<void>;
};

function render(expense: DailyExpense = base, actions: Actions = {}) {
  return renderToStaticMarkup(createElement(DailyExpensePaymentRecordsDialog, { expense, onClose: () => {}, ...actions }));
}

it('shows the read-only payment records and totals of this expense without any action column', () => {
  const html = render();
  expect(html).toContain('付款记录 · 2026121400001');
  expect(html).toContain('2026121400001 · 办公用品 · 刘洋');
  expect(html).toContain('费用金额');
  expect(html).toContain('¥500.00');
  expect(html).toContain('已付金额');
  expect(html).toContain('¥500.00');
  expect(html).toContain('待付金额');
  expect(html).toContain('¥0.00');
  expect(html).toContain('已付款');
  expect(html).toContain('合计已付 ¥500.00');
  for (const label of ['付款日期', '金额', '方式', '备注', '附件', '经办人', '状态']) expect(html).toContain(`>${label}</th>`);
  expect(html).not.toContain('>操作</th>');
  expect(html).not.toContain('修改日常费用付款');
  expect(html).not.toContain('删除日常费用付款');
  expect(html).not.toContain('登记付款');
  expect(html).not.toContain('daily-expense-payment-form');
  expect(html).toContain('关闭付款记录');
  expect(html).toContain('2026-12-14');
  expect(html).toContain('200.00');
  expect(html).toContain('300.00');
  expect(html).toContain('href="/uploads/upload-a"');
});

it('keeps the empty state when a paid expense has no payment records at all', () => {
  const html = render({ ...base, paymentRecords: [] });
  expect(html).toContain('暂无付款记录');
  expect(html).not.toContain('>操作</th>');
  expect(html).not.toContain('修改日常费用付款');
  expect(html).not.toContain('删除日常费用付款');
});

it('adds edit and delete buttons after the status column when the caller passes permissions and handlers', () => {
  const html = render(base, { canEditPayment: true, canDeletePayment: true, onEditPayment: () => {}, onDeletePayment: async () => {} });
  expect(html).toContain('>操作</th>');
  expect(html.indexOf('>状态</th>')).toBeLessThan(html.indexOf('>操作</th>'));
  expect(html).toContain('aria-label="修改日常费用付款 2026-12-14"');
  expect(html).toContain('aria-label="删除日常费用付款 2026-12-14"');
  expect(html).toContain('aria-label="修改日常费用付款 2026-12-20"');
  expect(html).toContain('aria-label="删除日常费用付款 2026-12-20"');
  expect(html).not.toContain('daily-expense-payment-form');
});

it('keeps the action column read-only when the caller has no permission flags', () => {
  const html = render(base, { onEditPayment: () => {}, onDeletePayment: async () => {} });
  expect(html).not.toContain('>操作</th>');
  expect(html).not.toContain('修改日常费用付款');
  expect(html).not.toContain('删除日常费用付款');
});

it('only offers the edit action when the caller can edit but cannot delete', () => {
  const html = render(base, { canEditPayment: true, onEditPayment: () => {} });
  expect(html).toContain('>操作</th>');
  expect(html).toContain('aria-label="修改日常费用付款 2026-12-14"');
  expect(html).not.toContain('删除日常费用付款');
});

it('shows the real funds account name in the 方式 column, falling back to the method only for legacy rows', () => {
  const html = render();
  // 票 36：有 accountName 的行显示账户名，不再显示「现金」「银行转账」这类方式文字。
  expect(html).toContain('<td>现金备用金</td>');
  expect(html).toContain('<td>工商银行基本户</td>');
  expect(html).not.toContain('<td>现金</td>');
  expect(html).not.toContain('<td>银行转账</td>');
  const legacy = render({ ...base, paymentRecords: [{ id: 'old', amount: 50, date: '2026-12-01', method: '现金', note: '', attachments: [] }] });
  expect(legacy).toContain('<td>现金</td>');
  const nameless = render({ ...base, paymentRecords: [{ id: 'none', amount: 50, date: '2026-12-01', method: '', note: '', attachments: [] }] });
  expect(nameless).toContain('<td>—</td>');
});
