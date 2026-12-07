/**
 * 仪表盘顶部统计的纯计算：日期范围过滤、合计、催收提醒排序与最新客户排序。
 * 只做数据推导，不碰 React；App.tsx 的 useDashboardSummary 负责缓存与接线。
 */
import type { Client, CostItem, DailyExpense, PaymentItem, RecordItem } from "../types/domain";
import { calculateFeeSettlement } from "./feeSettlement";

export type DashboardDateRange = { start: string; end: string };

export function filterDashboardRecords(records: RecordItem[], range: DashboardDateRange): RecordItem[] {
  return records.filter((record) => {
    const date = record.recordDate || record.start;
    return (!range.start || date >= range.start) && (!range.end || date <= range.end);
  });
}

export function filterDashboardDailyExpenses(expenses: DailyExpense[], range: DashboardDateRange): DailyExpense[] {
  return expenses.filter((expense) =>
    (!range.start || expense.recordDate >= range.start) && (!range.end || expense.recordDate <= range.end),
  );
}

export function filterDashboardCosts(costs: CostItem[], range: DashboardDateRange): CostItem[] {
  return costs.filter((cost) => {
    const date = cost.createdAt?.slice(0, 10) || "";
    return (!range.start || date >= range.start) && (!range.end || date <= range.end);
  });
}

export type DashboardTally = { total: number; paid: number };

export function tallyDashboardRecords(
  records: RecordItem[],
  paymentsByDocId: Map<string, PaymentItem[]>,
): DashboardTally {
  const paidFor = (record: RecordItem) =>
    calculateFeeSettlement(record, paymentsByDocId.get(record.docId) || []).received;
  return {
    total: records.reduce((sum, record) => sum + record.fee, 0),
    paid: records.reduce((sum, record) => sum + paidFor(record), 0),
  };
}

export function buildReminderRecords(
  records: RecordItem[],
  paymentsByDocId: Map<string, PaymentItem[]>,
): RecordItem[] {
  const paidFor = (record: RecordItem) =>
    calculateFeeSettlement(record, paymentsByDocId.get(record.docId) || []).received;
  return records
    .filter((record) => !record.reversed && record.fee > paidFor(record))
    .sort(
      (a, b) =>
        (a.paymentDate || "9999-12-31").localeCompare(b.paymentDate || "9999-12-31") ||
        (a.docId || a.id).localeCompare(b.docId || b.id),
    );
}

export function sortLatestClients(clients: Client[]): Client[] {
  return [...clients]
    .sort((a, b) => {
      const dateDifference = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      return (
        (Number.isNaN(dateDifference) ? 0 : dateDifference) ||
        a.company.localeCompare(b.company, "zh-CN")
      );
    })
    .slice(0, 100);
}
