import type { Attachment } from './domain';

export type CustomerReceiptCommand = {
  operationId: string;
  reviewVersion?: number;
  payment: {
    id: string;
    clientId: string;
    docId: string;
    paymentDate: string;
    expectedPaymentDate?: string;
    method: string;
    amount: number;
    note: string;
    attachments: Attachment[];
  };
  funds: { version: number; splits: { accountId: string; amountMinor: number }[] };
};
