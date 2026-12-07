/**
 * 列表分页（P2-7）：受控分页派生 + 内建页码收敛（page 超出范围时自动回夹）。
 * 与 usePagination 等价，但把「pageCount 变化 → clamp page」的通用 effect 收进 hook，
 * 调用方不再需要各自 useEffect。
 */
import { useEffect, useMemo, type Dispatch, type SetStateAction } from "react";

export function useListPagination<T>(
  items: T[],
  page: number,
  setPage: Dispatch<SetStateAction<number>>,
  pageSize: number,
) {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const entries = useMemo(
    () => items.slice((page - 1) * pageSize, page * pageSize),
    [items, page, pageSize],
  );
  useEffect(() => {
    setPage((current) => Math.min(Math.max(1, current), pageCount));
  }, [pageCount, setPage]);
  return { pageCount, entries };
}
