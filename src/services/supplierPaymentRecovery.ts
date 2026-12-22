/**
 * 采购付款恢复：未确认供应商付款命令的本地存储校验、读写与按操作号清除。
 */
import type { SupplierPaymentCommand } from '../types/supplierPayment';
import { fundsDecimalToMinor } from './fundsMoney';

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;
const key = (userId: string) => `yunqiao-unconfirmed-supplier-payment:${encodeURIComponent(userId)}`;
const nonempty = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const version = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const malformed = '未确认采购付款恢复信息异常，请先核对原付款，勿重复登记';
const draftIssue = '采购付款草稿校验失败，请检查付款金额、付款方式和附件';

function validate(entry: unknown, userId: string, message = malformed): SupplierPaymentCommand {
  try {
    const envelope = entry as { version: number; userId: string; command: SupplierPaymentCommand };
    const command = envelope?.command;
    const data = command?.data;
    const funds = command?.funds;
    if (!nonempty(userId) || envelope.version !== 1 || envelope.userId !== userId || command?.type !== 'supplierPayment.add' ||
      !nonempty(command.operationId) || command.operationId.length > 180 ||
      !data || !nonempty(data.id) || !version(data.version) || typeof data.amount !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(data.date) || new Date(`${data.date}T00:00:00Z`).toISOString().slice(0, 10) !== data.date ||
      !['银行转账', '现金', '微信支付', '支付宝'].includes(data.method) || typeof data.note !== 'string' ||
      !Array.isArray(data.attachments) || !data.attachments.length || data.attachments.some(file => !file ||
        !nonempty(file.id) || !/^upload-[a-f0-9-]+\.[a-z0-9]+$/i.test(file.id) || !nonempty(file.name) || file.url !== `/uploads/${file.id}`) ||
      !funds || !version(funds.version) || !Array.isArray(funds.splits) || !funds.splits.length ||
      funds.splits.some(split => !split || !nonempty(split.accountId) || !Number.isSafeInteger(split.amountMinor) || split.amountMinor <= 0) ||
      new Set(funds.splits.map(split => split.accountId)).size !== funds.splits.length) throw new Error();
    const amountMinor = fundsDecimalToMinor(data.amount);
    if (amountMinor <= 0 || funds.splits.reduce((sum, split) => sum + BigInt(split.amountMinor), 0n) !== BigInt(amountMinor)) throw new Error();
    return command;
  } catch {
    throw new Error(message);
  }
}

export function readSupplierPaymentRecovery(storage: Storage, userId: string): SupplierPaymentCommand | undefined {
  const raw = storage.getItem(key(userId));
  if (raw === null) return;
  let entry: unknown;
  try { entry = JSON.parse(raw); } catch { throw new Error(malformed); }
  return validate(entry, userId);
}

export function writeSupplierPaymentRecovery(storage: Storage, userId: string, command: SupplierPaymentCommand) {
  if (readSupplierPaymentRecovery(storage, userId)) throw new Error('尚有未确认采购付款，请先重试原请求');
  const entry = { version: 1, userId, command };
  validate(entry, userId, draftIssue);
  storage.setItem(key(userId), JSON.stringify(entry));
}

export function clearSupplierPaymentRecovery(storage: Storage, userId: string, operationId: string) {
  if (readSupplierPaymentRecovery(storage, userId)?.operationId === operationId) storage.removeItem(key(userId));
}
