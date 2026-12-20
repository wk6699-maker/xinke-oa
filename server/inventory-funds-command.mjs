import { inventoryCommand, permits, paymentAttachments } from './inventory.mjs';
import { saveDailyExpenseForReview } from './daily-expense-payments.mjs';
import { changeSalePaymentAccount } from './inventory-sale-payment.mjs';
import { changePurchasePaymentAccount } from './inventory-purchase-payment.mjs';
import { fundsAccountState, requireFundsAccount } from './funds-accounts.mjs';
import { paySupplierWithFunds } from './supplier-payment-funds.mjs';
import { protectReconciledFundsHistory, activeFundsEvent, previewFundsHistory } from './funds-history.mjs';
import { actualFundsTypes, actualFundsCorrectionTypes, actualFundsOperation, inventoryActualFunds } from './inventory-actual-funds.mjs';
import { postFundsEvent } from './funds-ledger.mjs';
import { voidSourceFunds } from './funds-correction.mjs';
import { correctDailyExpensePayment } from './daily-expense-payment-correction.mjs';

const methodByKind = { bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' };

// 票 04：日常费用首笔付款与后续登记都保存即入账。证据是整笔付款对象，
// 所以先写最终形态（status: 'verified'）再算指纹。
function postDailyExpensePayment(executed, userId, command) {
  if (executed.replay) return executed;
  const next = executed.payload;
  const expense = command.type === 'dailyExpense.pay'
    ? next.dailyExpenses.find(item => item.id === command.data.id)
    : executed.result;
  const payment = command.type === 'dailyExpense.pay'
    ? expense.paymentRecords.find(item => item.id === executed.result.id)
    : expense.paymentRecords[0];
  const sourceId = `expense:${expense.id}:${payment.id}`;
  const evidence = previewFundsHistory(next, { includePosted: true, omitRecordNumbers: true })
    .pending.find(item => item.sourceType === 'dailyExpensePayment' && item.sourceId === sourceId);
  if (!evidence || evidence.issues.length) throw new Error('付款证据不完整，未执行资金入账');
  const amountMinor = Math.round(Number(payment.amount) * 100);
  const permissions = command.type === 'dailyExpense.pay'
    ? ['dailyExpenses', 'dailyExpensePay']
    : ['dailyExpenses', command.data?.id ? 'dailyExpenseEdit' : 'dailyExpenseCreate'];
  const posted = postFundsEvent(next, userId, {
    type: 'funds.post', operationId: `daily-expense-payment:${payment.id}`, version: fundsAccountState(next).version,
    sourceVersion: 1, splits: [{ accountId: payment.accountId, amountMinor }],
  }, {
    type: 'dailyExpensePayment', id: sourceId, version: 1, direction: 'out', amountMinor,
    occurredOn: payment.date, method: payment.method, permissions,
    allocations: [{ sourceId: payment.id, amountMinor }], evidenceFingerprint: evidence.fingerprint,
  });
  if (!posted.replay) posted.payload.funds.events.at(-1).evidenceFingerprint = evidence.fingerprint;
  return { ...executed, payload: posted.payload };
}

// The HTTP boundary persists the business candidate and ledger in one CAS.
export function inventoryFundsCommand(payload, userId, command) {
  if (!command || typeof command !== 'object' || Array.isArray(command) || typeof command.type !== 'string') {
    throw new Error('库存请求不正确');
  }
  if (Object.hasOwn(command, 'funds') && !['supplierPayment.add', 'supplierPayment.edit'].includes(command.type) && !actualFundsTypes.includes(command.type)) {
    throw new Error('此操作尚不支持资金分配，请勿提交资金字段');
  }
  // 票 07：日常费用付款明细的修改与删除（作废原事件，改则按新值补记）。
  if (command.type === 'dailyExpense.payment.edit' || command.type === 'dailyExpense.payment.delete') {
    const corrected = correctDailyExpensePayment(payload, userId, command, { permits, paymentAttachments });
    protectReconciledFundsHistory(payload, corrected.payload);
    return corrected;
  }
  // 票 03：退款表单只提交账户（accountId）与金额、方式，登记保存即入账。
  // 这里把账户与退款金额合成资金分摊，交给 inventoryActualFunds 的统一入账入口。
  // 走审批的客户退款在审批通过前仍只提交申请（不带 funds，不动资金）。
  // 票 06：退款类来源的修改与删除也走实际收付落点（先作废原资金痕迹，再按新值补记或只作废）。
  const refundCorrection = actualFundsCorrectionTypes.includes(command.type);
  const refundSourceType = command.type.startsWith('supplierRefund') ? 'supplierRefund' : 'customerRefund';
  const refundSourceId = refundCorrection
    ? `refund:${command.type.startsWith('supplierRefund') ? command.data?.refundId : command.data?.id}`
    : null;
  const postedCorrection = Boolean(refundSourceId && activeFundsEvent(payload, refundSourceType, refundSourceId));
  const refundWithAccount = !Object.hasOwn(command, 'funds') && Boolean(command.data?.accountId)
    && (command.type === 'supplierRefund.save' || command.type === 'supplierRefund.edit'
      || ((command.type === 'refund.save' || command.type === 'refund.edit') && !payload.inventory?.financeWorkflow?.enabled));
  if (actualFundsTypes.includes(command.type) && !refundCorrection && actualFundsOperation(payload, command) && !command.funds && !refundWithAccount) {
    throw new Error('已入账收付须使用原资金请求重试');
  }
  // 带账户的退款重试：同一操作编号已经入账，直接重放业务结果，不再用当前资金版本重新拼装资金命令。
  if (actualFundsTypes.includes(command.type) && !refundCorrection && actualFundsOperation(payload, command) && refundWithAccount) {
    return inventoryCommand(payload, userId, command);
  }
  // 供应商退款登记必须给出实际收付账户；客户退款仍允许只记业务（审批开启时先提交申请）。
  if (command.type === 'supplierRefund.save' && !Object.hasOwn(command, 'funds') && !refundWithAccount) {
    throw new Error('退款登记须选择到账账户');
  }
  if (refundWithAccount) {
    command = { ...command, funds: { version: fundsAccountState(payload).version, splits: [{ accountId: command.data.accountId, amountMinor: Math.round(Number(command.data.amount) * 100) }] } };
  }
  const paymentId = command.type === 'supplierPayment.edit' ? command.data?.paymentId : command.operationId;
  const sourceId = `purchase:${command.data?.id}:${paymentId}`;
  const posted = Boolean(activeFundsEvent(payload, 'supplierPayment', sourceId));
  if (['supplierPayment.add', 'supplierPayment.edit'].includes(command.type) && posted && !command.funds) {
    throw new Error('已入账付款须使用原资金请求重试');
  }
  if (command.type === 'supplierPayment.add' && !command.funds && payload.inventory?.documents?.find(document => document.id === command.data?.id)?.supplierPayments?.find(payment => payment.id === command.operationId)?.fundsSubmission) throw new Error('已提交付款须使用原资金请求重试');
  // 票 06：删除已入账的供应商付款先作废原资金痕迹（余额变负会被拒），再删业务记录。
  const supplierDeletion = command.type === 'supplierPayment.delete';
  let businessBase = payload;
  if (supplierDeletion) {
    const sourceId = `purchase:${command.data?.id}:${command.data?.paymentId}`;
    if (activeFundsEvent(payload, 'supplierPayment', sourceId)) {
      businessBase = structuredClone(payload);
      voidSourceFunds(businessBase, userId, { sourceType: 'supplierPayment', sourceId, reason: '删除已入账付款' });
    }
  }
  const candidate = command.type === 'dailyExpense.save'
    ? saveDailyExpenseForReview(payload, userId, command, { permits, paymentAttachments, requireFundsAccount })
    : command.type === 'purchasePayment.account'
    ? changePurchasePaymentAccount(payload, userId, command)
    : command.type === 'salePayment.account'
    ? changeSalePaymentAccount(payload, userId, command)
    : ['supplierPayment.add', 'supplierPayment.edit'].includes(command.type) && Object.hasOwn(command, 'funds')
    ? paySupplierWithFunds(businessBase, userId, command)
    : actualFundsTypes.includes(command.type) && (Object.hasOwn(command, 'funds') || refundWithAccount || postedCorrection)
      ? inventoryActualFunds(businessBase, userId, command)
      : inventoryCommand(businessBase, userId, command);
  const executed = command.type === 'dailyExpense.pay'
    || command.type === 'dailyExpense.save' && candidate.result?.paymentRecords?.length === 1 && candidate.result.accountId
    ? postDailyExpensePayment(candidate, userId, command)
    : candidate;
  if (['document.save', 'document.confirm'].includes(command.type) && !executed.replay && executed.result?.kind === 'purchase') {
    for (const line of executed.result.lines) {
      if (line.supplierPaymentStatus !== 'paid' || line.paymentAccountId === undefined) continue;
      if (!line.paymentAccountId) throw new Error('已支付商品请选择付款账户');
      const account = requireFundsAccount(executed.payload, userId, line.paymentAccountId, 'post');
      if (methodByKind[account.kind] !== line.paymentMethod) throw new Error('付款账户与支付方式不一致');
    }
  }
  const accountPath = refundWithAccount
    || (command.type === 'supplierRefund.save' && !Object.hasOwn(command, 'funds'))
    || (refundCorrection && Boolean(command.data?.accountId) && !payload.inventory?.financeWorkflow?.enabled);
  if (accountPath && command.data?.accountId) {
    const account = requireFundsAccount(executed.payload, userId, command.data.accountId, 'post');
    const refund = (executed.payload.inventory?.refunds || []).find(item => item.id === (command.data.refundId || command.data.id))
      || (command.type.endsWith('.save') ? executed.result : null);
    if (refund) {
      if (methodByKind[account.kind] !== refund.method) throw new Error('退款账户与退款方式不一致');
      if (refund.date < account.openingDate) throw new Error('退款日期不能早于账户期初日期');
      if (!executed.replay) refund.accountId = account.id;
    }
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
      // 票 03：确认采购时直接支付的行登记即入账（不再留待核实）。
      for (const payment of purchase.supplierPayments || []) {
        if (!String(payment.id).startsWith('initial:') || !(payment.amount > 0)) continue;
        const sourceId = `purchase:${purchase.id}:${payment.id}`;
        const evidence = previewFundsHistory(executed.payload, { includePosted: true, omitRecordNumbers: true }).pending.find(item => item.sourceType === 'supplierPayment' && item.sourceId === sourceId);
        if (!evidence || evidence.issues.length) throw new Error('付款证据不完整，未执行资金入账');
        const posted = postFundsEvent(executed.payload, userId, {
          type: 'funds.post', operationId: `supplier-payment:${payment.id}`, version: fundsAccountState(executed.payload).version,
          sourceVersion: 1, splits: [{ accountId: payment.accountId, amountMinor: evidence.amountMinor }],
        }, {
          type: 'supplierPayment', id: sourceId, version: 1, direction: 'out', amountMinor: evidence.amountMinor,
          occurredOn: evidence.occurredOn, method: evidence.method, permissions: ['inventoryPurchaseConfirm'],
          allocations: [{ sourceId: payment.id, amountMinor: evidence.amountMinor }], evidenceFingerprint: evidence.fingerprint,
        });
        if (!posted.replay) posted.payload.funds.events.at(-1).evidenceFingerprint = evidence.fingerprint;
        executed.payload = posted.payload;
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
      if (methodByKind[account.kind] !== payment.method) throw new Error('收款账户与支付方式不一致');
      // 票 03：确认带已付款明细的销售单时，回款立即入账，不再生成待核实回款记录。
      const sourceId = `payment:${payment.id}`;
      const evidence = previewFundsHistory(executed.payload, { includePosted: true, omitRecordNumbers: true }).pending.find(item => item.sourceType === 'customerReceipt' && item.sourceId === sourceId);
      if (!evidence || evidence.issues.length) throw new Error('收款证据不完整，未执行资金入账');
      const posted = postFundsEvent(executed.payload, userId, {
        type: 'funds.post', operationId: `customer-receipt:${payment.id}`, version: fundsAccountState(executed.payload).version,
        sourceVersion: 1, splits: [{ accountId: account.id, amountMinor: evidence.amountMinor }],
      }, {
        type: 'customerReceipt', id: sourceId, version: 1, direction: 'in', amountMinor: evidence.amountMinor,
        occurredOn: evidence.occurredOn, method: evidence.method, permissions: ['inventoryDispatchConfirm'],
        allocations: [{ sourceId: payment.id, amountMinor: evidence.amountMinor }], evidenceFingerprint: evidence.fingerprint,
      });
      if (!posted.replay) posted.payload.funds.events.at(-1).evidenceFingerprint = evidence.fingerprint;
      executed.payload = posted.payload;
    }
  }
  protectReconciledFundsHistory(payload, executed.payload);
  return executed;
}
