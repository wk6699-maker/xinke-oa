/**
 * 回款恢复：未确认回款（新建或编辑）的本地存储校验、读写与按回款 id 清除。
 */
import type { PaymentItem } from '../types/domain';

const key = (userId: string) => `yunqiao-unconfirmed-payment:${encodeURIComponent(userId)}`;
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function readPaymentRecovery(storage: Storage, userId: string): { payment: PaymentItem; editing: boolean } | undefined {
  const raw = storage.getItem(key(userId));
  if (!raw) return;
  const entry = JSON.parse(raw);
  const payment = entry?.payment;
  if (entry?.version !== 1 || entry.userId !== userId || typeof entry.editing !== 'boolean' || !payment ||
    !['id', 'clientId', 'docId', 'paymentDate', 'method', 'note'].every(field => typeof payment[field] === 'string') ||
    !payment.id || !payment.clientId || !payment.docId || typeof payment.amount !== 'number' || !Number.isFinite(payment.amount) ||
    (payment.attachments !== undefined && !Array.isArray(payment.attachments))) {
    throw new Error('未确认回款恢复信息异常，请核实原回款，勿重复新建');
  }
  return { payment, editing: entry.editing };
}

export function writePaymentRecovery(storage: Storage, userId: string, payment: PaymentItem, editing: boolean) {
  storage.setItem(key(userId), JSON.stringify({ version: 1, userId, payment, editing }));
}

export function clearPaymentRecovery(storage: Storage, userId: string, paymentId: string) {
  if (readPaymentRecovery(storage, userId)?.payment.id === paymentId) storage.removeItem(key(userId));
}
