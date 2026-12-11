import { expect, it } from 'vitest';
import { operatingSummary, type OperatingSummaryInputs } from '../../src/services/dashboardOperating';

// 现场缺陷（2026-12-10）：销售与技术组没有「日常费用」查看权限，
// 总览页「公司费用统计」卡片却直接显示了「日常费用：¥12,600.00」。
// 工资那一行有 canViewPayroll 门、客户成本有 canViewCosts 门，唯独日常费用裸奔。
const base: OperatingSummaryInputs = {
  revenue: 10000,
  received: 6000,
  dailyExpenses: 12600,
  costs: 1200,
  salary: 800,
  canViewDailyExpenses: true,
  canViewCosts: true,
  canViewPayroll: true,
  payrollReady: true,
};

it('hides the daily-expense figure from users without that permission', () => {
  const summary = operatingSummary({ ...base, canViewDailyExpenses: false });
  expect(summary.dailyExpenses).toBeNull();
});

it('shows the daily-expense figure to users who hold the permission', () => {
  expect(operatingSummary(base).dailyExpenses).toBe(12600);
});

it('never folds an unauthorized daily-expense figure into company expenses or profit', () => {
  const summary = operatingSummary({ ...base, canViewDailyExpenses: false });
  // 权限门只遮明细、总数仍然含它，等于泄露同一个数；两项都必须整体失效。
  expect(summary.companyExpenses).toBeNull();
  expect(summary.profit).toBeNull();
  // 未经授权的金额一个都不能出现在返回结构里
  expect(JSON.stringify(summary)).not.toContain('12600');
});

it('keeps company expenses unavailable while payroll is still loading', () => {
  // 工资未加载完不能当成 0：那会把公司费用显示成只含日常费用的偏小数。
  const summary = operatingSummary({ ...base, payrollReady: false });
  expect(summary.salary).toBeNull();
  expect(summary.companyExpenses).toBeNull();
  expect(summary.profit).toBeNull();
});

it('computes expenses and profit when every part is visible', () => {
  const summary = operatingSummary(base);
  expect(summary.companyExpenses).toBe(13400);
  expect(summary.profit).toBe(-4600);
  expect(summary.outstanding).toBe(4000);
});
