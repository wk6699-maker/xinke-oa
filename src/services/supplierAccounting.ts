/**
 * 上下游往来：汇总已确认采购的应付/已付/未付与退货的应收/已收/未收及双方冲抵额。
 */
import { purchaseSettlement, supplierOffsetAmount, supplierReturnRemaining } from './purchaseSettlement';
import { supplierExpenseAmounts } from './supplierExpenseSettlement';
import type { InventoryDocument, SupplierExpense } from '../types/inventory';

export function supplierAccounting(documents: InventoryDocument[], expenses: SupplierExpense[] = []) {
  let payable = 0, paid = 0, unpaid = 0, refundable = 0, received = 0, unreceived = 0;
  let purchases = 0, returns = 0, unknownPayments = 0, purchaseOffsets = 0, returnOffsets = 0, expenseCount = 0;
  for (const document of documents) {
    if (document.status !== 'confirmed') continue;
    const purchase = purchaseSettlement(document);
    if (purchase) {
      purchases++;
      purchaseOffsets += Math.round(supplierOffsetAmount(document) * 100);
      payable += Math.round(purchase.payable * 100);
      if (purchase.paid === undefined || purchase.debt === undefined) unknownPayments++;
      else {
        paid += Math.round(purchase.paid * 100);
        unpaid += Math.round(purchase.debt * 100);
      }
    } else if (document.kind === 'supplierReturn') {
      returns++;
      const amount = Math.round((document.receivable || 0) * 100);
      const arrived = Math.round((document.received || 0) * 100);
      refundable += amount;
      received += arrived;
      unreceived += Math.round(supplierReturnRemaining(document) * 100);
      returnOffsets += Math.round(supplierOffsetAmount(document) * 100);
    }
  }
  // 手工成本（上下游费用单据）与采购单合并计入应付/已付/未付；没有采购退货，冲抵恒为 0。
  for (const expense of expenses) {
    expenseCount++;
    const amounts = supplierExpenseAmounts(expense);
    payable += Math.round(amounts.total * 100);
    paid += Math.round(amounts.paid * 100);
    unpaid += Math.round(amounts.remaining * 100);
  }
  return { purchases, returns, expenses: expenseCount, payable: payable / 100, paid: paid / 100, unpaid: unpaid / 100, refundable: refundable / 100, received: received / 100, unreceived: unreceived / 100, unknownPayments, purchaseOffsets: purchaseOffsets / 100, returnOffsets: returnOffsets / 100 };
}
