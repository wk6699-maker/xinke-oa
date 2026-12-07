import { useState } from "react";

export interface DashboardDateRangeState {
  start: string;
  end: string;
}

/** 仪表盘日期筛选状态：日期区间与筛选面板开合。 */
export function useDashboardFilters() {
  const [dashboardDateRange, setDashboardDateRange] = useState<DashboardDateRangeState>(() => {
    return { start: "", end: "" };
  });
  const [dashboardFilterOpen, setDashboardFilterOpen] = useState(false);

  return {
    dashboardDateRange,
    setDashboardDateRange,
    dashboardFilterOpen,
    setDashboardFilterOpen,
  };
}
