/**
 * 成本集合的增改删 setter 封装。
 */
import type { Dispatch, SetStateAction } from "react";
import type { CostItem } from "../types/domain";

export function useCostOperations(setCosts: Dispatch<SetStateAction<CostItem[]>>) {
  const addCost = (cost: CostItem) => setCosts((current) => [...current, cost]);
  const updateCost = (id: string, changes: Partial<CostItem>) =>
    setCosts((current) => current.map((cost) => cost.id === id ? { ...cost, ...changes } : cost));
  const removeCost = (id: string) => setCosts((current) => current.filter((cost) => cost.id !== id));
  return { addCost, updateCost, removeCost };
}
