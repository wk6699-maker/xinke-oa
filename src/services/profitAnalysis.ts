/**
 * 客户利润分析：按费用单据汇总营收、已收款、欠款、成本与利润；纯函数，供 useProfitAnalysis 与页面共用。
 */
import { calculateFeeSettlement } from "./feeSettlement";
import { sortTextValues } from "./formatters";
import type { Client, CostItem, PaymentItem, RecordItem } from "../types/domain";

export type ProfitAnalysisRow = {
  id: string;
  clientId: string;
  docId: string;
  projectName: string;
  startDate: string;
  endDate: string;
  client: string;
  feeType: string;
  employee: string;
  revenue: number;
  received: number;
  cost: number;
  profit: number;
  arrears: number;
  note: string;
};

export type ProfitFilters = {
  startDate: string;
  endDate: string;
  employee: string;
  customerTypeId: string;
  feeType: string;
};

export type ProfitAnalysisSummary = {
  revenue: number;
  received: number;
  cost: number;
  profit: number;
  arrears: number;
};

export type ProfitAnalysisOptions = {
  records: RecordItem[];
  clientsById: Map<string, Client>;
  paymentsByDocId: Map<string, PaymentItem[]>;
  costsByDocId: Map<string, CostItem[]>;
  filters: ProfitFilters;
  search: string;
  arrearsOnly: boolean;
  zeroCostOnly: boolean;
};

export function sortProfitEmployees(records: RecordItem[]): string[] {
  return sortTextValues([
    ...new Set(records.map((record) => record.employee).filter(Boolean) as string[]),
  ]);
}

export function sortProfitClients(clients: Client[]): Client[] {
  // 与 sortLatestClients 同样的理由：结果进 useMemo，抛出即整页白屏。
  return [...clients].sort((left, right) =>
    String(left.company ?? "").localeCompare(String(right.company ?? ""), "zh-CN"),
  );
}

export function buildProfitAnalysisRows({
  records,
  clientsById,
  paymentsByDocId,
  costsByDocId,
  filters,
  search,
  arrearsOnly,
  zeroCostOnly,
}: ProfitAnalysisOptions): ProfitAnalysisRow[] {
  const keyword = search.trim().toLocaleLowerCase();
  return records
    .filter((record) => {
      const date = record.recordDate || record.start;
      const client = clientsById.get(record.clientId);
      return (
        (!filters.startDate || date >= filters.startDate) &&
        (!filters.endDate || date <= filters.endDate) &&
        (!filters.employee || record.employee === filters.employee) &&
        (!filters.customerTypeId ||
          (client?.customerTypeId || client?.groupId) === filters.customerTypeId) &&
        (!filters.feeType || record.feeType === filters.feeType)
      );
    })
    .map((record) => {
      const { revenue, received, cost, profit, arrears } = calculateFeeSettlement(
        record,
        paymentsByDocId.get(record.docId) || [],
        costsByDocId.get(record.docId) || [],
      );
      return {
        id: record.id,
        clientId: record.clientId,
        docId: record.docId,
        projectName: record.projectName || "",
        startDate: record.recordDate || record.start,
        endDate: record.end || "",
        client: clientsById.get(record.clientId)?.company || "未知客户",
        feeType: record.feeType || "未设置",
        employee: record.employee || "未设置",
        note: record.note || "",
        revenue,
        received,
        cost,
        profit,
        arrears,
      };
    })
    .filter((row) => {
      const matchesSearch =
        !keyword ||
        [row.docId, row.client, row.feeType, row.employee, row.startDate, row.endDate]
          .some((value) => value.toLocaleLowerCase().includes(keyword));
      return matchesSearch && (!arrearsOnly || row.arrears > 0) && (!zeroCostOnly || row.cost === 0);
    })
    .sort((left, right) => right.startDate.localeCompare(left.startDate));
}

export function summarizeProfitAnalysis(rows: ProfitAnalysisRow[]): ProfitAnalysisSummary {
  return rows.reduce(
    (summary, row) => ({
      revenue: summary.revenue + row.revenue,
      received: summary.received + row.received,
      cost: summary.cost + row.cost,
      profit: summary.profit + row.profit,
      arrears: summary.arrears + row.arrears,
    }),
    { revenue: 0, received: 0, cost: 0, profit: 0, arrears: 0 },
  );
}
