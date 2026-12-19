/**
 * 客户成本明细的分页条目：每张费用单据的汇总行占一条，展开后它名下的每条成本记录各占一条。
 * 展开状态由调用方提供，本模块只负责按单据顺序把两者摊平，分页切片后同一单据的子行可跨页续接。
 */
import type { CostItem, RecordItem } from "../types/domain";

export type CostRecordEntry =
  | { kind: "summary"; key: string; record: RecordItem; costs: CostItem[] }
  | { kind: "cost"; key: string; record: RecordItem; cost: CostItem; index: number; previousCost: number };

/** 一张单据名下的成本记录，按创建时间升序；同一时刻按 co 序号排。 */
export function costsForRecord(costs: CostItem[], docId: string) {
  return costs.filter((cost) => cost.docId === docId).sort((a, b) => {
    const aTime = Date.parse(a.createdAt);
    const bTime = Date.parse(b.createdAt);
    const timeDifference = (Number.isFinite(aTime) ? aTime : 0) - (Number.isFinite(bTime) ? bTime : 0);
    if (timeDifference) return timeDifference;
    const aCreated = /^co(\d+)$/.exec(a.id);
    const bCreated = /^co(\d+)$/.exec(b.id);
    return aCreated && bCreated ? Number(aCreated[1]) - Number(bCreated[1]) : 0;
  });
}

/** 按单据顺序摊平条目：汇总行在前，展开的组紧跟其逐条成本（带序号与截至上一条的累计成本）。 */
export function buildCostRecordEntries(records: RecordItem[], costs: CostItem[], expandedRecordIds: readonly string[]): CostRecordEntry[] {
  const expanded = new Set(expandedRecordIds);
  return records.flatMap((record) => {
    const recordCosts = costsForRecord(costs, record.docId);
    const summary: CostRecordEntry = { kind: "summary", key: `summary-${record.id}`, record, costs: recordCosts };
    if (!expanded.has(record.id)) return [summary];
    let cumulativeCost = 0;
    const rows = recordCosts.map((cost, index): CostRecordEntry => {
      const previousCost = cumulativeCost;
      cumulativeCost += cost.amount ?? 0;
      return { kind: "cost", key: cost.id, record, cost, index, previousCost };
    });
    return [summary, ...rows];
  });
}

/** 某条成本记录在摊平条目中的下标；未找到返回 -1。 */
export function costRecordEntryIndex(entries: readonly CostRecordEntry[], costId: string | null) {
  if (!costId) return -1;
  return entries.findIndex((entry) => entry.kind === "cost" && entry.cost.id === costId);
}

/** 包含某条成本记录的单据 id；未找到返回 null。 */
export function costRecordIdForCost(records: RecordItem[], costs: CostItem[], costId: string | null) {
  if (!costId) return null;
  const cost = costs.find((item) => item.id === costId);
  if (!cost) return null;
  const record = records.find((item) => item.docId === cost.docId);
  return record ? record.id : null;
}
