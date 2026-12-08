/**
 * 应用顶部栏：展示当前模块标题与页面切换按钮，提供前进后退、移动端菜单开关和账户菜单。
 */
import { useCallback, useState } from "react";
import { Activity, ArrowLeft, ArrowRight, CalendarDays, LogOut, Menu, ShieldCheck } from "lucide-react";
import DiagnosticsPanel, { useDiagnosticsHotkey } from "./DiagnosticsPanel";

export default function AppTopBar({
  canBack,
  canForward,
  clientsDetail,
  onBack,
  onForward,
  mobileNavOpen,
  onToggleMobileNav,
  eyebrow,
  title,
  inventoryActive,
  inventoryView,
  session,
  accountMenuOpen,
  onAccountMenuEnter,
  onAccountMenuLeave,
  onToggleAccountMenu,
  onOpenPasswordModal,
  onLogout,
}: {
  canBack: boolean;
  canForward: boolean;
  clientsDetail: boolean;
  onBack: () => void;
  onForward: () => void;
  mobileNavOpen: boolean;
  onToggleMobileNav: () => void;
  eyebrow: string;
  title: string;
  inventoryActive: boolean;
  inventoryView: string;
  session: { name: string; username: string; role: string };
  accountMenuOpen: boolean;
  onAccountMenuEnter: () => void;
  onAccountMenuLeave: () => void;
  onToggleAccountMenu: () => void;
  onOpenPasswordModal: () => void;
  onLogout: () => void;
}) {
  // 诊断面板（票 08）：只有管理员有入口（spec:102），非管理员连快捷键都不挂。
  const isAdmin = session.role === "管理员";
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const toggleDiagnostics = useCallback(() => setDiagnosticsOpen((current) => !current), []);
  useDiagnosticsHotkey(isAdmin, toggleDiagnostics);

  return (
    <header className="topbar">
      <nav className="page-history-controls" aria-label="页面历史">
        <button type="button" className="icon-btn" title="返回上一页" aria-label="返回上一页" disabled={!canBack && !clientsDetail} onClick={onBack}><ArrowLeft size={17} /></button>
        <button type="button" className="icon-btn" title="前进下一页" aria-label="前进下一页" disabled={!canForward} onClick={onForward}><ArrowRight size={17} /></button>
      </nav>
      <button
        className="mobile-menu icon-btn"
        type="button"
        aria-label={mobileNavOpen ? "关闭菜单" : "打开菜单"}
        aria-controls="main-navigation"
        aria-expanded={mobileNavOpen}
        onClick={onToggleMobileNav}
      >
        <Menu size={19} />
      </button>
      <div className="topbar-title">
        <p className="eyebrow">
          {eyebrow}
        </p>
        <div className="page-title-with-tools"><h2>
          {title}
        </h2>
        {inventoryActive && inventoryView === 'products' && <div id="product-page-tools" />}
        {inventoryActive && inventoryView === 'suppliers' && <div id="supplier-page-tools" />}
        {inventoryActive && inventoryView === 'purchase' && <div id="purchase-page-tools" />}
        {inventoryActive && inventoryView === 'dispatch' && <div id="dispatch-page-tools" />}
        {inventoryActive && inventoryView === 'movements' && <div id="movement-page-tools" />}
        {inventoryActive && inventoryView === 'manage' && <div id="manage-page-tools" />}
        {inventoryActive && inventoryView === 'profitLoss' && <div id="profit-loss-page-tools" />}
        </div>
      </div>
      <div className="top-actions">
        <span className="today">
          <CalendarDays size={15} />
          {new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric" }).format(new Date())}
        </span>
        <div
          className="account-menu"
          onMouseEnter={onAccountMenuEnter}
          onMouseLeave={onAccountMenuLeave}
        >
          <button
            className="top-avatar"
            onClick={onToggleAccountMenu}
            aria-label="账户菜单"
            aria-expanded={accountMenuOpen}
          >
            {session.name.slice(0, 1)}
          </button>
          {accountMenuOpen && (
            <div className="account-menu-popover">
              <div className="account-menu-user">
                <strong>{session.username || session.name}</strong>
                <span>{session.role}</span>
              </div>
              <div className="account-menu-divider" />
              {/* 诊断入口放在账户菜单里而不是 top-actions：移动端第 4 列只有 40px，
                  再塞一个按钮会撑破顶栏（mobile-overrides.css:33/43），
                  而账户菜单在移动端是 fixed 定位，不受该列宽度限制。 */}
              {isAdmin && (
                <button
                  className="account-menu-diagnostics"
                  onClick={() => { onToggleAccountMenu(); setDiagnosticsOpen(true); }}
                >
                  <Activity size={16} />
                  诊断面板
                </button>
              )}
              <button onClick={onOpenPasswordModal}>
                <ShieldCheck size={16} />
                修改密码
              </button>
              <button
                className="account-menu-logout"
                onClick={onLogout}
              >
                <LogOut size={16} />
                退出登录
              </button>
            </div>
          )}
        </div>
      </div>
      {isAdmin && <DiagnosticsPanel open={diagnosticsOpen} onClose={() => setDiagnosticsOpen(false)} />}
    </header>
  );
}
