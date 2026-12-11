/**
 * 总览页「经营收支统计」的口径计算。
 *
 * 从 DashboardOperatingSummary 里抽出来，是因为权限与口径的组合在组件里
 * 无法单独验证：工资数据要等 useEffect 拉取，静态渲染时永远不可用，
 * 于是「无权限的数会不会漏进合计」这类问题在组件测试里测不到。
 *
 * 核心约束：没有权限的数字既不能显示，也不能以任何形式混进合计与利润——
 * 只要有一项看不到，公司费用与利润就返回 null（界面显示「统计不完整」），
 * 而不是拿其余项凑一个看起来完整的数。
 */

export type OperatingSummaryInputs = {
  revenue: number;
  received: number;
  /** 区间内日常费用合计，调用方已汇总 */
  dailyExpenses: number;
  /** 区间内客户成本合计，调用方已汇总 */
  costs: number;
  /** 区间内工资费用合计，调用方已汇总 */
  salary: number;
  canViewDailyExpenses: boolean;
  canViewCosts: boolean;
  canViewPayroll: boolean;
  /** 工资数据是否已加载完成；未完成时不得把它当成 0 计入合计 */
  payrollReady: boolean;
};

export type OperatingSummary = {
  revenue: number;
  received: number;
  /** null 表示无权限，界面显示说明文案而非金额 */
  dailyExpenses: number | null;
  salary: number | null;
  costs: number | null;
  /** 任一分项不可见时为 null */
  companyExpenses: number | null;
  /** 公司费用或客户成本不可见时为 null */
  profit: number | null;
  /** 应收减已收，两项都是总览既有数据，不受这三项权限影响 */
  outstanding: number;
};

const round2 = (value: number) => Math.round(value * 100) / 100;

export function operatingSummary({
  revenue,
  received,
  dailyExpenses,
  costs,
  salary,
  canViewDailyExpenses,
  canViewCosts,
  canViewPayroll,
  payrollReady,
}: OperatingSummaryInputs): OperatingSummary {
  const visibleDailyExpenses = canViewDailyExpenses ? dailyExpenses : null;
  const visibleSalary = canViewPayroll && payrollReady ? salary : null;
  const visibleCosts = canViewCosts ? costs : null;
  const companyExpenses =
    visibleDailyExpenses === null || visibleSalary === null
      ? null
      : round2(visibleDailyExpenses + visibleSalary);
  const profit =
    companyExpenses === null || visibleCosts === null
      ? null
      : round2(revenue - companyExpenses - visibleCosts);
  return {
    revenue,
    received,
    dailyExpenses: visibleDailyExpenses,
    salary: visibleSalary,
    costs: visibleCosts,
    companyExpenses,
    profit,
    outstanding: round2(revenue - received),
  };
}
