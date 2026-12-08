/**
 * 仪表盘经营汇总：按筛选期间汇总应收、公司费用、客户成本与利润，供总览页展示经营收支。
 */
import { useEffect, useState } from 'react';
import { Banknote, CircleDollarSign, TrendingUp } from 'lucide-react';
import type { PayrollRecord } from '../types/payroll';
import { payrollExpenseSummary } from '../services/payrollExpenseSummary';

export function DashboardOperatingSummary({ revenue, received, dailyExpenses, costs, canViewCosts, canViewPayroll, userId, start, end, formatMoney }: {
  revenue: number; received: number; dailyExpenses: number; costs: number;
  canViewCosts: boolean; canViewPayroll: boolean; userId: string;
  start: string; end: string; formatMoney: (value: number) => string;
}) {
  const [payroll, setPayroll] = useState<{ userId: string; records: PayrollRecord[] } | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    setPayroll(null); setError(false);
    if (!canViewPayroll) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch('/api/payroll', { credentials: 'include', signal: controller.signal });
        if (!response.ok) throw new Error('工资统计加载失败');
        const data: { records: PayrollRecord[] } = await response.json();
        if (!controller.signal.aborted) { setPayroll({ userId, records: data.records }); setError(false); }
      } catch {
        if (!controller.signal.aborted) { setPayroll(null); setError(true); }
      }
    }
    void load();
    const refresh = () => { if (document.visibilityState === 'visible') void load(); };
    window.addEventListener('focus', refresh);
    return () => { controller.abort(); window.removeEventListener('focus', refresh); };
  }, [canViewPayroll, userId]);
  const available = canViewPayroll && payroll?.userId === userId;
  const salary = payrollExpenseSummary(available ? payroll.records : [], start, end);
  const companyExpenses = (Math.round(dailyExpenses * 100) + Math.round(salary * 100)) / 100;
  const unavailable = !canViewPayroll ? '无工资查看权限' : error ? '工资统计加载失败' : '工资统计加载中';
  return <section className="kpi-grid" aria-label="经营收支统计">
    <div className="kpi"><span>应收总额</span><strong>{formatMoney(revenue)}</strong><small>所有维护服务周期</small><CircleDollarSign size={20} /></div>
    <div className="kpi"><span>公司费用统计</span><strong className="red">{available ? formatMoney(companyExpenses) : '统计不完整'}</strong><small>日常费用：{formatMoney(dailyExpenses)}</small><small title="草稿以外的工资都计入，按工资所属月份统计；应发工资减考勤扣款，代扣项已在实发里扣过、不重复扣">工资费用：{available ? formatMoney(salary) : unavailable}</small><Banknote size={20} /></div>
    <div className="kpi"><span>客户成本统计</span><strong className="red">{canViewCosts ? formatMoney(costs) : '无查看权限'}</strong><small>客户成本支出合计</small><CircleDollarSign size={20} /></div>
    <div className="kpi"><span>利润统计</span><strong className="green">{!canViewCosts ? '无查看权限' : available ? formatMoney(revenue - companyExpenses - costs) : '统计不完整'}</strong><small>应收总额减去公司费用及客户成本</small><TrendingUp size={20} /></div>
    <div className="kpi"><span>待收款</span><strong className="red">{formatMoney(revenue - received)}</strong><small>需要跟进的余额</small><Banknote size={20} /></div>
  </section>;
}
