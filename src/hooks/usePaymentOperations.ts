/**
 * 回款的登记与删除：更新回款集合，并同步费用单据上的已付信息。
 */
import type { Dispatch, SetStateAction } from "react";
import type { PaymentItem, RecordItem } from "../types/domain";
import { syncCompletedPaymentInfo, upsertPaymentItems } from '../services/paymentChanges';

export function usePaymentOperations({ setRecords, setPayments }: {
  setRecords: Dispatch<SetStateAction<RecordItem[]>>;
  setPayments: Dispatch<SetStateAction<PaymentItem[]>>;
}) {
  const upsertPayment = (payment: PaymentItem, editingId?: string | null, currentPayments: PaymentItem[] = []) => {
    const nextPayments = editingId
      ? currentPayments.map((item) => item.id === editingId ? { ...item, ...payment } : item)
      : upsertPaymentItems(currentPayments, payment);
    setRecords((records) => syncCompletedPaymentInfo(nextPayments, records));
    setPayments(nextPayments);
  };
  const removePayment = (id: string, currentPayments: PaymentItem[] = []) => {
    const nextPayments = currentPayments.filter((payment) => payment.id !== id);
    setRecords((records) => syncCompletedPaymentInfo(nextPayments, records));
    setPayments(nextPayments);
  };
  return { upsertPayment, removePayment };
}
