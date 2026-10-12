import type { Dispatch, SetStateAction } from "react";
import type { CostItem, PaymentItem, RecordItem } from "../types/domain";

export function useFeeOperations({ setRecords, setPayments, setCosts }: {
  setRecords: Dispatch<SetStateAction<RecordItem[]>>;
  setPayments: Dispatch<SetStateAction<PaymentItem[]>>;
  setCosts: Dispatch<SetStateAction<CostItem[]>>;
}) {
  const addRecord = (record: RecordItem) => setRecords((current) => [record, ...current]);
  const updateRecord = (id: string, changes: Partial<RecordItem>) =>
    setRecords((current) => current.map((record) => record.id === id ? { ...record, ...changes } : record));
  const removeRecordAndRelated = (id: string, docId?: string) => {
    setRecords((current) => current.filter((record) => record.id !== id));
    if (docId) {
      setCosts((current) => current.filter((cost) => cost.docId !== docId));
      setPayments((current) => current.filter((payment) => payment.docId !== docId));
    }
  };
  return { addRecord, updateRecord, removeRecordAndRelated };
}
