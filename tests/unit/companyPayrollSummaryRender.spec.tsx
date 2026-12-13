import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { CompanyPayrollSummary } from '../../src/components/CompanyPayrollSummary';
import { DashboardOperatingSummary } from '../../src/components/DashboardOperatingSummary';
import { money } from '../../src/services/formatters';

type ApiFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const apiFetch = (async () => new Response('{"records":[]}')) as unknown as ApiFetch;

it('explains both payroll totals: accrued expense counts every non-draft record, paid total counts verified entries', () => {
  const html = renderToStaticMarkup(
    <CompanyPayrollSummary apiFetch={apiFetch} formatMoney={money} />,
  );
  expect(html).toContain('工资费用');
  expect(html).toContain('已发放工资');
  // 口径说明：工资费用是应计口径（草稿以外全计），已发放是已核实明细之和。
  expect(html).toContain('草稿以外的工资都计入');
  expect(html).toContain('已核实明细之和');
  // 口径里不能再出现改造前那套只认「已审批 / 已发放」的说法。
  expect(html).not.toContain('已审批');
  expect(html).not.toContain('已审核');
});

it('labels the record-level three states and never the retired payment wording', () => {
  const html = renderToStaticMarkup(
    <CompanyPayrollSummary apiFetch={apiFetch} formatMoney={money} />,
  );
  expect(html).toContain('>草稿<');
  expect(html).toContain('>未付清<');
  expect(html).toContain('>已发放<');
  expect(html).not.toContain('待核实');
  expect(html).not.toContain('待登记付款');
  expect(html).not.toContain('已驳回');
});

it('shows the payment entry only when the account may register payroll payments', () => {
  // 票 04 第 5 条：工资记录页签自己就能登记付款，入口挂在这张表的操作列上。
  const withoutPay = renderToStaticMarkup(
    <CompanyPayrollSummary apiFetch={apiFetch} formatMoney={money} />,
  );
  expect(withoutPay).toContain('<span>状态</span></div>');
  expect(withoutPay).not.toContain('>操作<');
  expect(withoutPay).not.toContain('payroll-record-pay');
  const withPay = renderToStaticMarkup(
    <CompanyPayrollSummary apiFetch={apiFetch} formatMoney={money} canPay onPay={() => {}} />,
  );
  // 静态渲染时还没有记录，能看到的是表头在「状态」之后多出一列「操作」；行内入口由 e2e 覆盖。
  expect(withPay).toContain('<span>状态</span><span>操作</span></div>');
});

it('keeps the overview payroll KPI on the accrued basis without the retired approval wording', () => {
  const html = renderToStaticMarkup(
    <DashboardOperatingSummary
      revenue={10000}
      received={6000}
      dailyExpenses={500}
      costs={1200}
      canViewCosts
      canViewPayroll={false}
      userId="u1"
      start=""
      end=""
      formatMoney={money}
    />,
  );
  expect(html).toContain('工资费用');
  expect(html).toContain('草稿以外的工资都计入');
  expect(html).not.toContain('已审核');
  expect(html).not.toContain('已审批');
});
