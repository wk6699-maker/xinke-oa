/**
 * 客户成本付款命令：记录付款的成本单据、日期、附件与资金账户拆分，并带幂等 operationId、期望版本与编辑/删除动作。
 */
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
