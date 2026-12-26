export function dailyExpenseRevision(expense) {
  // 票 36：accountName 是读路径派生的展示值（见 server/access.mjs），不属于费用本身，不参与修订比对。
  const payments = (expense.paymentRecords || []).map(payment => {
    if (!payment || typeof payment !== 'object') return payment;
    const { accountName, ...rest } = payment;
    return rest;
  });
  return JSON.stringify([expense.docId, expense.recordDate, expense.expenseType, expense.reimburser, expense.amount, expense.note || '',
    (expense.attachments || []).map(file => [file.id, file.name, file.url]), payments]);
}
