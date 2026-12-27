import { expect, it } from 'vitest';
import { sortInvoiceLedgerRows } from '../../src/services/invoiceLedgerSort';

type Row = { id: string; date?: string };

it('发票台账按日期默认由近到远，同日保持原顺序，没有日期的排在最后', () => {
  const rows: Row[] = [{ id: 'a', date: '2026-11-15' }, { id: 'b', date: '2026-12-10' }, { id: 'c', date: '2026-09-05' }, { id: 'd', date: '2026-11-15' }, { id: 'e', date: '' }, { id: 'f' }];
  expect(sortInvoiceLedgerRows(rows, row => row.date, 'desc').map(row => row.id)).toEqual(['b', 'a', 'd', 'c', 'e', 'f']);
  expect(sortInvoiceLedgerRows(rows, row => row.date, 'asc').map(row => row.id)).toEqual(['c', 'a', 'd', 'b', 'e', 'f']);
  expect(rows.map(row => row.id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
});

it('日期前后带空白的行按去空白后的日期比较', () => {
  const rows: Row[] = [{ id: 'a', date: ' 2026-11-15 ' }, { id: 'b', date: '2026-12-10' }];
  expect(sortInvoiceLedgerRows(rows, row => row.date, 'desc').map(row => row.id)).toEqual(['b', 'a']);
});
