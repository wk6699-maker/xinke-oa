import { serializeCsv } from './csvExport';
import type { DailyExpense } from '../types/domain';

export function dailyExpenseCsv(expenses: DailyExpense[]) {
  const rows = [
    ['费用单据ID', '时间', '费用类型', '报销人', '成本费用（元）', '附件', '备注', '操作员'],
    ...expenses.map(expense => [expense.docId, expense.recordDate, expense.expenseType, expense.reimburser, expense.amount.toFixed(2),
      expense.attachments?.map(file => file.name).join('；') || '-', expense.note || '-', expense.operatorName || expense.operatorId || '未记录']),
  ];
  return serializeCsv(rows);
}
