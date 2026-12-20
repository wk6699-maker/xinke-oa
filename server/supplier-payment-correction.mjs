// 票 06：已确认采购单的付款记录可以修改与删除，付款汇总按新旧差额重算。
// 资金分录的作废与补记由资金入口（inventory-funds-command.mjs）负责，这里只改业务记录。
export function editSupplierPayment(inventory, userId, data, helpers) {
  const { findDocument, scaled, paymentAttachments, supplierOffsetCents, text, validDate } = helpers;
  const document = findDocument(inventory, data, 'confirmed');
  if (document.kind !== 'purchase') throw new Error('只能编辑已确认采购单的付款');
  const payment = document.supplierPayments?.find(item => item.id === data.paymentId);
  if (!payment) throw new Error('付款记录不存在');
  if (data.expectedUpdatedAt !== (payment.updatedAt || payment.createdAt)) throw new Error('付款记录已变更，请刷新后重试');
  const amount = scaled(data.amount, 2, '本次付款金额');
  const previous = scaled(payment.amount, 2);
  const payable = document.lines.reduce((sum, line) => sum + line.amount, 0);
  const before = document.supplierPaidAmount === undefined
    ? document.lines.reduce((sum, line) => sum + ((line.supplierPaymentStatus ?? document.supplierPaymentStatus) === 'paid' ? line.amount : 0), 0)
    : scaled(document.supplierPaidAmount, 2);
  if (!amount || before - previous + amount + supplierOffsetCents(document) > payable) throw new Error('付款金额必须大于零且不能超过未付款金额');
  if (!validDate(data.date)) throw new Error('付款日期不正确');
  const attachments = paymentAttachments(data.attachments);
  Object.assign(payment, {
    amount: amount / 100, date: data.date, method: text(data.method, '付款方式'),
    note: String(data.note || ''), attachments, updatedBy: userId, updatedAt: new Date().toISOString(),
  });
  document.supplierPaidAmount = (before - previous + amount) / 100;
  document.version++;
  return document;
}

export function deleteSupplierPayment(inventory, data, helpers) {
  const { findDocument, scaled } = helpers;
  const document = findDocument(inventory, data, 'confirmed');
  if (document.kind !== 'purchase') throw new Error('只能删除已确认采购单的付款记录');
  const payment = document.supplierPayments?.find(item => item.id === data.paymentId);
  if (!payment) throw new Error('付款记录不存在');
  const amount = scaled(payment.amount, 2);
  if (document.supplierPaidAmount === undefined || amount > scaled(document.supplierPaidAmount, 2)) throw new Error('付款汇总异常，请先核实');
  document.supplierPaidAmount = (scaled(document.supplierPaidAmount, 2) - amount) / 100;
  document.supplierPayments = document.supplierPayments.filter(item => item.id !== payment.id);
  document.version++;
  return document;
}
