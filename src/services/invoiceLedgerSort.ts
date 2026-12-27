/**
 * 发票台账四个页签的日期排序：默认由近到远，同一日期保持原有先后，没有日期的排在最后。
 */
export type InvoiceLedgerDateOrder = 'asc' | 'desc';

export function sortInvoiceLedgerRows<T>(rows: readonly T[], dateOf: (row: T) => string | undefined, order: InvoiceLedgerDateOrder): T[] {
  const descending = order === 'desc';
  return rows
    .map((row, index) => ({ row, index, key: (dateOf(row) || '').trim() }))
    .sort((a, b) => {
      if (!a.key || !b.key) return a.key ? -1 : b.key ? 1 : a.index - b.index;
      const compared = a.key === b.key ? 0 : (descending ? -1 : 1) * a.key.localeCompare(b.key);
      return compared || a.index - b.index;
    })
    .map(({ row }) => row);
}
