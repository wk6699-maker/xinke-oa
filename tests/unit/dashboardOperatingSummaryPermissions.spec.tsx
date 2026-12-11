import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DashboardOperatingSummary } from '../../src/components/DashboardOperatingSummary';
import { money } from '../../src/services/formatters';

// 现场缺陷（2026-12-10）：销售与技术组没有「日常费用」查看权限，
// 总览页「公司费用统计」卡片却直接显示了「日常费用：¥12,600.00」。
// 组件层只验证渲染：权限口径由 dashboardOperating 的纯函数测试覆盖。
const render = (patch: { canViewDailyExpenses: boolean }) => renderToStaticMarkup(
  <DashboardOperatingSummary
    revenue={10000}
    received={6000}
    dailyExpenses={12600}
    costs={1200}
    canViewCosts
    canViewPayroll={false}
    userId="u1"
    start=""
    end=""
    formatMoney={money}
    {...patch}
  />,
);

it('hides the daily-expense figure from users without the daily-expense permission', () => {
  const html = render({ canViewDailyExpenses: false });
  // 金额本身不得出现：这是用户投诉的那一串数字
  expect(html).not.toContain('12,600');
  // 但卡片还在，且说明为什么看不到，而不是留一片空白让人以为是 0
  expect(html).toContain('日常费用');
  expect(html).toContain('无日常费用查看权限');
});

it('shows the daily-expense figure to users who hold the permission', () => {
  const html = render({ canViewDailyExpenses: true });
  expect(html).toContain('日常费用：¥12,600.00');
  expect(html).not.toContain('无日常费用查看权限');
});
