import { useMemo } from "react";
import type { CostItem, RecordItem } from "../types/domain";
export function useCostModule(costs: CostItem[], records: RecordItem[], clientId?: string, selectedDocId = "") {
  const clientCosts = useMemo(() => costs.filter((cost) => cost.clientId === clientId), [costs, clientId]);
  const selectedRecords = useMemo(() => { const clientRecords = records.filter((record) => record.clientId === clientId && !record.reversed); return selectedDocId ? clientRecords.filter((record) => record.docId === selectedDocId) : clientRecords; }, [records, clientId, selectedDocId]);
  const selectedCosts = useMemo(() => clientCosts.filter((cost) => selectedRecords.some((record) => record.docId === cost.docId)), [clientCosts, selectedRecords]);
  return { clientCosts, selectedRecords, selectedCosts };
}
