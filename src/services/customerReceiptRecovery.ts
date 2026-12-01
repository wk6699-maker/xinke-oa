/**
 * 客户回款恢复：未确认回款命令的本地存储校验与读写，异常时提示先核对原回款再重试。
 */
import type { CustomerReceiptCommand } from '../types/customerReceipt';

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;
const key = (userId: string) => `yunqiao-unconfirmed-customer-receipt:${encodeURIComponent(userId)}`;
const nonempty = (value: unknown): value is string => typeof value === 'string' && !!value.trim();

export function readCustomerReceiptRecovery(storage: Storage, userId: string): CustomerReceiptCommand | undefined {
  const raw = storage.getItem(key(userId));
  if (!raw) return;
  try {
    const entry = JSON.parse(raw);
    const command = entry?.command;
    const payment = command?.payment;
    const funds = command?.funds;
    if (entry?.version !== 1 || entry.userId !== userId || !nonempty(command?.operationId) ||
      !payment || !nonempty(payment.id) || (command.reviewVersion === undefined ? payment.id !== command.operationId : !Number.isSafeInteger(command.reviewVersion) || command.reviewVersion < 0) || !nonempty(payment.clientId) || !nonempty(payment.docId) ||
      !nonempty(payment.paymentDate) || (payment.expectedPaymentDate !== undefined && typeof payment.expectedPaymentDate !== 'string') ||
      !['银行转账', '微信支付', '支付宝', '现金'].includes(payment.method) || typeof payment.note !== 'string' ||
      typeof payment.amount !== 'number' || !Number.isFinite(payment.amount) || payment.amount <= 0 ||
      !Number.isSafeInteger(Math.round(payment.amount * 100)) || Math.abs(payment.amount * 100 - Math.round(payment.amount * 100)) > 0.000001 ||
      !Array.isArray(payment.attachments) || payment.attachments.some((file: Record<string, unknown>) => !file ||
        !nonempty(file.id) || !nonempty(file.name) || typeof file.mime !== 'string' || typeof file.size !== 'number' ||
        !Number.isSafeInteger(file.size) || file.size < 0 || file.url !== `/uploads/${encodeURIComponent(file.id as string)}`) ||
      !funds || !Number.isSafeInteger(funds.version) || funds.version < 0 || !Array.isArray(funds.splits) || !funds.splits.length ||
      funds.splits.some((split: { accountId: unknown; amountMinor: number }) => !split || !nonempty(split.accountId) || !Number.isSafeInteger(split.amountMinor) || split.amountMinor <= 0) ||
      new Set(funds.splits.map((split: { accountId: string }) => split.accountId)).size !== funds.splits.length ||
      funds.splits.reduce((sum: bigint, split: { amountMinor: number }) => sum + BigInt(split.amountMinor), 0n) !== BigInt(Math.round(payment.amount * 100))) throw new Error();
    return command;
  } catch {
    throw new Error('未确认回款恢复信息异常，请先核对原回款，勿重复登记');
  }
}

export function writeCustomerReceiptRecovery(storage: Storage, userId: string, command: CustomerReceiptCommand) {
  if (readCustomerReceiptRecovery(storage, userId)) throw new Error('尚有未确认回款，请先重试原请求');
  try {
    storage.setItem(key(userId), JSON.stringify({ version: 1, userId, command }));
  } catch {
    throw new Error('无法保存回款恢复信息，本次回款未提交，请检查浏览器存储设置');
  }
}

export function clearCustomerReceiptRecovery(storage: Storage, userId: string, operationId: string) {
  if (readCustomerReceiptRecovery(storage, userId)?.operationId === operationId) storage.removeItem(key(userId));
}
