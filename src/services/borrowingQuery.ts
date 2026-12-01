/**
 * 借款记录查询：按日期/状态/关键字筛选、按列排序，并对已核实记录做借出与借入汇总，纯函数。
 */
import type { Borrower } from "../types/domain";
import type { BorrowingAccount, BorrowingRecord, BorrowingRecordStatus } from "./borrowingApi";

export type BorrowingFilters = {
  start: string;
  end: string;
  status: BorrowingRecordStatus | "all";
  keyword: string;
};

export type BorrowingSortKey = "occurredOn" | "recordNumber" | "type" | "borrowerName" | "amountMinor" | "status";
export type SortDirection = "asc" | "desc";

export const emptyBorrowingFilters: BorrowingFilters = { start: "", end: "", status: "all", keyword: "" };
export const BORROWING_STATUS_LABELS: Record<BorrowingRecordStatus, string> = {
  pending: "待核实",
  verified: "已核实",
  rejected: "已驳回",
};

const statusLabel = (status: BorrowingRecordStatus) => BORROWING_STATUS_LABELS[status] || status;

export function filterBorrowingRecords(
  records: readonly BorrowingRecord[],
  filters: BorrowingFilters,
  borrowers: readonly Borrower[],
  accounts: readonly BorrowingAccount[],
): BorrowingRecord[] {
  const keyword = filters.keyword.trim().toLowerCase();
  return records.filter(record => {
    if (filters.start && record.occurredOn < filters.start) return false;
    if (filters.end && record.occurredOn > filters.end) return false;
    if (filters.status !== "all" && record.status !== filters.status) return false;
    if (!keyword) return true;
    const borrower = record.borrowerName || borrowers.find(item => item.id === record.borrowerId)?.name || "";
    const account = accounts.find(item => item.id === record.accountId)?.name || "";
    return [record.recordNumber, borrower, account, record.note, record.externalDocNumber]
      .some(value => String(value || "").toLowerCase().includes(keyword));
  });
}

export function sortBorrowingRecords(
  records: readonly BorrowingRecord[],
  key: BorrowingSortKey,
  direction: SortDirection,
): BorrowingRecord[] {
  const sign = direction === "asc" ? 1 : -1;
  return [...records].sort((left, right) => {
    if (key === "amountMinor") return (left.amountMinor - right.amountMinor) * sign;
    if (key === "borrowerName") return String(left.borrowerName || left.borrowerId || "").localeCompare(String(right.borrowerName || right.borrowerId || "")) * sign;
    return String(left[key] || "").localeCompare(String(right[key] || "")) * sign;
  });
}

export type BorrowingSummary = {
  lentOutMinor: number;
  lentBackMinor: number;
  lentOutstandingMinor: number;
  borrowedMinor: number;
  borrowedBackMinor: number;
  borrowedOutstandingMinor: number;
  pendingCount: number;
  verifiedCount: number;
};

/** 只统计已核实记录：借出未收回 = 借出 − 收回；借入未归还 = 借入 − 归还；两个方向分开累计，不互相抵消。 */
export function borrowingSummary(records: readonly BorrowingRecord[]): BorrowingSummary {
  const verified = records.filter(record => record.status === "verified");
  const total = (type: BorrowingRecord["type"]) =>
    verified.filter(record => record.type === type).reduce((sum, record) => sum + record.amountMinor, 0);
  const lentOutMinor = total("借出");
  const lentBackMinor = total("收回");
  const borrowedMinor = total("借入");
  const borrowedBackMinor = total("归还");
  return {
    lentOutMinor,
    lentBackMinor,
    lentOutstandingMinor: lentOutMinor - lentBackMinor,
    borrowedMinor,
    borrowedBackMinor,
    borrowedOutstandingMinor: borrowedMinor - borrowedBackMinor,
    pendingCount: records.filter(record => record.status === "pending").length,
    verifiedCount: verified.length,
  };
}

export function borrowingCsvRows(
  records: readonly BorrowingRecord[],
  borrowers: readonly Borrower[],
  accounts: readonly BorrowingAccount[],
): string[][] {
  const borrowerName = (id: string) => borrowers.find(item => item.id === id)?.name || "";
  const accountName = (id: string) => accounts.find(item => item.id === id)?.name || "";
  return [
    ["单据号", "类型", "借款人", "金额（元）", "资金账户", "发生日期", "核实状态", "外部单据号", "备注"],
    ...records.map(record => [
      record.recordNumber || "",
      record.type,
      borrowerName(record.borrowerId),
      (record.amountMinor / 100).toFixed(2),
      accountName(record.accountId),
      record.occurredOn,
      statusLabel(record.status),
      record.externalDocNumber || "",
      record.note || "",
    ]),
  ];
}

export function borrowingCsvFilename(date = new Date()): string {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `借款还款记录-${year}${month}${day}.csv`;
}

export const BORROWING_PAGE_SIZES = [20, 50, 100] as const;
