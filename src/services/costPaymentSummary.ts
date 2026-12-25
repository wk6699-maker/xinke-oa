/**
 * 成本付款汇总：库存结算成本视为已付，按分累计总额、已付、未付与未知金额。
 */
import type { CostItem } from '../types/domain';
type PaymentCost = Pick<CostItem, 'amount' | 'paymentStatus' | 'paymentRecords' | 'sourceId' | 'costType'>;

// Inventory costs are settled for customer reporting, not supplier cash payments.
export const isInventorySettledCost = (cost: PaymentCost) => !!cost.sourceId
  && ['商品出库', '商品退货', '商品退货撤销'].includes(cost.costType || '');

export const costPaymentStatus = (cost: PaymentCost) => isInventorySettledCost(cost) ? 'paid' : cost.paymentStatus;

export const costPaidAmount = (cost: PaymentCost) => isInventorySettledCost(cost) ? cost.amount : cost.paymentRecords?.length
  ? cost.paymentRecords.reduce((sum, record) => sum + Math.round(record.amount * 100), 0) / 100
  : cost.paymentStatus === 'paid' ? cost.amount : 0;

export const costRemainingAmount = (cost: PaymentCost) => Math.max(0, Math.round((cost.amount - costPaidAmount(cost)) * 100) / 100);

/**
 * 票 31：该成本是否有已入账的付款记录。有已入账付款的成本不能直接删除，
 * 必须先在付款记录里删除那笔付款（作废资金分录）再删成本。
 */
export const costHasPostedPayment = (cost: Pick<CostItem, 'paymentRecords'> | null | undefined) =>
  Boolean(cost?.paymentRecords?.some(payment => payment.paymentReview?.status === 'verified'));

export function costPaymentSummary(costs: CostItem[]) {
  const cents = costs.reduce((sum, cost) => ({
    total: sum.total + Math.round(cost.amount * 100),
    paid: sum.paid + Math.round(costPaidAmount(cost) * 100),
    unpaid: sum.unpaid + (costPaymentStatus(cost) === 'unpaid' ? Math.round(costRemainingAmount(cost) * 100) : 0),
    unknown: sum.unknown + (!costPaymentStatus(cost) ? Math.round(cost.amount * 100) : 0),
  }), { total: 0, paid: 0, unpaid: 0, unknown: 0 });
  return { total: cents.total / 100, paid: cents.paid / 100, unpaid: cents.unpaid / 100, unknown: cents.unknown / 100 };
}
