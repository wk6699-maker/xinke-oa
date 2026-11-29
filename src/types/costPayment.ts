import type { Attachment, CostItem } from './domain';

export type CostPaymentCommand = {
  operationId: string;
  costIds: string[];
  amount?: number;
  paymentDate: string;
  attachments: Attachment[];
  action?: 'edit' | 'delete';
  paymentId?: string;
  expectedUpdatedAt?: string;
  reviewVersion?: number;
  cost?: CostItem;
  expectedCost?: CostItem;
  funds?: { version: number; method: string; splits: { accountId: string; amountMinor: number }[] };
};
