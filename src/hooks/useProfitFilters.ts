import { useState } from "react";

export interface ProfitFilterState {
  startDate: string;
  endDate: string;
  employee: string;
  customerTypeId: string;
  feeType: string;
}

/** 利润分析筛选状态：欠款/零成本开关与筛选表单。 */
export function useProfitFilters() {
  const [profitArrearsOnly, setProfitArrearsOnly] = useState(false);
  const [profitZeroCostOnly, setProfitZeroCostOnly] = useState(false);
  const [profitFilters, setProfitFilters] = useState<ProfitFilterState>({
    startDate: "",
    endDate: "",
    employee: "",
    customerTypeId: "",
    feeType: "",
  });

  return {
    profitArrearsOnly,
    setProfitArrearsOnly,
    profitZeroCostOnly,
    setProfitZeroCostOnly,
    profitFilters,
    setProfitFilters,
  };
}
