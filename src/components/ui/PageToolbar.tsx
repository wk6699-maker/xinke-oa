import type { ReactNode } from "react";

/** 列表页工具条：左侧筛选、右侧动作，版式由公共 .page-toolbar 定义。 */
export function PageToolbar({
  children,
  actions,
}: {
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="page-toolbar">
      <div className="toolbar-filters">{children}</div>
      {actions ? <div className="toolbar-actions">{actions}</div> : null}
    </div>
  );
}

/** 工具条内的单个筛选项（日期、状态等），样式统一为 .toolbar-filter。 */
export function ToolbarFilter({
  label,
  children,
}: {
  label?: string;
  children: ReactNode;
}) {
  return (
    <label className="toolbar-filter">
      {label}
      {children}
    </label>
  );
}
