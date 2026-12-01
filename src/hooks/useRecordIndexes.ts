/**
 * 记录查找索引：客户 id 映射，以及按单据编号聚合的回款与成本分组。
 */
import { useMemo } from "react";
import type { Client, CostItem, PaymentItem } from "../types/domain";
export function useRecordIndexes(clients: Client[], payments: PaymentItem[], costs: CostItem[]) {
  const clientsById = useMemo(() => new Map(clients.map((client) => [client.id, client])), [clients]);
  const paymentsByDocId = useMemo(() => payments.reduce((map, payment) => { const rows = map.get(payment.docId) || []; rows.push(payment); map.set(payment.docId, rows); return map; }, new Map<string, PaymentItem[]>()), [payments]);
  const costsByDocId = useMemo(() => costs.reduce((map, cost) => { const rows = map.get(cost.docId) || []; rows.push(cost); map.set(cost.docId, rows); return map; }, new Map<string, CostItem[]>()), [costs]);
  return { clientsById, paymentsByDocId, costsByDocId };
}
