/**
 * 通用分页：按页码与页大小切分条目，并给出总页数。
 */
import { useMemo } from "react";
export function usePagination<T>(items: T[], page: number, pageSize: number) {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const entries = useMemo(() => items.slice((page - 1) * pageSize, page * pageSize), [items, page, pageSize]);
  return { pageCount, entries };
}
