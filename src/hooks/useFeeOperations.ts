/**
 * 费用单据的增改删命令：写入时附带操作者身份快照，删除单据时级联清理同单据的成本与回款。
 *
 * 只快照 `operatorId` / `operatorName`，**不盖 `operatorUpdatedAt`**：那是服务端所有权
 * 字段，由 `server/record-operators.mjs` 在落盘时权威赋值。客户端盖一次必然与服务端
 * 差几毫秒，两端永远不相等，而客户端本来就没有决定这个值的权力（票 #19）。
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
