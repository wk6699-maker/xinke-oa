/**
 * 费用统计（公司账目）行的纯计算：日期/类型/报销人/关键词过滤与日期排序、
 * 金额合计。hook 负责把筛选状态与每日费用列表接进来。
 */
import type { DailyExpense } from "../types/domain";

export type CompanyExpenseFilters = {
  startDate: string;
  endDate: string;
  expenseType: string;
  reimburser: string;
};

export type CompanyExpenseQuery = {
  filters: CompanyExpenseFilters;
  search: string;
  dateDescending: boolean;
};

export function filterCompanyExpenseRows(
  expenses: DailyExpense[],
  { filters, search, dateDescending }: CompanyExpenseQuery,
): DailyExpense[] {
  const query = search.trim().toLowerCase();
  return expenses
    .filter((expense) => {
      const dateOk =
        (!filters.startDate || expense.recordDate >= filters.startDate) &&
        (!filters.endDate || expense.recordDate <= filters.endDate);
      const typeOk = !filters.expenseType || expense.expenseType === filters.expenseType;
      const reimburserOk = !filters.reimburser || expense.reimburser === filters.reimburser;
      const searchOk =
        !query ||
        [
          expense.recordDate,
          expense.expenseType,
          expense.reimburser,
          expense.docId,
          expense.note,
        ].some((value) => String(value || "").toLowerCase().includes(query));
      return dateOk && typeOk && reimburserOk && searchOk;
    })
    .sort(
      (left, right) =>
        (dateDescending ? -1 : 1) *
        (left.recordDate.localeCompare(right.recordDate) || left.docId.localeCompare(right.docId)),
    );
}

export function sumCompanyExpenseAmount(expenses: DailyExpense[]): number {
  return expenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
}
