import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import CostPaymentRecordsDialog from '../../src/components/CostPaymentRecordsDialog';
import type { SupplierExpense } from '../../src/types/inventory';

const record = (overrides: Record<string, unknown> = {}) => ({
  id: 'p1', costIds: ['cost'], supplier: '上下游', amount: 50, totalAmount: 50, paymentDate: '2026-12-02', createdAt: '2026-12-02',
  operatorId: 'admin', operatorName: '王科', attachments: [], ...overrides,
});

const expense = (records: ReturnType<typeof record>[]): SupplierExpense => ({
  kind: 'supplierExpense', id: 'cost', docId: 'cost-1', clientId: 'client', supplier: '上下游', costType: '硬件成本', amount: 50,
  paymentStatus: 'paid', note: '', createdAt: '2026-12-01', attachments: [], recordNumber: 'SF-20261201-00001', paymentRecords: records,
}) as SupplierExpense;

function render(value: SupplierExpense) {
  return renderToStaticMarkup(createElement(CostPaymentRecordsDialog, { expense: value, onClose: () => {} }));
}

it('shows the funds account name delivered with the payment record in the 付款方式 column', () => {
  const html = render(expense([
    record({ id: 'p1', accountName: '现金备用金', fundsAccountId: 'acct-cash' }),
    record({ id: 'p2', accountName: '现金备用金；工商银行基本户', fundsAccountId: 'acct-cash' }),
  ]));
  expect(html).toContain('<th scope="col">付款方式</th>');
  expect(html).toContain('<td>现金备用金</td>');
  expect(html).toContain('<td>现金备用金；工商银行基本户</td>');
  expect(html).not.toContain('正在加载账户');
});

it('keeps the old account-id lookup fallback for records without an accountName', () => {
  const html = render(expense([record({ id: 'old', fundsAccountId: 'acct-cash' })]));
  // 静态渲染不发请求：没有 accountName 时按账户 id 查账户列表，加载前显示占位。
  expect(html).toContain('正在加载账户');
  const noAccount = render(expense([record({ id: 'none' })]));
  expect(noAccount).toContain('<td>—</td>');
});

it('renders the action column only when the caller passes permissions', () => {
  const readOnly = render(expense([record({ accountName: '现金备用金' })]));
  expect(readOnly).not.toContain('>操作</th>');
  expect(readOnly).not.toContain('修改付款记录');
  const withActions = renderToStaticMarkup(createElement(CostPaymentRecordsDialog, {
    expense: expense([record({ accountName: '现金备用金' })]), onClose: () => {}, canEditPayment: true, canDeletePayment: true, onEditPayment: () => {}, onDeletePayment: async () => {},
  }));
  expect(withActions).toContain('>操作</th>');
  expect(withActions).toContain('修改付款记录');
  expect(withActions).toContain('删除付款记录');
});
