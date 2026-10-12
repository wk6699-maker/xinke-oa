import type { Dispatch, SetStateAction } from "react";
import type { PaymentItem, RecordItem } from "../types/domain";

export function usePaymentOperations({ setRecords, setPayments }: {
  setRecords: Dispatch<SetStateAction<RecordItem[]>>;
  setPayments: Dispatch<SetStateAction<PaymentItem[]>>;
}) {
  const upsertPayment = (payment: PaymentItem, editingId?: string | null) => {
    setRecords((current) => current.map((record) => record.docId === payment.docId
      ? { ...record, paymentDate: payment.expectedPaymentDate || "" } : record));
    setPayments((current) => editingId
      ? current.map((item) => item.id === editingId ? { ...item, ...payment } : item)
      : [payment, ...current]);
  };
  const removePayment = (id: string) => setPayments((current) => current.filter((payment) => payment.id !== id));
  return { upsertPayment, removePayment };
}
