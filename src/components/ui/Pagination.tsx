import { ArrowLeft, ChevronRight } from "lucide-react";

/** 全站列表分页：DOM 与样式沿用 .dashboard-pagination，页面只传数据。 */
export function Pagination({
  total,
  page,
  pageSize,
  pageCount,
  onPageChange,
  onPageSizeChange,
  pageSizes = [10, 20, 30, 50, 100],
}: {
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  pageSizes?: readonly number[];
}) {
  const pageNumbers = Array.from({ length: pageCount }, (_, index) => index + 1).filter(
    (item) => pageCount <= 7 || item === 1 || item === pageCount || Math.abs(item - page) <= 1,
  );
  return (
    <div className="dashboard-pagination">
      <span>共 {total} 条</span>
      <label>
        每页
        <select
          value={pageSize}
          onChange={(event) => {
            onPageSizeChange(Number(event.target.value));
            onPageChange(1);
          }}
        >
          {pageSizes.map((size) => (
            <option key={size} value={size}>{size}</option>
          ))}
        </select>
        条
      </label>
      <button className="icon-btn" onClick={() => onPageChange(Math.max(1, page - 1))} disabled={page <= 1} aria-label="上一页" title="上一页">
        <ArrowLeft size={15} />
      </button>
      <div className="dashboard-page-numbers">
        {pageNumbers.map((item, index) => (
          <span key={item}>
            {index > 0 && item - pageNumbers[index - 1] > 1 ? <i>...</i> : null}
            <button className={item === page ? "active" : ""} onClick={() => onPageChange(item)}>{item}</button>
          </span>
        ))}
      </div>
      <button className="icon-btn" onClick={() => onPageChange(Math.min(pageCount, page + 1))} disabled={page >= pageCount} aria-label="下一页" title="下一页">
        <ChevronRight size={15} />
      </button>
      <label className="dashboard-jump">
        跳转
        <input
          type="number"
          min="1"
          max={pageCount}
          value={page}
          onChange={(event) => onPageChange(Math.min(pageCount, Math.max(1, Number(event.target.value) || 1)))}
        />
        页
      </label>
    </div>
  );
}
