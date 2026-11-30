// 借款还款域的前端命令封装（#01 名册、#02 记录）。
// 命令走 POST /api/borrowing/commands，幂等键由前端生成，资金版本由读取接口一起返回。

import type { Borrower } from "../types/domain";

type ApiFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type BorrowerList = { borrowers: Borrower[]; version: number };
export type BorrowingAccount = { id: string; name: string; kind?: string; enabled: boolean; openingDate: string };
export type BorrowingRecordType = "借出" | "收回" | "借入" | "归还";
export type BorrowingRecordStatus = "pending" | "verified" | "rejected";
export type BorrowingAttachment = { id: string; name: string; url: string };
export type BorrowingRecord = {
  id: string;
  recordNumber: string;
  type: BorrowingRecordType;
  borrowerId: string;
  borrowerName?: string;
  borrowerCardLast4?: string;
  borrowerBank?: string;
  amountMinor: number;
  accountId: string;
  occurredOn: string;
  externalDocNumber: string;
  note: string;
  attachments: BorrowingAttachment[];
  status: BorrowingRecordStatus;
  version: number;
  reviewVersion: number;
};
export type BorrowingRecordsList = {
  records: BorrowingRecord[];
  borrowers: Borrower[];
  accounts: BorrowingAccount[];
  today: string;
  version: number;
};
export type BorrowingOptions = { borrowers: Borrower[]; accounts: BorrowingAccount[]; today: string; version: number };
export type SaveBorrowingRecordInput = {
  version: number;
  id?: string;
  recordVersion?: number;
  data: {
    type: BorrowingRecordType;
    borrowerId: string;
    amountMinor: number;
    accountId: string;
    occurredOn: string;
    externalDocNumber: string;
    note: string;
    attachments: BorrowingAttachment[];
  };
};
export type SaveBorrowingRecordResult = { version: number; record: BorrowingRecord };
export type SaveBorrowerInput = {
  version: number;
  id?: string;
  borrowerVersion?: number;
  name: string;
  cardLast4: string;
  bank: string;
  status: "启用" | "停用";
};
export type SaveBorrowerResult = { version: number; borrower: Borrower };
export type RemoveBorrowerInput = { version: number; borrowerId: string; borrowerVersion: number };
export type RemoveBorrowerResult = { version: number; action: "disabled" | "deleted"; borrower: Borrower };

async function readJson(response: Response): Promise<unknown> {
  const data = await response.json().catch(() => ({ error: "请求失败" }));
  if (!response.ok) {
    const message = typeof (data as { error?: unknown })?.error === "string" ? (data as { error: string }).error : "请求失败";
    throw new Error(message);
  }
  return data;
}

export async function fetchBorrowers(apiFetch: ApiFetch): Promise<BorrowerList> {
  const data = (await readJson(await apiFetch("/api/borrowing/borrowers"))) as Partial<BorrowerList> | null;
  return {
    borrowers: Array.isArray(data?.borrowers) ? data.borrowers : [],
    version: typeof data?.version === "number" ? data.version : 0,
  };
}

let operationSequence = 0;

export function borrowingOperationId(): string {
  operationSequence += 1;
  return `borrowing-${Date.now()}-${operationSequence}-${Math.random().toString(36).slice(2, 8)}`;
}

async function command<T>(apiFetch: ApiFetch, body: Record<string, unknown>): Promise<T> {
  const data = (await readJson(
    await apiFetch("/api/borrowing/commands", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  )) as { result?: T } | null;
  if (!data || typeof data.result !== "object" || data.result === null) throw new Error("服务端响应不正确");
  return data.result;
}

export function saveBorrowerCommand(apiFetch: ApiFetch, input: SaveBorrowerInput): Promise<SaveBorrowerResult> {
  const data: Record<string, unknown> = {
    name: input.name,
    cardLast4: input.cardLast4,
    bank: input.bank,
    status: input.status,
  };
  if (input.id) {
    data.id = input.id;
    data.version = input.borrowerVersion;
  }
  return command<SaveBorrowerResult>(apiFetch, {
    type: "borrowing.borrower.save",
    operationId: borrowingOperationId(),
    version: input.version,
    data,
  });
}

export function removeBorrowerCommand(apiFetch: ApiFetch, input: RemoveBorrowerInput): Promise<RemoveBorrowerResult> {
  return command<RemoveBorrowerResult>(apiFetch, {
    type: "borrowing.borrower.remove",
    operationId: borrowingOperationId(),
    version: input.version,
    borrowerId: input.borrowerId,
    borrowerVersion: input.borrowerVersion,
  });
}

export async function fetchBorrowingRecords(apiFetch: ApiFetch): Promise<BorrowingRecordsList> {
  const data = (await readJson(await apiFetch("/api/borrowing/records"))) as Partial<BorrowingRecordsList> | null;
  return {
    records: Array.isArray(data?.records) ? data.records : [],
    borrowers: Array.isArray(data?.borrowers) ? data.borrowers : [],
    accounts: Array.isArray(data?.accounts) ? data.accounts : [],
    today: typeof data?.today === "string" ? data.today : "",
    version: typeof data?.version === "number" ? data.version : 0,
  };
}

export async function fetchBorrowingOptions(apiFetch: ApiFetch): Promise<BorrowingOptions> {
  const data = (await readJson(await apiFetch("/api/borrowing/options"))) as Partial<BorrowingOptions> | null;
  return {
    borrowers: Array.isArray(data?.borrowers) ? data.borrowers : [],
    accounts: Array.isArray(data?.accounts) ? data.accounts : [],
    today: typeof data?.today === "string" ? data.today : "",
    version: typeof data?.version === "number" ? data.version : 0,
  };
}

export function saveRecordCommand(apiFetch: ApiFetch, input: SaveBorrowingRecordInput): Promise<SaveBorrowingRecordResult> {
  const data: Record<string, unknown> = { ...input.data };
  if (input.id) {
    data.id = input.id;
    data.version = input.recordVersion;
  }
  return command<SaveBorrowingRecordResult>(apiFetch, {
    type: "borrowing.record.save",
    operationId: borrowingOperationId(),
    version: input.version,
    data,
  });
}

export type RemoveBorrowingRecordInput = { version: number; recordId: string; recordVersion: number };
export type RemoveBorrowingRecordResult = { version: number; recordId: string };

export function removeRecordCommand(apiFetch: ApiFetch, input: RemoveBorrowingRecordInput): Promise<RemoveBorrowingRecordResult> {
  return command<RemoveBorrowingRecordResult>(apiFetch, {
    type: "borrowing.record.delete",
    operationId: borrowingOperationId(),
    version: input.version,
    recordId: input.recordId,
    recordVersion: input.recordVersion,
  });
}
