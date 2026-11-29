import type { PaymentItem, RecordItem } from '../types/domain';

export function paymentInvoiceSources(records: RecordItem[], payment: Pick<PaymentItem, 'clientId' | 'docId'>) {
  return records.filter(record => record.clientId === payment.clientId
    && record.docId === payment.docId && !record.sourceLineId && !record.reversed);
}
