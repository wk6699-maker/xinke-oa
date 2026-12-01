import { ArrowDown, ArrowUp } from "lucide-react";
import type { ReactNode } from "react";
import { ScrollableRecords } from "../Common";

export type DataTableColumn = {
  key: string;
  label: ReactNode;
  sortable?: boolean;
};

/** 全站列表表格：.records-table + .record-grid 网格行，行宽用 gridClassName 在页面 CSS 里指定。 */
export function DataTable<T>({
  ariaLabel,
  gridClassName = "",
  columns,
  rows,
  rowKey,
  renderCell,
  sortKey,
  direction,
  onSort,
}: {
  ariaLabel: string;
  gridClassName?: string;
  columns: readonly DataTableColumn[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  renderCell: (row: T, columnKey: string) => ReactNode;
  sortKey?: string;
  direction?: "asc" | "desc";
  onSort?: (key: string) => void;
}) {
  return (
    <ScrollableRecords
      className={`records-table ${gridClassName}`.trim()}
      role="table"
      ariaLabel={ariaLabel}
    >
      <div className="record-grid record-grid-head" role="row">
        {columns.map((column) => {
          const sorted = column.key === sortKey;
          return (
            <div
              role="columnheader"
              key={column.key}
              aria-sort={sorted ? (direction === "asc" ? "ascending" : "descending") : undefined}
            >
              {column.sortable && onSort ? (
                <button type="button" className="th-sort" onClick={() => onSort(column.key)}>
                  {column.label}
                  {sorted ? (direction === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : null}
                </button>
              ) : (
                column.label
              )}
            </div>
          );
        })}
      </div>
      {rows.map((row) => (
        <div className="record-grid record-grid-row" role="row" key={rowKey(row)}>
          {columns.map((column) => (
            <div role="cell" key={column.key}>{renderCell(row, column.key)}</div>
          ))}
        </div>
      ))}
    </ScrollableRecords>
  );
}
