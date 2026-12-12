/**
 * 回款变更：新增或更新回款条目、按到账情况回写费用收款方式，以及待保存回款的相等比对。
 */
import type { PaymentItem, RecordItem } from '../types/domain';

export function upsertPaymentItems(current: PaymentItem[], payment: PaymentItem) {
  return current.some(item => item.id === payment.id)
    ? current.map(item => item.id === payment.id ? { ...item, ...payment } : item)
    : [payment, ...current];
}

export function syncCompletedPaymentInfo(nextPayments: PaymentItem[], records: RecordItem[]) {
  return records.map(record => {
    const linked = nextPayments.filter(payment => payment.clientId === record.clientId && payment.docId === record.docId);
    if (record.paid + linked.reduce((sum, payment) => sum + payment.amount, 0) < record.fee) return record;
    const methods = [...new Set(linked.filter(payment => payment.amount > 0).map(payment => payment.method).filter(Boolean))];
    return methods.length ? { ...record, method: methods.length === 1 ? methods[0] : '多种方式', paymentDate: '' } : record;
  });
}

/**
 * 回款比对只认业务字段。
 *
 * 服务端保存时会补 `recordNumber` / `operatorId` / `operatorName` / `operatorUpdatedAt`
 * 这类它自己拥有的字段，其中 `operatorUpdatedAt` 每次落库都重写成新时间。窗口里的
 * expected 来自「本地已存的回款 + 表单输入」，天然带着上一次的旧时间戳，所以按全键
 * 严格比较永远不可能相等 —— 这正是「回款数据已变化，请核实后重试」假冲突的来源。
 *
 * 同理，附件列表在「没有附件」时可能缺席也可能是空数组，两种写法表示同一件事。
 */
const comparedFields = ['id', 'clientId', 'docId', 'paymentDate', 'expectedPaymentDate', 'method', 'note'] as const;

export function matchesPayment(actual: PaymentItem | undefined, expected: PaymentItem) {
  if (!actual) return false;
  const textEqual = comparedFields.every(key =>
    JSON.stringify(actual[key] ?? '') === JSON.stringify(expected[key] ?? ''));
  // 金额按数值比：表单输入框给的是字符串，服务端存的是数字，两者表示同一笔钱。
  if (!textEqual || Number(actual.amount) !== Number(expected.amount)) return false;
  return JSON.stringify(actual.attachments ?? []) === JSON.stringify(expected.attachments ?? []);
}
