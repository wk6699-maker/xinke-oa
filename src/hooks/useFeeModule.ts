/**
 * 费用单据列表：按客户过滤未撤销单据、支持关键词过滤，并按回款累计算出已付金额。
 */
import { useMemo } from "react";
import type { PaymentItem, RecordItem } from "../types/domain";
export function useFeeModule(records: RecordItem[], payments: PaymentItem[], clientId?: string, search = "") {
  const entries = useMemo(() => records.filter((record) => record.clientId === clientId && !record.reversed), [records, clientId]);
  const filtered = useMemo(() => { const keyword = search.trim().toLocaleLowerCase(); if (!keyword) return entries; return entries.filter((record) => [record.employee, record.feeType, record.docId, record.projectName, record.note].some((value) => String(value || "").toLocaleLowerCase().includes(keyword))); }, [entries, search]);
  const paidFor = (record: RecordItem) => record.paid + payments.filter((payment) => payment.docId === record.docId).reduce((sum, payment) => sum + payment.amount, 0);
  return { entries, filtered, paidFor };
}
