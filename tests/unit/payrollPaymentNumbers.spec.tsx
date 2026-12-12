import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PayrollPanel } from '../../src/components/PayrollPanel';
import { PayrollPaymentList } from '../../src/components/PayrollPaymentList';
import type { PermissionKey } from '../../src/types/domain';
import type { PayrollPayment, PayrollRecord } from '../../src/types/payroll';

type ApiFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const apiFetch = (async () => new Response('{}')) as unknown as ApiFetch;

const payment = (overrides: Partial<PayrollPayment> = {}): PayrollPayment => ({
  id: 'p1', version: 1, amount: 3000, date: '2026-11-20', method: '银行转账', accountId: 'account-bank', note: '',
  attachments: [], operatorId: 'u1', operatorName: '王科', createdAt: '2026-11-20T02:00:00.000Z',
  status: 'verified', recordNumber: 'FK-20261120-00001', ...overrides,
});

const currentMonth = new Date().toLocaleDateString('sv-SE').slice(0, 7);

const record = (overrides: Partial<PayrollRecord> = {}): PayrollRecord => ({
  id: 'record-1', version: 3, employeeId: 'u1', employeeName: '王科', month: currentMonth,
  base: 8000, performance: 0, allowance: 0, bonus: 0, other: 0, absence: 0, insurance: 0, housingFund: 0, tax: 0,
  gross: 8000, deduction: 0, net: 8000, status: 'draft', operatorName: '王科', recordNumber: 'GZ-202611-00001',
  paymentRecords: [], note: '', ...overrides,
});

const permissions: PermissionKey[] = ['payroll', 'payrollEdit', 'payrollPay', 'payrollExport', 'payrollDelete'];

function render(records: PayrollRecord[]) {
  return renderToStaticMarkup(<PayrollPanel apiFetch={apiFetch} userId="u1"
    canAccess={(key: PermissionKey) => permissions.includes(key)} initialData={{ records, employees: [] }} />);
}

it('lists the payment number under the paid-date column', () => {
  const html = render([record({ paymentRecords: [payment()] })]);
  expect(html).toContain('2026-11-20 · 共 1 笔');
  expect(html).toContain('FK-20261120-00001');
});

it('lists every payment number when a record has several batches', () => {
  const html = render([record({
    paymentRecords: [
      payment({ id: 'p1', recordNumber: 'FK-20261120-00001', date: '2026-11-20' }),
      payment({ id: 'p2', recordNumber: 'FK-20261125-00002', date: '2026-11-25', amount: 2000 }),
    ],
  })]);
  expect(html).toContain('FK-20261120-00001');
  expect(html).toContain('FK-20261125-00002');
});

it('keeps the placeholder when there is no payment detail', () => {
  const html = render([record()]);
  expect(html).toContain('payroll-paid-date">—');
  expect(html).not.toContain('FK-');
});

it('renders each batch with its number, amount and status', () => {
  const html = renderToStaticMarkup(<PayrollPaymentList payments={[
    payment({ id: 'p1', recordNumber: 'FK-20261120-00001', amount: 3000, status: 'verified' }),
    payment({ id: 'p2', recordNumber: 'FK-20261125-00002', amount: 1000, date: '2026-11-25', status: 'pending' }),
  ]} />);
  expect(html).toContain('FK-20261120-00001');
  expect(html).toContain('FK-20261125-00002');
  expect(html).toContain('3,000.00');
  expect(html).toContain('已核实');
  expect(html).toContain('待核实');
});
