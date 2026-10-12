import type { ReactNode } from "react";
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
