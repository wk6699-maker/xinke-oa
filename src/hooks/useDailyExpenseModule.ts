import { useMemo } from "react";
import type { DailyExpense } from "../types/domain";
export function useDailyExpenseModule(expenses: DailyExpense[], search = "", descending = true) {
  const entries = useMemo(() => { const keyword = search.trim().toLocaleLowerCase(); return expenses.filter((expense) => !keyword || [expense.docId, expense.recordDate, expense.expenseType, expense.reimburser, expense.note].some((value) => String(value || "").toLocaleLowerCase().includes(keyword))).sort((left, right) => (descending ? -1 : 1) * (left.recordDate.localeCompare(right.recordDate) || left.docId.localeCompare(right.docId))); }, [expenses, search, descending]);
  return { entries };
}
