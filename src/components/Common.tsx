import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ChevronRight, X } from "lucide-react";

export function Modal({
  title,
  onClose,
  children,
  className = "",
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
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

export function DashboardPagination({
  total, page, pageSize, pageCount, onPageChange, onPageSizeChange,
}: {
  total: number; page: number; pageSize: number; pageCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
}) {
  const pageNumbers = Array.from({ length: pageCount }, (_, index) => index + 1).filter((item) => pageCount <= 7 || item === 1 || item === pageCount || Math.abs(item - page) <= 1);
  return (
    <div className="dashboard-pagination">
      <span>共 {total} 条</span>
      <label>每页<select value={pageSize} onChange={(event) => { onPageSizeChange(Number(event.target.value)); onPageChange(1); }}>
        {[10, 20, 30, 50, 100].map((size) => <option key={size} value={size}>{size}</option>)}
      </select>条</label>
      <button className="icon-btn" onClick={() => onPageChange(Math.max(1, page - 1))} disabled={page <= 1} aria-label="上一页" title="上一页"><ArrowLeft size={15} /></button>
      <div className="dashboard-page-numbers">{pageNumbers.map((item, index) => <span key={item}>{index > 0 && item - pageNumbers[index - 1] > 1 && <i>...</i>}<button className={item === page ? "active" : ""} onClick={() => onPageChange(item)}>{item}</button></span>)}</div>
      <button className="icon-btn" onClick={() => onPageChange(Math.min(pageCount, page + 1))} disabled={page >= pageCount} aria-label="下一页" title="下一页"><ChevronRight size={15} /></button>
      <label className="dashboard-jump">跳转<input type="number" min="1" max={pageCount} value={page} onChange={(event) => onPageChange(Math.min(pageCount, Math.max(1, Number(event.target.value) || 1)))} />页</label>
    </div>
  );
}

export function ScrollableRecords({ children, className = "records-table" }: { children: ReactNode; className?: string }) {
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
    <div className={`records-scroll-viewport ${className}`} ref={viewportRef}>{children}</div>
    {metrics.scroll > metrics.client + 1 && <div className="records-scroll-track" ref={(node) => { trackRef.current = node; if (node) setTrackWidth(node.clientWidth); }} role="scrollbar" aria-label="明细表横向滚动" aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={Math.max(0, metrics.scroll - metrics.client)} aria-valuenow={Math.round(metrics.left)} tabIndex={0}
      onKeyDown={(event) => { if (!viewportRef.current) return; if (event.key === "ArrowRight") viewportRef.current.scrollLeft += 40; if (event.key === "ArrowLeft") viewportRef.current.scrollLeft -= 40; }}
      onPointerDown={dragStart} onPointerMove={dragMove} onPointerUp={() => { dragRef.current = null; setDragging(false); }} onPointerCancel={() => { dragRef.current = null; setDragging(false); }}
      onTouchStart={touchStart} onTouchMove={touchMove} onTouchEnd={touchEnd} onTouchCancel={touchEnd}>
      <div className={`records-scroll-thumb${dragging ? " is-dragging" : ""}`} style={{ width: thumbWidth, transform: `translateX(${thumbLeft}px)` }} />
    </div>}
  </div>;
}
