/** 可折叠列表状态（P2-7：auditLog/emailSchedule/reminders 等共用）。 */
import { useState } from "react";

export function useCollapsibleList(initialCollapsed = true) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const toggle = () => setCollapsed((prev) => !prev);
  const expand = () => setCollapsed(false);
  const collapse = () => setCollapsed(true);
  return { collapsed, setCollapsed, toggle, expand, collapse };
}
