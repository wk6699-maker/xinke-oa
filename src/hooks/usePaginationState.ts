/**
 * 分页状态组（P2-8d）：把列表分页的「页码 + 页大小」两个 useState 收进模块，
 * 调用方直接拿 page/pageSize 与 setter；页码收敛继续由配套的 useListPagination 负责。
 */
import { useState, type Dispatch, type SetStateAction } from "react";

export interface PaginationState {
  page: number;
  setPage: Dispatch<SetStateAction<number>>;
  pageSize: number;
  setPageSize: Dispatch<SetStateAction<number>>;
}

export function usePaginationState(initialPageSize = 10): PaginationState {
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [page, setPage] = useState(1);
  return { page, setPage, pageSize, setPageSize };
}
