/**
 * 日常支出的过滤与排序：按关键词、日期区间、支出类型与报销人筛选，并给出排序后的条目。
 */
import { useMemo } from "react";
import type { DailyExpense } from "../types/domain";
export type DailyExpenseFilters = { startDate: string; endDate: string; expenseType: string; reimburser: string };
export function filterDailyExpenses(expenses: DailyExpense[], search = "", descending = true, filters?: DailyExpenseFilters) {
  const keyword = search.trim().toLocaleLowerCase();
  return expenses.filter(expense =>
    (!filters?.startDate || expense.recordDate >= filters.startDate) &&
    (!filters?.endDate || expense.recordDate <= filters.endDate) &&
    (!filters?.expenseType || expense.expenseType === filters.expenseType) &&
    (!filters?.reimburser || expense.reimburser === filters.reimburser) &&
    (!keyword || [expense.docId, expense.recordDate, expense.expenseType, expense.reimburser, expense.note].some(value => String(value || "").toLocaleLowerCase().includes(keyword)))
  ).sort((left, right) => (descending ? -1 : 1) * (left.recordDate.localeCompare(right.recordDate) || left.docId.localeCompare(right.docId)));
}
export function useDailyExpenseModule(expenses: DailyExpense[], search = "", descending = true, filters?: DailyExpenseFilters) {
  const entries = useMemo(() => filterDailyExpenses(expenses, search, descending, filters), [expenses, search, descending, filters]);
  return { entries };
}
