/**
 * 费用统计行的编排 hook：过滤、排序与合计交给 services/companyExpenses，
 * 这里只在输入变化时缓存结果。
 */
import { useMemo } from "react";
import type { DailyExpense } from "../types/domain";
import {
  filterCompanyExpenseRows,
  sumCompanyExpenseAmount,
  type CompanyExpenseFilters,
} from "../services/companyExpenses";

export type CompanyExpenseRowsInputs = {
  expenses: DailyExpense[];
  filters: CompanyExpenseFilters;
  search: string;
  dateDescending: boolean;
};

export function useCompanyExpenseRows({
  expenses,
  filters,
  search,
  dateDescending,
}: CompanyExpenseRowsInputs) {
  return useMemo(() => {
    const companyExpenseRows = filterCompanyExpenseRows(expenses, { filters, search, dateDescending });
    return {
      companyExpenseRows,
      companyExpenseTotal: sumCompanyExpenseAmount(companyExpenseRows),
    };
  }, [expenses, filters, search, dateDescending]);
}
