/**
 * 应用左侧导航栏：按当前用户权限展示总览、客户、财务、进销存等模块入口，并支持展开客户分组。
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Banknote, CircleDollarSign, LayoutDashboard, LogOut, Package, Settings, Users } from "lucide-react";
import type { ClientGroup, User } from "../types/domain";
import { inventoryPagePermission } from '../../shared/inventory-permissions.mjs';
import { inventoryTabs } from '../services/inventoryNavigation';

export function AppSidebar({
  active, session, canViewDashboard, canViewClients, canViewInventory, canViewUsers, canViewCompanyExpenses, canViewDailyExpenses, canViewCompanyInfo, canViewPayroll, canViewBorrowing = false, onPayroll,
  clientsExpanded, companyExpensesExpanded, clientGroups, hasFilteredClients,
  renderClientGroup, onDashboard, onClients, onCompanyExpenses, onDailyExpenses,
  onCompanyInfo, onUsers, onLogout, onInventory, onFinancial, financialView, canViewFunds = false, canViewInvoices = false, canViewFinancial, canViewReminders, canViewCostPayments, canViewClientProfitAnalysis, canViewCustomerRefunds, onCompanyExpenseView, canViewSupplierAccounting = false, canViewSupplierPurchases = false, canViewSupplierReturns = false, canViewInventoryPage = () => false, inventoryView, inventoryExpanded, onInventoryView, canViewInventoryCost, companyExpenseView, initialFinancialExpanded = false,
}: {
  active: string; session: User; canViewDashboard: boolean; canViewClients: boolean; canViewInventory: boolean; canViewUsers: boolean;
  canViewCompanyExpenses: boolean; canViewDailyExpenses: boolean; canViewCompanyInfo: boolean;
  canViewPayroll: boolean; canViewBorrowing?: boolean; onPayroll: () => void;
  clientsExpanded: boolean; companyExpensesExpanded: boolean; clientGroups: ClientGroup[];
  hasFilteredClients: boolean; renderClientGroup: (group: ClientGroup) => ReactNode;
  onDashboard: () => void; onClients: () => void; onCompanyExpenses: () => void;
  onDailyExpenses: () => void; onCompanyInfo: () => void; onUsers: () => void; onLogout: () => void;
  onInventory: () => void; onFinancial: (view: 'funds' | 'approvals' | 'profit' | 'suppliers' | 'supplierPurchases' | 'supplierReturns' | 'customerPayments' | 'reminders' | 'customerRefunds' | 'companyExpensePayments' | 'borrowing') => void;
  onCompanyExpenseView: (view: 'invoices' | 'companyExpensePayments' | 'companyInfo') => void;
  canViewCustomerRefunds: boolean;
  canViewFunds?: boolean;
  canViewInvoices?: boolean;
  canViewInventoryPage?: (permission: string) => boolean;
  canViewSupplierAccounting?: boolean; canViewSupplierPurchases?: boolean; canViewSupplierReturns?: boolean;
  financialView: string; canViewFinancial: boolean; canViewReminders: boolean; canViewCostPayments: boolean; canViewClientProfitAnalysis: boolean;
  inventoryView: string; inventoryExpanded: boolean; onInventoryView: (view: string) => void; canViewInventoryCost: boolean;
  companyExpenseView?: string;
  /** 测试/首屏用：财务组初始即展开，不依赖 active 变化的副作用。 */
  initialFinancialExpanded?: boolean;
}) {
  const overviewActive = active === 'dashboard' || active === 'financial' && ['reminders', 'profit', 'suppliers'].includes(financialView);
  const [overviewExpanded, setOverviewExpanded] = useState(false);
  const [financialExpanded, setFinancialExpanded] = useState(initialFinancialExpanded);
  const previousPage = useRef({ active, financialView });
  useEffect(() => {
    const previous = previousPage.current;
    previousPage.current = { active, financialView };
    if (previous.active === active && previous.financialView === financialView) return;
    if (overviewActive) setOverviewExpanded(true);
    else if (active === 'financial') setFinancialExpanded(true);
  }, [active, financialView, overviewActive]);
  return <aside className="app-sidebar" id="main-navigation">
    <div className="sidebar-brand">
      <div className="brand-mark"><CircleDollarSign size={20} /></div>
      <div><strong>OA帮</strong><span>费用客户管理系统</span></div>
    </div>
    <nav>
      {(canViewDashboard || canViewReminders || canViewClientProfitAnalysis || canViewSupplierAccounting && canViewInventory && canViewInventoryCost) && <div className="nav-group"><button className={overviewActive ? "nav-item active" : "nav-item"} onClick={() => { setOverviewExpanded(value => !value); if (canViewDashboard) onDashboard(); }} aria-expanded={overviewExpanded}>
        <LayoutDashboard size={17} />总览
      </button>{overviewExpanded && <div className="sub-nav">
        {canViewReminders && <button className={`sub-nav-item ${active === 'financial' && financialView === 'reminders' ? 'active' : ''}`} onClick={() => onFinancial('reminders')}>客户收款提醒</button>}
        {canViewClientProfitAnalysis && <button className={`sub-nav-item ${active === 'financial' && financialView === 'profit' ? 'active' : ''}`} onClick={() => onFinancial('profit')}>客户利润分析</button>}
        {canViewSupplierAccounting && canViewInventory && canViewInventoryCost && <button className={`sub-nav-item ${active === 'financial' && financialView === 'suppliers' ? 'active' : ''}`} onClick={() => onFinancial('suppliers')}>供应商往来统计</button>}
      </div>}</div>}
      {canViewClients && <div className="nav-group">
        <button className={active === "clients" ? "nav-item active" : "nav-item"} onClick={onClients} aria-expanded={clientsExpanded}>
          <Users size={17} />客户管理
        </button>
        {clientsExpanded && <div className="sub-nav">
          {clientGroups.map(renderClientGroup)}
          {!hasFilteredClients && <div className="sub-empty">暂无客户</div>}
        </div>}
      </div>}
      {canViewFinancial && <div className="nav-group">
        <button className={active === 'financial' && !overviewActive ? 'nav-item active' : 'nav-item'} onClick={() => setFinancialExpanded(value => !value)} aria-expanded={financialExpanded}><CircleDollarSign size={17} />财务管理</button>
        {financialExpanded && <div className="sub-nav">
          {canViewFunds && <button className={`sub-nav-item ${active === 'financial' && financialView === 'funds' ? 'active' : ''}`} onClick={() => onFinancial('funds')}>资金账户管理</button>}
          {canViewCompanyExpenses && <button className={`sub-nav-item ${active === 'financial' && financialView === 'companyExpensePayments' ? 'active' : ''}`} onClick={() => onFinancial('companyExpensePayments')}>公司费用付款管理</button>}
          {canViewCustomerRefunds && <button className={`sub-nav-item ${active === 'financial' && financialView === 'customerRefunds' ? 'active' : ''}`} onClick={() => onFinancial('customerRefunds')}>客户退款管理</button>}
          {canViewBorrowing && <button className={`sub-nav-item ${active === 'financial' && financialView === 'borrowing' ? 'active' : ''}`} onClick={() => onFinancial('borrowing')}>借款还款管理</button>}
          {canViewInventory && canViewInventoryCost && <>
            {canViewSupplierPurchases && <button className={`sub-nav-item ${active === 'financial' && financialView === 'supplierPurchases' ? 'active' : ''}`} onClick={() => onFinancial('supplierPurchases')}>供应商采购结算</button>}
            {canViewSupplierReturns && <button className={`sub-nav-item ${active === 'financial' && financialView === 'supplierReturns' ? 'active' : ''}`} onClick={() => onFinancial('supplierReturns')}>供应商退款管理</button>}
          </>}
          {canViewCostPayments && <button className={`sub-nav-item ${active === 'financial' && financialView === 'customerPayments' ? 'active' : ''}`} onClick={() => onFinancial('customerPayments')}>客户零星付款管理</button>}
        </div>}
      </div>}
      {canViewInventory && <div className="nav-group"><button className={active === "inventory" ? "nav-item active" : "nav-item"} onClick={onInventory} aria-expanded={inventoryExpanded}><Package size={17} />进销存管理</button>{inventoryExpanded && <div className="sub-nav">{inventoryTabs.filter(([key]) => canViewInventoryPage(inventoryPagePermission(key)) && (key !== 'profitLoss' || canViewInventoryCost)).map(([key, label]) => <button key={key} className={`sub-nav-item ${active === 'inventory' && (inventoryView === key || key === 'stock' && inventoryView === 'devices' || key === 'returns' && ['customerReturns', 'supplierReturns'].includes(inventoryView)) ? 'active' : ''}`} onClick={() => onInventoryView(key === 'returns' ? 'customerReturns' : key)}>{label}</button>)}</div>}</div>}
      {(canViewCompanyExpenses || canViewDailyExpenses || canViewCompanyInfo || canViewPayroll || canViewInvoices) && <div className="nav-group">
        <button className={active === "companyExpenses" || active === "dailyExpenses" || active === "companyInfo" || active === 'payroll' ? "nav-item active" : "nav-item"} onClick={onCompanyExpenses} aria-expanded={companyExpensesExpanded}>
          <Banknote size={17} />公司台账管理
        </button>
        {companyExpensesExpanded && <div className="sub-nav">
          {canViewInvoices && <button className={'sub-nav-item ' + (active === 'companyExpenses' && companyExpenseView === 'invoices' ? 'active' : '')} onClick={() => onCompanyExpenseView('invoices')}>发票台账管理</button>}
          {canViewPayroll && <button className={'sub-nav-item ' + (active === 'payroll' ? 'active' : '')} onClick={onPayroll}>工资管理</button>}
          {canViewDailyExpenses && <button className={"sub-nav-item " + (active === "dailyExpenses" ? "active" : "")} onClick={onDailyExpenses}>日常费用管理</button>}
          {canViewCompanyInfo && <button className={"sub-nav-item " + (active === "companyInfo" || active === "companyExpenses" && companyExpenseView === "companyInfo" ? "active" : "")} onClick={onCompanyInfo}>公司信息管理</button>}
        </div>}
      </div>}
      {canViewUsers && <button className={active === "users" ? "nav-item active" : "nav-item"} onClick={onUsers}>
        <Settings size={17} />权限管理
      </button>}
    </nav>
    <div className="sidebar-bottom">
      <div className="profile"><div className="avatar">{session.name.slice(0, 1)}</div><div><strong>{session.name}</strong><span>{session.role}</span></div></div>
      <button className="logout" onClick={onLogout}><LogOut size={16} />退出登录</button>
    </div>
  </aside>;
}
