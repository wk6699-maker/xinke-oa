/**
 * 列表分页（P2-7）：页码 + 页大小 + 派生 entries/pageCount 一站式状态。
 * 与 usePagination 等价，额外持有 page/pageSize 的 setResetting。
 */
import { useMemo, useState } from "react";

export function useListPagination<T>(items: T[], pageSize = 10) {
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(pageSize);
  const pageCount = Math.max(1, Math.ceil(items.length / size));
  const entries = useMemo(
    () => items.slice((page - 1) * size, page * size),
    [items, page, size],
  );
  const setResetting = (nextPage: number) => setPage(Math.min(Math.max(1, nextPage), pageCount));
  return { page, setPage, pageSize: size, setPageSize: setSize, pageCount, entries, setResetting };
}
