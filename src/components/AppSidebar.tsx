import type { ReactNode } from "react";
import { Banknote, CircleDollarSign, LayoutDashboard, LogOut, Package, Settings, Users } from "lucide-react";
import type { ClientGroup, User } from "../types/domain";

export function AppSidebar({
  active, session, canViewDashboard, canViewClients, canViewInventory, canViewUsers, canViewCompanyExpenses, canViewDailyExpenses, canViewCompanyInfo,
  clientsExpanded, companyExpensesExpanded, clientGroups, hasFilteredClients,
  renderClientGroup, onDashboard, onClients, onCompanyExpenses, onDailyExpenses,
  onCompanyInfo, onUsers, onLogout, onInventory,
}: {
  active: string; session: User; canViewDashboard: boolean; canViewClients: boolean; canViewInventory: boolean; canViewUsers: boolean;
  canViewCompanyExpenses: boolean; canViewDailyExpenses: boolean; canViewCompanyInfo: boolean;
  clientsExpanded: boolean; companyExpensesExpanded: boolean; clientGroups: ClientGroup[];
  hasFilteredClients: boolean; renderClientGroup: (group: ClientGroup) => ReactNode;
  onDashboard: () => void; onClients: () => void; onCompanyExpenses: () => void;
  onDailyExpenses: () => void; onCompanyInfo: () => void; onUsers: () => void; onLogout: () => void;
  onInventory: () => void;
}) {
  return <aside className="app-sidebar" id="main-navigation">
    <div className="sidebar-brand">
      <div className="brand-mark"><CircleDollarSign size={20} /></div>
      <div><strong>OA帮</strong><span>费用客户管理系统</span></div>
    </div>
    <nav>
      {canViewDashboard && <button className={active === "dashboard" ? "nav-item active" : "nav-item"} onClick={onDashboard}>
        <LayoutDashboard size={17} />总览
      </button>}
      {canViewClients && <div className="nav-group">
        <button className={active === "clients" ? "nav-item active" : "nav-item"} onClick={onClients} aria-expanded={clientsExpanded}>
          <Users size={17} />客户管理
        </button>
        {clientsExpanded && <div className="sub-nav">
          {clientGroups.map(renderClientGroup)}
          {!hasFilteredClients && <div className="sub-empty">暂无客户</div>}
        </div>}
      </div>}
      {canViewInventory && <button className={active === "inventory" ? "nav-item active" : "nav-item"} onClick={onInventory}><Package size={17} />进销存管理</button>}
      {(canViewCompanyExpenses || canViewDailyExpenses || canViewCompanyInfo) && <div className="nav-group">
        <button className={active === "companyExpenses" || active === "dailyExpenses" || active === "companyInfo" ? "nav-item active" : "nav-item"} onClick={onCompanyExpenses} aria-expanded={companyExpensesExpanded}>
          <Banknote size={17} />公司台账管理
        </button>
        {companyExpensesExpanded && <div className="sub-nav">
          {canViewDailyExpenses && <button className={"sub-nav-item " + (active === "dailyExpenses" ? "active" : "")} onClick={onDailyExpenses}>日常费用管理</button>}
          {canViewCompanyInfo && <button className={"sub-nav-item " + (active === "companyInfo" ? "active" : "")} onClick={onCompanyInfo}>公司信息管理</button>}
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
