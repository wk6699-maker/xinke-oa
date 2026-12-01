/**
 * 费用单据的增改删命令：写入时附带操作者快照，删除单据时级联清理同单据的成本与回款。
 */
import type { Dispatch, SetStateAction } from "react";
import type { CostItem, PaymentItem, RecordItem } from "../types/domain";

export function useFeeOperations({ setRecords, setPayments, setCosts, actor }: {
  actor?: { id: string; name?: string; username: string } | null;
  setRecords: Dispatch<SetStateAction<RecordItem[]>>;
  setPayments: Dispatch<SetStateAction<PaymentItem[]>>;
  setCosts: Dispatch<SetStateAction<CostItem[]>>;
}) {
  const operator = () => actor ? {
    operatorId: actor.id,
    operatorName: actor.name || actor.username || actor.id,
    operatorUpdatedAt: new Date().toISOString(),
  } : {};
  const addRecord = (record: RecordItem) => {
    const entry = { ...record, ...operator() };
    setRecords((current) => [entry, ...current]);
  };
  const updateRecord = (id: string, changes: Partial<RecordItem>) =>
    setRecords((current) => current.map((record) => record.id === id ? { ...record, ...changes, ...operator() } : record));
  const removeRecordAndRelated = (id: string, docId?: string) => {
    setRecords((current) => current.filter((record) => record.id !== id));
    if (docId) {
      setCosts((current) => current.filter((cost) => cost.docId !== docId));
      setPayments((current) => current.filter((payment) => payment.docId !== docId));
    }
  };
  return { addRecord, updateRecord, removeRecordAndRelated };
}
