import { useState } from "react";

export interface CompanyExpenseFilterState {
  startDate: string;
  endDate: string;
  expenseType: string;
  reimburser: string;
}

/** 公司费用筛选状态：筛选表单、关键词、日期排序与折叠开关。 */
export function useCompanyExpenseFilters() {
  const [companyExpenseFilters, setCompanyExpenseFilters] = useState<CompanyExpenseFilterState>({
    startDate: "",
    endDate: "",
    expenseType: "",
    reimburser: "",
  });
  const [companyExpenseSearch, setCompanyExpenseSearch] = useState("");
  const [companyExpenseDateDescending, setCompanyExpenseDateDescending] = useState(true);
  const [companyExpenseCollapsed, setCompanyExpenseCollapsed] = useState(true);

  return {
    companyExpenseFilters,
    setCompanyExpenseFilters,
    companyExpenseSearch,
    setCompanyExpenseSearch,
    companyExpenseDateDescending,
    setCompanyExpenseDateDescending,
    companyExpenseCollapsed,
    setCompanyExpenseCollapsed,
  };
}
