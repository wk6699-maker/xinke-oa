/**
 * 全局 UI 菜单状态（P2-8c）：账号菜单、移动端导航、用户区折叠的 4 个 useState 收拢到独立 hooks 模块。
 */
import { useState } from 'react';

export function useUiMenuState() {
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [accountMenuPinned, setAccountMenuPinned] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [usersSectionCollapsed, setUsersSectionCollapsed] = useState(true);

  return {
    accountMenuOpen,
    setAccountMenuOpen,
    accountMenuPinned,
    setAccountMenuPinned,
    mobileNavOpen,
    setMobileNavOpen,
    usersSectionCollapsed,
    setUsersSectionCollapsed,
  };
}
