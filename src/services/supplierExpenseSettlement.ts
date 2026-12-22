/**
 * 供应商费用单据（手工成本）并入上下游付款管理：供应商档案匹配与金额口径。
 */
import type { InventoryData, SupplierExpense } from '../types/inventory';
import { costPaidAmount, costPaymentStatus, costRemainingAmount } from './costPaymentSummary';

export const unmatchedSupplierLabel = '未匹配供应商';

export type SupplierExpenseAmounts = { total: number; paid: number; offset: number; remaining: number };

export type SupplierSettlementAmounts = { total: number; paid?: number; offset: number; remaining?: number };

/** 手工成本按供应商文本精确匹配同名档案；匹配不上返回空 supplierId，不自动新建档案。 */
export function matchSupplierExpense(expense: Pick<SupplierExpense, 'supplier'>, suppliers: InventoryData['suppliers']): { supplierId: string; label: string } {
  const text = (expense.supplier || '').trim();
  const matched = text ? suppliers.find(item => item.name.trim() === text) : undefined;
  if (matched) return { supplierId: matched.id, label: matched.name };
  return { supplierId: '', label: text ? `${text}（${unmatchedSupplierLabel}）` : unmatchedSupplierLabel };
}

/** 手工成本没有采购退货冲抵（恒为 0）；已付款与未付款沿用客户成本的付款记录口径。 */
export function supplierExpenseAmounts(expense: Pick<SupplierExpense, 'amount' | 'paymentStatus' | 'paymentRecords'>): SupplierExpenseAmounts {
  const paid = costPaidAmount(expense);
  return { total: expense.amount, paid, offset: 0, remaining: costRemainingAmount(expense) };
}

/** 手工成本行是否显示「登记成本付款」：有登记权限、未付清、还有未付款金额且供应商不为空。 */
export function canRegisterSupplierExpensePayment(expense: Pick<SupplierExpense, 'amount' | 'paymentStatus' | 'paymentRecords' | 'supplier'>, canCreate: boolean): boolean {
  if (!canCreate) return false;
  return costPaymentStatus(expense) === 'unpaid' && supplierExpenseAmounts(expense).remaining > 0 && Boolean(expense.supplier?.trim());
}

/** 手工成本行是否显示「查看记录」：已付清（不再显示登记入口）且已有已付款金额。 */
export function canViewSupplierExpensePaymentRecords(expense: Pick<SupplierExpense, 'amount' | 'paymentStatus' | 'paymentRecords' | 'supplier'>, canCreate: boolean): boolean {
  if (canRegisterSupplierExpensePayment(expense, canCreate)) return false;
  return costPaymentStatus(expense) === 'paid' && supplierExpenseAmounts(expense).paid > 0;
}

const cellMoney = (value?: number) => value === undefined ? '' : value.toFixed(2);

/** 上下游付款管理表列顺序：供应商、费用类型、费用单据、应付、已付款、退货冲抵、未付款。 */
export function purchaseSettlementCells(supplierName: string, number: string, amounts: SupplierSettlementAmounts): string[] {
  return [supplierName, '—', number, cellMoney(amounts.total), cellMoney(amounts.paid), cellMoney(amounts.offset), cellMoney(amounts.remaining)];
}

/** 手工成本行的单元格：费用单据列显示供应商费用单据号，费用类型为空显示「—」。 */
export function supplierExpenseSettlementCells(supplierLabel: string, costType: string | undefined, number: string, amounts: SupplierSettlementAmounts): string[] {
  return [supplierLabel, costType || '—', number, cellMoney(amounts.total), cellMoney(amounts.paid), cellMoney(amounts.offset), cellMoney(amounts.remaining)];
}
