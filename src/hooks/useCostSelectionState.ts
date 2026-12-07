import { useState } from "react";

export interface PendingCostRecordSelection {
  clientId: string;
  docId: string;
  costId: string;
}

/** 成本记录选择状态：当前选择、待跳转选择与待办成本 id。 */
export function useCostSelectionState() {
  const [costRecordSelection, setCostRecordSelection] = useState("");
  const [pendingCostRecordSelection, setPendingCostRecordSelection] =
    useState<PendingCostRecordSelection | null>(null);
  const [pendingCostId, setPendingCostId] = useState<string | null>(null);

  return {
    costRecordSelection,
    setCostRecordSelection,
    pendingCostRecordSelection,
    setPendingCostRecordSelection,
    pendingCostId,
    setPendingCostId,
  };
}
