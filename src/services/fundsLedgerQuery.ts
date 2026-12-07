/**
 * 资金流水查询：按账户、类型、往来方、金额与来源等关键字过滤，并按日期升降序排序。
 */
import type { FundsSource } from '../types/funds';
import { fundsMinorToDecimal } from './fundsMoney';

export const fundsLedgerKinds: Record<string, string> = {
  income: '实际收入', expense: '实际支出', transferIn: '内部转入',
  transferOut: '内部转出', reversal: '冲销',
};

type SearchableEntry = {
  accountName?: string;
  occurredOn: string;
  kind: string;
  counterpartyName?: string;
  note?: string;
  category: string | null;
  amountMinor: number;
  source?: FundsSource;
};

export function queryFundsLedger<T extends SearchableEntry>(
  entries: readonly T[],
  { query, accountName, dateOrder }: { query: string; accountName: string; dateOrder: 'asc' | 'desc' },
): T[] {
  const search = query.trim().toLowerCase();
  return entries.filter(entry => !search || [
    entry.accountName || accountName, entry.occurredOn, fundsLedgerKinds[entry.kind],
    entry.counterpartyName, entry.note,
    entry.category === 'transferFee' ? '转账手续费' : entry.category,
    fundsMinorToDecimal(entry.amountMinor), entry.source?.label, entry.source?.id,
    ...(entry.source?.records.flatMap(record => [
      record.sourceNumber, record.documentId, record.inventoryDocumentId, record.id, record.paymentId,
    ]) || []),
  ].some(value => value?.toLowerCase().includes(search))).sort((left, right) => {
    // Undated records stay last in either direction; equal dates keep server order.
    if (!left.occurredOn) return right.occurredOn ? 1 : 0;
    if (!right.occurredOn) return -1;
    const comparison = left.occurredOn.localeCompare(right.occurredOn);
    return dateOrder === 'asc' ? comparison : -comparison;
  });
}
