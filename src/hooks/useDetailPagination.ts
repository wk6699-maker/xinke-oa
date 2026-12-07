/**
 * 客户明细四组表格分页（P2-8d）：费用 / 收款 / 成本 / 资料各一组页码与页大小。
 */
import { usePaginationState } from "./usePaginationState";

export function useDetailPagination(initialPageSize = 10) {
  return {
    fee: usePaginationState(initialPageSize),
    payment: usePaginationState(initialPageSize),
    cost: usePaginationState(initialPageSize),
    info: usePaginationState(initialPageSize),
  };
}
