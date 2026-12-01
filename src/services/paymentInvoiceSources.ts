/**
 * 回款开票来源：筛出同客户同单据、未拆分且未冲销的费用明细。
 */
import type { PaymentItem, RecordItem } from '../types/domain';

export function paymentInvoiceSources(records: RecordItem[], payment: Pick<PaymentItem, 'clientId' | 'docId'>) {
  return records.filter(record => record.clientId === payment.clientId
    && record.docId === payment.docId && !record.sourceLineId && !record.reversed);
}
