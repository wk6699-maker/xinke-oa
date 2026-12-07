/**
 * 记录筛选浮层：点击筛选按钮弹出字段面板，支持清除筛选并在点击外部时关闭。
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ToolbarClear } from "./ui";
import { Filter } from 'lucide-react';
import './RecordFilter.css';

type Props = {
  title: string;
  label?: string;
  open: boolean;
  active?: boolean;
  centered?: boolean;
  onOpenChange: (open: boolean) => void;
  onClear?: () => void;
  children: ReactNode;
};

export default function RecordFilter({ title, label = '筛选', open, active, centered = false, onOpenChange, onClear, children }: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  useLayoutEffect(() => {
    if (!open || !centered) return;
    const align = () => {
      const anchor = trigger.current?.getBoundingClientRect();
      const halfWidth = (dialog.current?.offsetWidth || 0) / 2;
      setPosition({
        top: Math.min((anchor?.bottom || 0) + 8, Math.max(16, window.innerHeight - (dialog.current?.offsetHeight || 0) - 16)),
        left: Math.max(16 + halfWidth, Math.min((anchor?.left || 0) + (anchor?.width || 0) / 2, window.innerWidth - 16 - halfWidth)),
      });
    };
    align();
    window.addEventListener('resize', align);
    window.addEventListener('scroll', align, true);
    return () => { window.removeEventListener('resize', align); window.removeEventListener('scroll', align, true); };
  }, [open, centered]);
  useEffect(() => {
    if (!open || !centered) return;
    const button = trigger.current;
    dialog.current?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !dialog.current?.contains(event.target) && !button?.contains(event.target)) onOpenChange(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => { document.removeEventListener('pointerdown', outside); };
  }, [open, centered, onOpenChange]);
  const fields = <><div className="form-grid">{children}</div>
    <div className="modal-actions">
      {onClear && <ToolbarClear filtered={true} onClear={onClear} />}
      <button type="button" className="primary-btn" onClick={() => onOpenChange(false)}>确定</button>
    </div></>;
  return <div className="dashboard-filter-wrap record-filter" onBlur={event => {
    if (!centered && !event.currentTarget.contains(event.relatedTarget)) onOpenChange(false);
  }} onKeyDown={event => { if (event.key === 'Escape') { onOpenChange(false); trigger.current?.focus(); } }}>
    <button ref={trigger} type="button" className="secondary-btn small dashboard-filter-btn" aria-expanded={open} onClick={() => onOpenChange(!open)}>
      <Filter size={14} />{label}{active ? ' · 已筛选' : ''}
    </button>
    {open && centered && createPortal(<div ref={dialog} className="dashboard-filter-dropdown record-filter-centered" style={position} role="dialog" aria-label={title} tabIndex={-1} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget) && !trigger.current?.contains(event.relatedTarget)) onOpenChange(false);
    }}><strong>{title}</strong>{fields}</div>, document.body)}
    {open && !centered && <div className="dashboard-filter-dropdown" role="dialog" aria-label={title}>
      <strong>{title}</strong>
      {fields}
    </div>}
  </div>;
}
