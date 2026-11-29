import { describe, expect, it } from 'vitest';
import { filterDailyExpenses } from '../../src/hooks/useDailyExpenseModule';
import { dailyExpenseCsv } from '../../src/services/dailyExpenseExport';
import type { DailyExpense } from '../../src/types/domain';

const entries: DailyExpense[] = [
  { id: 'a', docId: '202611260001', recordDate: '2026-11-26', expenseType: 'Office', reimburser: 'Alice', amount: 25, note: 'Paper' },
  { id: 'b', docId: '202611250001', recordDate: '2026-11-25', expenseType: 'Travel', reimburser: 'Bob', amount: 50, note: 'Taxi' },
  { id: 'c', docId: '202610260001', recordDate: '2026-10-26', expenseType: 'Office', reimburser: 'Alice', amount: 75, note: 'Paper' },
];
describe('daily expense filters and export', () => {
  it('combines inclusive date range, type, person and case-insensitive keyword', () => {
    expect(filterDailyExpenses(entries, 'PAPER', true, { startDate: '2026-11-26', endDate: '2026-11-26', expenseType: 'Office', reimburser: 'Alice' })).toEqual([entries[0]]);
    expect(filterDailyExpenses(entries, '202611250001')).toEqual([entries[1]]);
    expect(filterDailyExpenses(entries, '', true, { startDate: '', endDate: '', expenseType: 'Travel', reimburser: 'Alice' })).toEqual([]);
  });
  it('clearing filters restores all months and sorting leaves input untouched', () => {
    expect(filterDailyExpenses(entries, '', false).map(item => item.id)).toEqual(['c', 'b', 'a']);
    expect(entries.map(item => item.id)).toEqual(['a', 'b', 'c']);
  });
  it('exports all supplied rows with BOM, amounts and safely quoted cells', () => {
    const csv = dailyExpenseCsv([{ ...entries[0], note: '=SUM(1,2)"\nnext' }, ...entries.slice(1)]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"25.00"');
    expect(csv).toContain('"\'=SUM(1,2)""\nnext"');
    for (const item of entries) expect(csv).toContain(item.docId);
  });
});
