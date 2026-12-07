/**
 * 财务工具栏容器：把财务筛选控件渲染到页面上指定的工具栏位置，非嵌入模式直接就地展示。
 */
import { useLayoutEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export function FinancialToolbar({ children, standalone, targetId = 'financial-page-tools', label = '供应商财务筛选' }: { children: ReactNode; standalone: boolean; targetId?: string; label?: string }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setTarget(standalone ? document.getElementById(targetId) : null);
  }, [standalone, targetId]);
  const toolbar = <div className="inventory-toolbar financial-toolbar" role="toolbar" aria-label={label}>{children}</div>;
  return target ? createPortal(toolbar, target) : toolbar;
}
