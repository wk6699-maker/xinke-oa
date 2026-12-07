/**
 * 回款变更：新增或更新回款条目、按到账情况回写费用收款方式，以及待保存回款的相等比对。
 */
import type { PaymentItem, RecordItem } from '../types/domain';

export function upsertPaymentItems(current: PaymentItem[], payment: PaymentItem) {
  return current.some(item => item.id === payment.id)
    ? current.map(item => item.id === payment.id ? { ...item, ...payment } : item)
    : [payment, ...current];
}

export function syncCompletedPaymentInfo(nextPayments: PaymentItem[], records: RecordItem[]) {
  return records.map(record => {
    const linked = nextPayments.filter(payment => payment.clientId === record.clientId && payment.docId === record.docId);
    if (record.paid + linked.reduce((sum, payment) => sum + payment.amount, 0) < record.fee) return record;
    const methods = [...new Set(linked.filter(payment => payment.amount > 0).map(payment => payment.method).filter(Boolean))];
    return methods.length ? { ...record, method: methods.length === 1 ? methods[0] : '多种方式', paymentDate: '' } : record;
  });
}

export function matchesPayment(actual: PaymentItem | undefined, expected: PaymentItem) {
  return !!actual && Object.entries(expected).every(([key, value]) =>
    JSON.stringify(actual[key as keyof PaymentItem]) === JSON.stringify(value));
}
