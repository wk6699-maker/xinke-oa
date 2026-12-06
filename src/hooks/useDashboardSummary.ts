/**
 * 仪表盘统计的编排 hook：把日期范围过滤、合计、催收提醒与最新客户列表
 * 交给纯函数 services/dashboardSummary 计算，并在输入变化时缓存结果。
 */
import { useMemo } from "react";
import type { Client, CostItem, DailyExpense, PaymentItem, RecordItem } from "../types/domain";
import {
  buildReminderRecords,
  filterDashboardCosts,
  filterDashboardDailyExpenses,
  filterDashboardRecords,
  sortLatestClients,
  tallyDashboardRecords,
  type DashboardDateRange,
} from "../services/dashboardSummary";

export type DashboardSummaryInputs = {
  records: RecordItem[];
  dailyExpenses: DailyExpense[];
  costs: CostItem[];
  clients: Client[];
  dateRange: DashboardDateRange;
  paymentsByDocId: Map<string, PaymentItem[]>;
};

export function useDashboardSummary({
  records,
  dailyExpenses,
  costs,
  clients,
  dateRange,
  paymentsByDocId,
}: DashboardSummaryInputs) {
  return useMemo(() => {
    const dashboardRecords = filterDashboardRecords(records, dateRange);
    return {
      dashboardRecords,
      dashboardDailyExpenses: filterDashboardDailyExpenses(dailyExpenses, dateRange),
      dashboardCosts: filterDashboardCosts(costs, dateRange),
      totals: tallyDashboardRecords(dashboardRecords, paymentsByDocId),
      reminderRecords: buildReminderRecords(records, paymentsByDocId),
      latestClients: sortLatestClients(clients),
    };
  }, [records, dailyExpenses, costs, clients, dateRange, paymentsByDocId]);
}
