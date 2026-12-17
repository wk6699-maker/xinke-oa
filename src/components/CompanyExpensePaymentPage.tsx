/**
 * 公司费用付款管理板块（financial + expensePayments）：
 * 财务组新增的二级板块，两个页签「日常费用登记付款」「工资登记付款」。
 * 外壳照退款管理 / 资金账户管理那套（`.inventory-page` → `.financial-record-panel` →
 * `.supplier-accounting-header` → `.funds-tabs-row`），页签按付款权限过滤，默认停在有权限的第一个。
 * 标题行右侧留一个工具条槽位（照资金账户管理的样子）：当前页签把自己的
 * 「筛选 / 搜索 / 全部类型 / 导出」行用 createPortal 塞进来，板块里不再重复一行小标题。
 */
import { useMemo, useState, type ReactNode } from 'react';
import { useNavigationSnapshot } from '../hooks/useNavigationHistory';
import type { ExpensePaymentTab } from '../services/pageAccess';
import { expensePaymentToolbarContext } from './expensePaymentToolbar';
import './FundsAccounts.css';

export interface CompanyExpensePaymentPageProps {
  tab: ExpensePaymentTab;
  onTabChange: (tab: ExpensePaymentTab) => void;
  canViewDailyExpensePay: boolean;
  canViewPayrollPay: boolean;
  /** 日常费用登记付款页签内容（票 02 填入）。 */
  dailyContent?: ReactNode;
  /** 工资登记付款页签内容（票 03 填入）。 */
  payrollContent?: ReactNode;
}

interface ExpensePaymentTabDefinition {
  key: ExpensePaymentTab;
  label: string;
  visible: boolean;
}

export function CompanyExpensePaymentPage({
  tab,
  onTabChange,
  canViewDailyExpensePay,
  canViewPayrollPay,
  dailyContent,
  payrollContent,
}: CompanyExpensePaymentPageProps) {
  // 页签状态走页面快照：刷新或前进后退回到同一页签；快照恢复只切页签，不重置主体数据。
  useNavigationSnapshot('expense-payment-management', { tab: [tab, onTabChange] });
  const [toolbarSlot, setToolbarSlot] = useState<HTMLDivElement | null>(null);
  const tabs: ExpensePaymentTabDefinition[] = [
    { key: 'daily', label: '日常费用登记付款', visible: canViewDailyExpensePay },
    { key: 'payroll', label: '工资登记付款', visible: canViewPayrollPay },
  ];
  const visibleTabs = tabs.filter((entry) => entry.visible);
  // 当前页签没有权限时收敛到第一个可见页签，不把页面留在空白面板上。
  const activeTab = visibleTabs.some((entry) => entry.key === tab) ? tab : visibleTabs[0]?.key;
  // 只有活跃页签拿得到槽位；隐藏的页签维持内联（工具条不渲染在板块外）。
  const dailyToolbar = useMemo(
    () => ({ slot: activeTab === 'daily' ? toolbarSlot : null, embedded: true }),
    [activeTab, toolbarSlot],
  );
  const payrollToolbar = useMemo(
    () => ({ slot: activeTab === 'payroll' ? toolbarSlot : null, embedded: true }),
    [activeTab, toolbarSlot],
  );
  if (!activeTab) return null;
  return (
    <section className="inventory-page" aria-label="公司费用付款管理">
      <section className="financial-record-panel">
        <div className="supplier-accounting-header">
          <h3>公司费用付款管理</h3>
          <div
            className="inventory-toolbar funds-page-toolbar daily-expenses-toolbar"
            ref={setToolbarSlot}
            aria-label="公司费用付款管理工具栏"
          />
        </div>
        <div className="funds-tabs-row">
          <div role="tablist" aria-label="公司费用付款管理页面" className="funds-page-tabs">
            {visibleTabs.map((entry) => (
              <button
                key={entry.key}
                type="button"
                id={`expense-payment-tab-${entry.key}`}
                role="tab"
                aria-selected={activeTab === entry.key}
                aria-controls={`expense-payment-panel-${entry.key}`}
                onClick={() => onTabChange(entry.key)}
              >
                {entry.label}
              </button>
            ))}
          </div>
        </div>
        {canViewDailyExpensePay && (
          <expensePaymentToolbarContext.Provider value={dailyToolbar}>
            <div
              role="tabpanel"
              id="expense-payment-panel-daily"
              aria-labelledby="expense-payment-tab-daily"
              hidden={activeTab !== 'daily'}
            >
              {dailyContent ?? (
                <div className="empty-state">日常费用登记付款内容将在后续票据中提供。</div>
              )}
            </div>
          </expensePaymentToolbarContext.Provider>
        )}
        {canViewPayrollPay && (
          <expensePaymentToolbarContext.Provider value={payrollToolbar}>
            <div
              role="tabpanel"
              id="expense-payment-panel-payroll"
              aria-labelledby="expense-payment-tab-payroll"
              hidden={activeTab !== 'payroll'}
            >
              {payrollContent ?? (
                <div className="empty-state">工资登记付款内容将在后续票据中提供。</div>
              )}
            </div>
          </expensePaymentToolbarContext.Provider>
        )}
      </section>
    </section>
  );
}
