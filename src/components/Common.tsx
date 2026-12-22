/**
 * 共享基础组件：提供通用模态框（Modal）与支持横向滚动拖动条的明细容器（ScrollableRecords），并复导出分页组件。
 */
import { useEffect, useRef, useState, type AriaRole, type ReactNode } from "react";
import { X } from "lucide-react";

export { Pagination as DashboardPagination } from "./ui/Pagination";

export function Modal({
  title,
  onClose,
  children,
  className = "",
  backdropClassName = "",
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  /** 追加在 .modal-backdrop 上的类，用于个别弹窗去掉遮罩背景或调整层级。 */
  backdropClassName?: string;
}) {
  return (
    <div className={`modal-backdrop ${backdropClassName}`.trim()} onMouseDown={onClose}>
      <div className={`modal ${className}`} onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="关闭"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ScrollableRecords({
  children,
  className = "records-table",
  role,
  ariaLabel,
}: {
  children: ReactNode;
  className?: string;
  role?: AriaRole;
  ariaLabel?: string;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [metrics, setMetrics] = useState({ client: 0, scroll: 0, left: 0 });
  const [trackWidth, setTrackWidth] = useState(0);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ x: number; left: number } | null>(null);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const sync = () => setMetrics({ client: viewport.clientWidth, scroll: viewport.scrollWidth, left: viewport.scrollLeft });
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(viewport);
    if (viewport.firstElementChild) observer.observe(viewport.firstElementChild);
    viewport.addEventListener("scroll", sync, { passive: true });
    return () => { observer.disconnect(); viewport.removeEventListener("scroll", sync); };
  }, []);

  const thumbWidth = metrics.scroll > 0 ? Math.max(36, trackWidth * metrics.client / metrics.scroll) : trackWidth;
  const maxThumbLeft = Math.max(0, trackWidth - thumbWidth);
  const thumbLeft = metrics.scroll > metrics.client ? maxThumbLeft * metrics.left / (metrics.scroll - metrics.client) : 0;
  const dragStart = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { x: event.clientX, left: thumbLeft };
    setDragging(true);
  };
  const dragMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const width = trackWidth || trackRef.current?.clientWidth || 0;
    const maxLeft = Math.max(0, width - thumbWidth);
    if (!dragRef.current || maxLeft <= 0) return;
    const nextThumbLeft = Math.max(0, Math.min(maxLeft, dragRef.current.left + event.clientX - dragRef.current.x));
    if (viewportRef.current) viewportRef.current.scrollLeft = nextThumbLeft / maxLeft * (metrics.scroll - metrics.client);
  };
  const touchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0];
    if (!touch) return;
    dragRef.current = { x: touch.clientX, left: thumbLeft };
    setDragging(true);
  };
  const touchMove = (event: React.TouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0];
    const width = trackWidth || trackRef.current?.clientWidth || 0;
    const maxLeft = Math.max(0, width - thumbWidth);
    if (!touch || !dragRef.current || maxLeft <= 0 || !viewportRef.current) return;
    event.preventDefault();
    const nextThumbLeft = Math.max(0, Math.min(maxLeft, dragRef.current.left + touch.clientX - dragRef.current.x));
    viewportRef.current.scrollLeft = nextThumbLeft / maxLeft * (metrics.scroll - metrics.client);
  };
  const touchEnd = () => { dragRef.current = null; setDragging(false); };

  return <div className="records-scroll-control">
    <div className={`records-scroll-viewport ${className}`} ref={viewportRef} role={role} aria-label={ariaLabel}>{children}</div>
    {metrics.scroll > metrics.client + 1 && <div className="records-scroll-track" ref={(node) => { trackRef.current = node; if (node) setTrackWidth(node.clientWidth); }} role="scrollbar" aria-label="明细表横向滚动" aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={Math.max(0, metrics.scroll - metrics.client)} aria-valuenow={Math.round(metrics.left)} tabIndex={0}
      onKeyDown={(event) => { if (!viewportRef.current) return; if (event.key === "ArrowRight") viewportRef.current.scrollLeft += 40; if (event.key === "ArrowLeft") viewportRef.current.scrollLeft -= 40; }}
      onPointerDown={dragStart} onPointerMove={dragMove} onPointerUp={() => { dragRef.current = null; setDragging(false); }} onPointerCancel={() => { dragRef.current = null; setDragging(false); }}
      onTouchStart={touchStart} onTouchMove={touchMove} onTouchEnd={touchEnd} onTouchCancel={touchEnd}>
      <div className={`records-scroll-thumb${dragging ? " is-dragging" : ""}`} style={{ width: thumbWidth, transform: `translateX(${thumbLeft}px)` }} />
    </div>}
  </div>;
}
