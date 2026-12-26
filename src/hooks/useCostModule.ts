/**
 * 客户成本的列表计算：按客户取出成本，并按单据筛选关联的费用与成本。
 */
import { useMemo } from "react";
import type { CostItem, RecordItem } from "../types/domain";
import { sortRecordsByStart } from "../services/recordStartSort";
export function useCostModule(costs: CostItem[], records: RecordItem[], clientId?: string, selectedDocId = "", startDescending = true) {
  const clientCosts = useMemo(() => costs.filter((cost) => cost.clientId === clientId), [costs, clientId]);
  const selectedRecords = useMemo(() => {
    const clientRecords = records.filter((record) => record.clientId === clientId && !record.reversed);
    const matched = selectedDocId ? clientRecords.filter((record) => record.docId === selectedDocId) : clientRecords;
    return sortRecordsByStart(matched, startDescending);
  }, [records, clientId, selectedDocId, startDescending]);
  const selectedCosts = useMemo(() => clientCosts.filter((cost) => selectedRecords.some((record) => record.docId === cost.docId)), [clientCosts, selectedRecords]);
  return { clientCosts, selectedRecords, selectedCosts };
}
