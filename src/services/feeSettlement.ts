import type { CostItem, PaymentItem, RecordItem } from "../types/domain";

type Fee = Pick<RecordItem, "docId" | "clientId" | "fee" | "paid">;
type Payment = Pick<PaymentItem, "docId" | "clientId" | "amount">;
type Cost = Pick<CostItem, "docId" | "clientId" | "amount">;

export function calculateFeeSettlement(record: Fee, payments: readonly Payment[], costs: readonly Cost[] = []) {
  const belongsToFee = (item: Payment | Cost) => item.docId === record.docId && item.clientId === record.clientId;
  const received = record.paid + payments.filter(belongsToFee).reduce((sum, item) => sum + item.amount, 0);
  const cost = costs.filter(belongsToFee).reduce((sum, item) => sum + item.amount, 0);
  return {
    revenue: record.fee,
    received,
    cost,
    profit: record.fee - cost,
    arrears: Math.max(0, record.fee - received),
    refundable: Math.max(0, received - record.fee),
  };
}
