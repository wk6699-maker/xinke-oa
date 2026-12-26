import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DailyExpenseTable } from '../../src/components/DailyExpenseTable';
import type { DailyExpense } from '../../src/types/domain';

const expense: DailyExpense = { id: 'expense', docId: '2026112600001', recordDate: '2026-11-26', expenseType: 'Office', reimburser: 'Alice', amount: 50, note: '' };
const payment = { id: 'payment', amount: 50, date: '2026-11-26', method: 'cash', note: '', attachments: [] };

function render(record: DailyExpense, allowed = true, onView?: (expense: DailyExpense) => void) {
  return renderToStaticMarkup(createElement(DailyExpenseTable, {
    expenses: [record], permissions: { pay: allowed, edit: allowed, delete: allowed },
    dateDescending: true, onToggleDateSort: () => {}, onPay: () => {}, onEdit: () => {}, onDelete: () => {}, onView,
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
  // 票 03：没有录入权限（付款页签）时编辑/删除按钮根本不渲染，不是置灰。
  const denied = render(expense, false);
  expect(denied).not.toContain(`aria-label="编辑${expense.docId}"`);
  expect(denied).not.toContain(`aria-label="删除${expense.docId}"`);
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
  expect(render({ ...expense, paymentRecords: [{ ...payment, status: 'rejected' }] }, false)).not.toContain(`aria-label="编辑${expense.docId}"`);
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

it('has no attachment column at all, even for records carrying historical attachments', () => {
  const withProof = render({ ...expense, attachments: [{ id: 'upload-a', name: 'proof.png', url: '/uploads/upload-a' }] } as DailyExpense);
  for (const html of [render(expense), withProof]) {
    expect(html).not.toContain('<span>附件</span>');
    expect(html).not.toContain('daily-expense-attachments');
    expect(html).not.toContain('proof.png');
    expect(html).not.toContain('无附件');
  }
  // 其余列不受影响：付款三列、备注、操作员、操作都在。
  for (const label of ['已付金额（元）', '待付金额（元）', '付款状态', '备注', '操作员', '操作']) expect(withProof).toContain(label);
});

it('hides the payment registration entry once the expense is fully paid', () => {
  const verified = render({ ...expense, paymentRecords: [{ ...payment, status: 'verified' }] });
  expect(verified).toContain('<span class="funds-paid-status">已付款</span>');
  expect(verified).not.toContain(`aria-label="登记付款${expense.docId}"`);
  expect(verified).not.toContain('title="登记付款"');
  // 未付清（含已登记但待核实、部分已核实、被驳回）仍可继续登记付款。
  for (const records of [
    undefined,
    [{ ...payment, status: 'pending' }],
    [{ ...payment, amount: 20, status: 'verified' }],
    [{ ...payment, status: 'rejected' }],
  ]) {
    const html = render(records ? { ...expense, paymentRecords: records } as DailyExpense : expense);
    expect(html).toContain(`aria-label="登记付款${expense.docId}"`);
    expect(disabled(html, '登记付款')).toBe(false);
  }
});

it('keeps the management toolbar out of the payment-only daily expense page', async () => {
  const { default: DailyExpensesPage } = await import('../../src/components/DailyExpensesPage');
  const base = {
    filterOpen: false, onFilterOpenChange: () => {}, filters: { startDate: '', endDate: '', expenseType: '', reimburser: '' }, onFiltersChange: () => {},
    search: '', onSearchChange: () => {}, expenseTypes: ['Office'], allExpenses: [expense], reimbursers: ['Alice'],
    exportEnabled: true, onExport: () => {}, fundsSourceFiltered: false, onClearFundsSource: () => {},
    canManageExpenseTypes: true, onOpenExpenseTypeManager: () => {}, canManageReimbursers: true, onOpenReimburserManager: () => {},
    canCreate: true, onCreate: () => {}, pageEntries: [expense], canPay: true, canEdit: true, canDelete: true,
    dateDescending: true, onToggleDateSort: () => {}, onPay: () => {}, onEdit: () => {}, onDelete: () => {},
    totalRows: 1, page: 1, pageSize: 10, pageCount: 1, onPageChange: () => {}, onPageSizeChange: () => {},
  };
  // 真实装配里 DailyExpensesPanel 在 paymentOnly 下把 canEdit/canDelete 都传 false。
  const paymentOnly = renderToStaticMarkup(createElement(DailyExpensesPage, { ...base, paymentOnly: true, canEdit: false, canDelete: false }));
  expect(paymentOnly).toContain('搜索日常费用');
  expect(paymentOnly).toContain('aria-expanded="false"><svg');
  expect(paymentOnly).toContain('筛选</button>');
  expect(paymentOnly).toContain('全部费用类型');
  expect(paymentOnly).toContain('全部报销人');
  expect(paymentOnly).toContain('aria-label="筛选费用类型"');
  expect(paymentOnly).toContain('aria-label="筛选报销人"');
  expect(paymentOnly).toContain('导出');
  expect(paymentOnly).toContain(`aria-label="登记付款${expense.docId}"`);
  expect(paymentOnly).not.toContain(`aria-label="编辑${expense.docId}"`);
  expect(paymentOnly).not.toContain(`aria-label="删除${expense.docId}"`);
  expect(paymentOnly).not.toContain('添加日常费用');
  expect(paymentOnly).not.toContain('费用类型</button>');
  expect(paymentOnly).not.toContain('报销人</button>');
  const ledger = renderToStaticMarkup(createElement(DailyExpensesPage, { ...base, paymentOnly: false, canPay: false }));
  expect(ledger).toContain('费用类型</button>');
  expect(ledger).toContain('报销人</button>');
  expect(ledger).toContain('添加日常费用');
  expect(ledger).toContain(`aria-label="编辑${expense.docId}"`);
  expect(ledger).toContain(`aria-label="删除${expense.docId}"`);
  expect(ledger).not.toContain(`aria-label="登记付款${expense.docId}"`);
});

it('offers a view icon for a fully paid expense when a view handler is given', () => {
  const paid = { ...expense, paymentRecords: [{ ...payment, status: 'verified' }] } as DailyExpense;
  const html = render(paid, true, () => {});
  // 票 35：已付清行的「查看」文字入口改成眼睛图标按钮（与未付清行的登记付款图标同形）。
  expect(html).toContain(`aria-label="查看付款记录${expense.docId}"`);
  expect(html).toContain('title="查看付款记录"');
  expect(html).toContain('class="icon-btn"');
  expect(html).toContain('lucide-eye');
  expect(html).not.toContain('>查看</button>');
  expect(html).not.toContain(`aria-label="登记付款${expense.docId}"`);
  // 未付清、部分付款、待补录、被驳回、无明细都不给查看图标，仍给「登记付款」。
  for (const record of [
    expense,
    { ...expense, paymentRecords: [{ ...payment, amount: 20, status: 'verified' }] },
    { ...expense, paymentRecords: [{ ...payment, status: 'pending' }] },
    { ...expense, paymentRecords: [{ ...payment, status: 'rejected' }] },
  ] as DailyExpense[]) {
    const row = render(record, true, () => {});
    expect(row).not.toContain(`aria-label="查看付款记录${expense.docId}"`);
    expect(row).not.toContain('lucide-eye');
    expect(row).toContain(`aria-label="登记付款${expense.docId}"`);
  }
  // 没给查看回调（台账组日常费用列表）时，已付清行也不出现查看图标。
  expect(render(paid)).not.toContain(`aria-label="查看付款记录${expense.docId}"`);
  // 没有付款权限（查看者）时也不渲染查看图标。
  expect(render(paid, false, () => {})).not.toContain(`aria-label="查看付款记录${expense.docId}"`);
});
