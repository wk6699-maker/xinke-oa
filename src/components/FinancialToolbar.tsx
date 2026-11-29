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
