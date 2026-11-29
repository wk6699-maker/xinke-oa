export function dailyExpenseRevision(expense) {
  return JSON.stringify([expense.docId, expense.recordDate, expense.expenseType, expense.reimburser, expense.amount, expense.note || '',
    (expense.attachments || []).map(file => [file.id, file.name, file.url]), expense.paymentRecords || []]);
}
