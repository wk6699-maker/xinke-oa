import { inventoryCommand, permits, paymentAttachments } from './inventory.mjs';
import { saveDailyExpenseForReview } from './daily-expense-payments.mjs';
import { changeSalePaymentAccount } from './inventory-sale-payment.mjs';
import { changePurchasePaymentAccount } from './inventory-purchase-payment.mjs';
import { fundsAccountState, requireFundsAccount } from './funds-accounts.mjs';
import { paySupplierWithFunds } from './supplier-payment-funds.mjs';
import { protectReconciledFundsHistory, activeFundsEvent } from './funds-history.mjs';
import { actualFundsTypes, actualFundsOperation, inventoryActualFunds } from './inventory-actual-funds.mjs';

// The HTTP boundary persists the business candidate and ledger in one CAS.
export function inventoryFundsCommand(payload, userId, command) {
  if (!command || typeof command !== 'object' || Array.isArray(command) || typeof command.type !== 'string') {
    throw new Error('库存请求不正确');
  }
  if (command.type === 'dailyExpense.pay' && !payload.inventory?.financeWorkflow?.enabled && !command.funds) throw new Error('请选择实际付款资金账户');
  if (command.type === 'approval.pay' && payload.inventory?.financeApprovals?.some(item => item.id === command.data?.id && item.type === 'dailyExpense.pay') && !command.funds) throw new Error('请选择实际付款资金账户');
  if (Object.hasOwn(command, 'funds') && command.type !== 'supplierPayment.add' && !actualFundsTypes.includes(command.type)) {
    throw new Error('此操作尚不支持资金分配，请勿提交资金字段');
  }
  if (actualFundsTypes.includes(command.type) && actualFundsOperation(payload, command) && !command.funds) {
    throw new Error('已入账收付须使用原资金请求重试');
  }
  if (command.type === 'approval.pay' && !command.funds) {
    const approval = payload.inventory?.financeApprovals?.find(item => item.id === command.data?.id);
    if (approval?.type === 'supplierPayment.add' && payload.inventory.documents.find(document => document.id === approval.targetId)?.supplierPayments?.some(payment => payment.id === `approval-payment-${approval.id}` && payment.fundsSubmission)) throw new Error('已提交付款须使用原资金请求重试');
  }
  const sourceId = `purchase:${command.data?.id}:${command.operationId}`;
  const posted = Boolean(activeFundsEvent(payload, 'supplierPayment', sourceId));
  if (command.type === 'supplierPayment.add' && posted && !command.funds) {
    throw new Error('已入账付款须使用原资金请求重试');
  }
  if (command.type === 'supplierPayment.add' && !command.funds && payload.inventory?.documents?.find(document => document.id === command.data?.id)?.supplierPayments?.find(payment => payment.id === command.operationId)?.fundsSubmission) throw new Error('已提交付款须使用原资金请求重试');
  const executed = command.type === 'dailyExpense.save'
    ? saveDailyExpenseForReview(payload, userId, command, { permits, paymentAttachments, requireFundsAccount })
    : command.type === 'purchasePayment.account'
    ? changePurchasePaymentAccount(payload, userId, command)
    : command.type === 'salePayment.account'
    ? changeSalePaymentAccount(payload, userId, command)
    : command.type === 'supplierPayment.add' && Object.hasOwn(command, 'funds')
    ? paySupplierWithFunds(payload, userId, command)
    : actualFundsTypes.includes(command.type) && Object.hasOwn(command, 'funds')
      ? inventoryActualFunds(payload, userId, command)
      : inventoryCommand(payload, userId, command);
  if (['document.save', 'document.confirm'].includes(command.type) && !executed.replay && executed.result?.kind === 'purchase') {
    for (const line of executed.result.lines) {
      if (line.supplierPaymentStatus !== 'paid' || line.paymentAccountId === undefined) continue;
      if (!line.paymentAccountId) throw new Error('已支付商品请选择付款账户');
      const account = requireFundsAccount(executed.payload, userId, line.paymentAccountId, 'post');
      if ({ bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' }[account.kind] !== line.paymentMethod) throw new Error('付款账户与支付方式不一致');
    }
  }
  if (command.type === 'supplierRefund.save' && !command.funds || ['refund.save', 'refund.edit'].includes(command.type) && Object.hasOwn(command.data || {}, 'accountId') && !payload.inventory?.financeWorkflow?.enabled) {
    const account = requireFundsAccount(payload, userId, command.data.accountId, 'post');
    if ({ bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' }[account.kind] !== executed.result.method) throw new Error('退款账户与退款方式不一致');
    if (executed.result.date < account.openingDate) throw new Error('退款日期不能早于账户期初日期');
    if (!executed.replay) executed.result.accountId = account.id;
  }
  if (command.type === 'document.confirm' && !executed.replay) {
    const purchase = executed.result;
    if (purchase?.kind === 'purchase' && purchase.status === 'confirmed') {
      // Initial paid lines are payment evidence, not a second payment or a ledger posting.
      for (const line of purchase.lines) {
        if ((line.supplierPaymentStatus ?? purchase.supplierPaymentStatus) !== 'paid' || !line.paymentAccountId || !(line.amount > 0)) continue;
        purchase.supplierPayments ||= [];
        purchase.supplierPayments.push({ id: `initial:${line.id}`, sourceLineId: line.id, accountId: line.paymentAccountId, amount: line.amount / 100, date: purchase.date, method: line.paymentMethod, note: purchase.note || '', attachments: [], createdBy: userId, createdAt: purchase.confirmedAt });
      }
      if (purchase.supplierPayments?.length && purchase.lines.every(line => ['paid', 'onAccount'].includes(line.supplierPaymentStatus ?? purchase.supplierPaymentStatus))) {
        purchase.supplierPaidAmount = purchase.lines.reduce((sum, line) => sum + ((line.supplierPaymentStatus ?? purchase.supplierPaymentStatus) === 'paid' ? line.amount : 0), 0) / 100;
      }
    }
    const previous = new Set((payload.payments || []).map(payment => payment.id));
    for (const payment of executed.payload.payments || []) {
      if (previous.has(payment.id)) continue;
      const document = executed.payload.inventory.documents.find(item => item.id === payment.sourceId && item.kind === 'dispatch' && item.mode === 'sale');
      const line = document?.lines.find(item => item.id === payment.sourceLineId);
      // Legacy receipts without an explicit account remain visible but cannot post.
      if (!line?.paymentAccountId) continue;
      const account = requireFundsAccount(executed.payload, userId, line.paymentAccountId, 'post');
      if ({ bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' }[account.kind] !== payment.method) throw new Error('收款账户与支付方式不一致');
      executed.payload.funds = structuredClone(fundsAccountState(executed.payload));
      const funds = executed.payload.funds;
      const at = document.confirmedAt;
      funds.receiptReviews = { ...funds.receiptReviews, [payment.id]: { status: 'pending', version: 1, accountId: account.id, submittedBy: userId, submittedAt: at, history: [{ action: 'submitted', actorId: userId, at }] } };
      funds.version++;
    }
  }
  protectReconciledFundsHistory(payload, executed.payload);
  return executed;
}
