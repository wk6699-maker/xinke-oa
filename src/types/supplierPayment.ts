/**
 * 供应商付款命令：付款明细与资金账户拆分，带幂等 operationId。
 */
import type { InventoryAttachment } from './inventory';

export type SupplierPaymentCommand = {
  type: 'supplierPayment.add' | 'supplierPayment.edit';
  operationId: string;
  data: {
    id: string;
    version: number;
    amount: string;
    date: string;
    method: string;
    note: string;
    attachments: InventoryAttachment[];
    paymentId?: string;
    expectedUpdatedAt?: string;
    accountId?: string;
  };
  funds: { version: number; splits: { accountId: string; amountMinor: number }[] };
};
