/**
 * 客户回款命令：回款明细（客户、单据、日期、方式、金额、附件）与资金账户拆分。
 */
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

/** 票 06：已入账回款的删除请求。 */
export type CustomerReceiptDeleteCommand = { operationId: string; action: 'delete'; paymentId: string };
