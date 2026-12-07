/**
 * 费用结算：按单据与客户归属汇总已收与成本，计算收入、利润、欠款与可退金额。
 */
import type { CostItem, PaymentItem, RecordItem } from "../types/domain";

type Fee = Pick<RecordItem, "docId" | "clientId" | "fee" | "paid">;
type Payment = Pick<PaymentItem, "docId" | "clientId" | "amount">;
type Cost = Pick<CostItem, "docId" | "clientId" | "amount">;

export function calculateCostProfit(revenue: number, cumulativeCost: number) {
  return revenue - cumulativeCost;
}

export function calculateCostDraftProfit(record: Fee | undefined, costs: readonly (Cost & { id: string })[], amount: number, editingId?: string) {
  if (!record) return 0;
  const unchangedCosts = costs.filter(cost => cost.id !== editingId);
  const settlement = calculateFeeSettlement(record, [], unchangedCosts);
  return calculateCostProfit(settlement.revenue, settlement.cost + amount);
}

export function calculateFeeSettlement(record: Fee, payments: readonly Payment[], costs: readonly Cost[] = []) {
  const belongsToFee = (item: Payment | Cost) => item.docId === record.docId && item.clientId === record.clientId;
  const received = record.paid + payments.filter(belongsToFee).reduce((sum, item) => sum + item.amount, 0);
  const cost = costs.filter(belongsToFee).reduce((sum, item) => sum + item.amount, 0);
  return {
    revenue: record.fee,
    received,
    cost,
    profit: calculateCostProfit(record.fee, cost),
    arrears: Math.max(0, record.fee - received),
    refundable: Math.max(0, received - record.fee),
  };
}
