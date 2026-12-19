import { useState } from "react";

export interface PendingCostRecordSelection {
  clientId: string;
  docId: string;
  costId: string;
}

/** 成本记录选择状态：当前选择、待跳转选择、待办成本 id 与已展开的费用单据组。 */
export function useCostSelectionState() {
  const [costRecordSelection, setCostRecordSelection] = useState("");
  const [pendingCostRecordSelection, setPendingCostRecordSelection] =
    useState<PendingCostRecordSelection | null>(null);
  const [pendingCostId, setPendingCostId] = useState<string | null>(null);
  const [expandedCostGroups, setExpandedCostGroups] = useState<string[]>([]);

  return {
    costRecordSelection,
    setCostRecordSelection,
    pendingCostRecordSelection,
    setPendingCostRecordSelection,
    pendingCostId,
    setPendingCostId,
    expandedCostGroups,
    setExpandedCostGroups,
  };
}
