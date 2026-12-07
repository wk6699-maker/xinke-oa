/**
 * 日常支出集合的增改删 setter 封装。
 */
import type { Dispatch, SetStateAction } from "react";
import type { DailyExpense } from "../types/domain";

export function useDailyExpenseOperations(setDailyExpenses: Dispatch<SetStateAction<DailyExpense[]>>) {
  const addExpense = (expense: DailyExpense) => setDailyExpenses((current) => [expense, ...current]);
  const updateExpense = (id: string, changes: Partial<DailyExpense>) =>
    setDailyExpenses((current) => current.map((expense) => expense.id === id ? { ...expense, ...changes } : expense));
  const removeExpense = (id: string) => setDailyExpenses((current) => current.filter((expense) => expense.id !== id));
  return { addExpense, updateExpense, removeExpense };
}
