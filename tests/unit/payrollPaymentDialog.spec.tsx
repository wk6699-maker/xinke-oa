import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PayrollPaymentForm, type PayrollPaymentDraft } from '../../src/components/PayrollPaymentDialog';

const record = { id: 'record-1', employeeName: '王科', month: '2026-11', recordNumber: 'GZ-202611-00001' };
const context = { id: 'record-1', docId: 'GZ-202611-00001', amountMinor: 800000, paidMinor: 300000, remainingMinor: 500000 };

const draft = (extra: Partial<PayrollPaymentDraft> = {}): PayrollPaymentDraft => ({
  amount: '5000.00', date: '2026-11-20', method: '银行转账', accountId: 'account-bank', note: '', attachments: [], ...extra,
});

function render(extra: Partial<Parameters<typeof PayrollPaymentForm>[0]> = {}) {
  return renderToStaticMarkup(<PayrollPaymentForm
    record={record} context={context} draft={draft()} busy={false} error="" canSubmit
    onChange={() => {}} onUpload={() => {}} onRemoveAttachment={() => {}} onClose={() => {}} onSubmit={() => {}}
    {...extra}
  />);
}

it('shows the salary total, what is already registered and what is left', () => {
  const html = render();
  expect(html).toContain('应发');
  expect(html).toContain('8,000.00');
  expect(html).toContain('已登记');
  expect(html).toContain('3,000.00');
  expect(html).toContain('未登记');
  expect(html).toContain('5,000.00');
  expect(html).toContain('王科');
  expect(html).toContain('2026-11');
});

it('offers the six registration fields and nothing about editing salary amounts', () => {
  const html = render();
  expect(html).toContain('付款金额');
  expect(html).toContain('付款日期');
  expect(html).toContain('付款方式');
  expect(html).toContain('付款凭证');
  expect(html).toContain('付款备注');
  expect(html).toContain('aria-label="工资付款方式"');
  // 工资九项属于编辑弹窗，登记付款弹窗里不该出现。
  expect(html).not.toContain('基本工资');
  expect(html).not.toContain('个人所得税');
});
