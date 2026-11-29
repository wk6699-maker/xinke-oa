import type { InventoryAttachment } from './inventory';

export type SupplierPaymentCommand = {
  type: 'supplierPayment.add';
  operationId: string;
  data: {
    id: string;
    version: number;
    amount: string;
    date: string;
    method: string;
    note: string;
    attachments: InventoryAttachment[];
  };
  funds: { version: number; splits: { accountId: string; amountMinor: number }[] };
};
