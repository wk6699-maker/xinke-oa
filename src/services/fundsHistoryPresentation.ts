/**
 * 资金流水展示：来源与问题标签、账户名称、来源编号的回退拼装，纯展示逻辑。
 */
import type { ReceiptReview } from '../types/domain';
import type { FundsAccount } from '../types/funds';

export const fundsSourceLabels: Record<string, string> = {
  customerReceipt: '客户收款',
  customerRefund: '客户退款',
  supplierPayment: '供应商付款',
  supplierRefund: '供应商退款',
  costPayment: '客户零星付款',
  payrollPayment: '工资发放',
  dailyExpensePayment: '日常费用付款',
  borrowing: '借款',
};

export const fundsIssueLabels: Record<string, string> = {
  saleReceiptAccountMissing: '请在客户回款明细选择收款账户并保存',
  sourceIdentityMissing: '缺少来源编号',
  amountEvidenceMissing: '缺少实际金额',
  dateEvidenceMissing: '缺少实际日期',
  methodEvidenceMissing: '缺少收付方式',
  baseReceiptDateUnverified: '初始收款日期待核实',
  paymentEvidenceMissing: '缺少实际付款依据',
  costAllocationsInconsistent: '合并付款分配不一致',
  cumulativePaymentNeedsEvidence: '累计付款缺少逐笔依据',
  refundMirrorInconsistent: '退款关联记录不一致',
  refundSourceMissing: '退款来源缺失',
  duplicateSourceIdentity: '来源编号重复',
};

export function sourceTypeLabel(item: { sourceType: string; source?: { label?: string } }) {
  return fundsSourceLabels[item.sourceType] || item.source?.label || item.sourceType;
}

export function historyAccountLabel(item: { accountIds?: string[]; receiptReview?: Pick<ReceiptReview, 'accountId'>; method: string | null }, accounts: FundsAccount[]) {
  const ids = item.accountIds?.length ? item.accountIds : item.receiptReview?.accountId ? [item.receiptReview.accountId] : [];
  if (!ids.length) return item.method || '待核实';
  return ids.map(id => {
    const account = accounts.find(value => value.id === id);
    return account ? account.name : '账户不可查看';
  }).join('；');
}

export function displaySourceNumber(item: { sourceType: string; sourceId: string; documentNumber?: string; recordNumber?: string | null }) {
  if (['customerReceipt', 'customerRefund'].includes(item.sourceType) && item.recordNumber) return item.recordNumber;
  if (item.documentNumber) return item.documentNumber;
  if (item.recordNumber) return item.recordNumber;
  if (item.sourceType === 'customerRefund' || item.sourceType === 'supplierRefund') return '-';

  const parts = item.sourceId.split(':');
  if (parts[0] === 'purchase' && /^\d{13}$/.test(parts[1] || '')) return parts[1];

  const internalId = parts.at(-1) || item.sourceId;
  return `${fundsSourceLabels[item.sourceType] || item.sourceType} · ${internalId.slice(0, 8)}`;
}
