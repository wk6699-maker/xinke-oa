import { useMemo } from "react";
import { usePagination } from "./usePagination";
import {
  buildProfitAnalysisRows,
  sortProfitClients,
  sortProfitEmployees,
  summarizeProfitAnalysis,
  type ProfitFilters,
} from "../services/profitAnalysis";
import type { Client, CostItem, PaymentItem, RecordItem } from "../types/domain";

export type UseProfitAnalysisOptions = {
  records: RecordItem[];
  clients: Client[];
  clientsById: Map<string, Client>;
  paymentsByDocId: Map<string, PaymentItem[]>;
  costsByDocId: Map<string, CostItem[]>;
  filters: ProfitFilters;
  search: string;
  arrearsOnly: boolean;
  zeroCostOnly: boolean;
  page: number;
  pageSize: number;
};

export function useProfitAnalysis({
  records,
  clients,
  clientsById,
  paymentsByDocId,
  costsByDocId,
  filters,
  search,
  arrearsOnly,
  zeroCostOnly,
  page,
  pageSize,
}: UseProfitAnalysisOptions) {
  const employees = useMemo(() => sortProfitEmployees(records), [records]);
  const sortedClients = useMemo(() => sortProfitClients(clients), [clients]);
  const rows = useMemo(
    () =>
      buildProfitAnalysisRows({
        records,
        clientsById,
        paymentsByDocId,
        costsByDocId,
        filters,
        search,
        arrearsOnly,
        zeroCostOnly,
      }),
    [records, clientsById, paymentsByDocId, costsByDocId, filters, search, arrearsOnly, zeroCostOnly],
  );
  const summary = useMemo(() => summarizeProfitAnalysis(rows), [rows]);
  const { pageCount, entries } = usePagination(rows, page, pageSize);
  return { employees, clients: sortedClients, rows, summary, pageCount, entries };
}
