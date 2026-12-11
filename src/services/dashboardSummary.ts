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

/**
 * 最新客户排序：按创建时间倒序，同时间按公司名中文排序，取前 100。
 *
 * 排序键必须能容忍脏记录：这里的结果直接进总览页的 useMemo，一旦抛异常，
 * React 会卸载整棵树，用户看到的是整页白屏（2026-12-10 现场缺陷）。
 * 服务端历史数据里确实存在缺 company / createdAt 的客户，所以两个键都做兜底：
 * 缺 createdAt 视为最旧（排到末尾），缺 company 用空串参与比较，
 * 记录本身仍然保留在结果里，不会因为字段不全而从总览消失。
 */
export function sortLatestClients(clients: Client[]): Client[] {
  const createdAt = (client: Client) => {
    const time = new Date(client.createdAt || "").getTime();
    return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
  };
  return [...clients]
    .sort((a, b) => {
      const dateDifference = createdAt(b) - createdAt(a);
      if (dateDifference !== 0 && !Number.isNaN(dateDifference)) return dateDifference;
      return String(a.company ?? "").localeCompare(String(b.company ?? ""), "zh-CN");
    })
    .slice(0, 100);
}
