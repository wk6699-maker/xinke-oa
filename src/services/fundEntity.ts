/**
 * 单据实体的统一投影：借款记录与资金核实条目归一到同一个 `FundEntity` 形状。
 *
 * 两处页面此前各写各的「编号回退、状态文案、金额格式、对手方兜底」，
 * 同一张单据在不同页面会显示不同的编号或状态。这里把规则收成一处，
 * 页面只负责排版。
 */
import type { BorrowingRecord, BorrowingRecordStatus } from './borrowingApi';
import { displaySourceNumber, fundsIssueLabels, fundsSourceLabels } from './fundsHistoryPresentation';

export type FundEntityStatus = 'pending' | 'verified' | 'rejected';

export type FundEntity = {
  /** 稳定标识，用于列表 key 与行内操作。 */
  id: string;
  /** 展示用编号：单据号 / 记录号 / 来源编号，取不到时为"-"。 */
  number: string;
  occurredOn: string;
  amountMinor: number | null;
  counterparty: string;
  status: FundEntityStatus | null;
  statusLabel: string;
  sourceLabel: string;
  note: string;
  issues: readonly string[];
};

export const FUND_ENTITY_STATUS_LABELS: Record<FundEntityStatus, string> = {
  pending: '待补录',
  verified: '已核实',
  rejected: '已驳回',
};

export function fundEntityStatusLabel(status: FundEntityStatus | null | undefined): string {
  return status ? FUND_ENTITY_STATUS_LABELS[status] || status : '—';
}

/** 金额统一按元展示，缺金额时写明"待补录"而不是留空。 */
export function fundEntityAmountLabel(amountMinor: number | null): string {
  if (amountMinor === null) return '待补录';
  return (amountMinor / 100).toFixed(2);
}

export type EvidenceLike = {
  key: string;
  sourceType: string;
  sourceId: string;
  documentNumber?: string;
  recordNumber?: string | null;
  amountMinor: number | null;
  occurredOn: string | null;
  counterpartyName?: string;
  status?: FundEntityStatus;
  note?: string;
  issues: readonly string[];
};

export function evidenceToEntity(item: EvidenceLike): FundEntity {
  return {
    id: item.key,
    number: displaySourceNumber(item),
    occurredOn: item.occurredOn || '',
    amountMinor: item.amountMinor,
    counterparty: item.counterpartyName || '',
    status: item.status ?? null,
    statusLabel: fundEntityStatusLabel(item.status ?? null),
    sourceLabel: fundsSourceLabels[item.sourceType] || item.sourceType,
    note: item.note || '',
    issues: item.issues,
  };
}

const RECORD_STATUS: Record<BorrowingRecordStatus, FundEntityStatus> = {
  pending: 'pending',
  verified: 'verified',
  rejected: 'rejected',
};

export type BorrowingRecordLike = Pick<
  BorrowingRecord,
  'id' | 'recordNumber' | 'type' | 'borrowerName' | 'amountMinor' | 'occurredOn' | 'note' | 'status'
>;

export function borrowingRecordToEntity(record: BorrowingRecordLike): FundEntity {
  return {
    id: record.id,
    number: record.recordNumber || '-',
    occurredOn: record.occurredOn,
    amountMinor: record.amountMinor,
    counterparty: record.borrowerName || '',
    status: RECORD_STATUS[record.status] ?? null,
    // 票 04：借款登记保存即入账，列表与筛选、CSV 同口径叫「已入账」，不再显示「已核实」。
    statusLabel: record.status === 'verified' ? '已入账' : fundEntityStatusLabel(RECORD_STATUS[record.status] ?? null),
    sourceLabel: record.type,
    note: record.note || '',
    issues: [],
  };
}

/** 问题清单的统一文案：没有已知问题时落到"待补录"。 */
export function fundIssueText(problemList: readonly string[]): string {
  return problemList.map(issue => fundsIssueLabels[issue] || issue).join('；') || '待补录';
}

export type EvidenceStatusLike = {
  status?: FundEntityStatus;
  receiptReview?: { status?: string } | null;
  issues: readonly string[];
};

/**
 * 资金核实条目的状态文案：已核实 > 已驳回 > 待补录 > 问题清单。
 * 搜索、排序、导出、表格单元格都必须走这里，否则同一行在不同位置会显示不同状态。
 */
export function evidenceStatusText(item: EvidenceStatusLike): string {
  if (item.status === 'verified') return '已核实';
  if (item.receiptReview?.status === 'rejected') return '已驳回';
  if (item.receiptReview) return '待补录';
  return fundIssueText(item.issues);
}
