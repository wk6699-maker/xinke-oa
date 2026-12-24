/**
 * 发票更正恢复：历史发票更正与分配更新命令的本地存储校验、读写与清除。
 */
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type InvoiceCorrectionCommand = { type: 'invoice.correctLegacy' | 'invoice.updateAllocated'; data: Record<string, unknown>; operationId: string };
const key = (userId: string) => `yunqiao-invoice-correction:${encodeURIComponent(userId)}`;
const nonempty = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const version = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0;
const failure = () => new Error('未确认发票更正恢复信息异常，请先核对原登记，勿重复提交');

function validate(value: unknown, userId: string): InvoiceCorrectionCommand {
  const entry = value as { version?: number; userId?: string; command?: InvoiceCorrectionCommand };
  const command = entry?.command;
  const data = command?.data;
  if (!nonempty(userId) || entry?.version !== 1 || entry.userId !== userId || !command || !nonempty(command.operationId) || command.operationId.length > 180 ||
      !['invoice.correctLegacy', 'invoice.updateAllocated'].includes(command.type) || !data || Array.isArray(data) ||
      (data.reason !== undefined && data.reason !== null && (typeof data.reason !== 'string' || data.reason.length > 500)) || !nonempty(data.number) || !nonempty(data.date) || !nonempty(data.note) || !Array.isArray(data.attachments)) throw failure();
  if (command.type === 'invoice.correctLegacy') {
    if (!nonempty(data.entryId) || !version(data.entryVersion)) throw failure();
  } else if (!nonempty(data.invoiceId) || !version(data.invoiceVersion) || !version(data.registryVersion) || !Array.isArray(data.allocations) || !data.allocations.length || !Number.isSafeInteger(data.amountMinor) || Number(data.amountMinor) <= 0) throw failure();
  return command;
}

export function readInvoiceCorrection(storage: Storage, userId: string) {
  const raw = storage.getItem(key(userId));
  if (raw === null) return;
  try { return validate(JSON.parse(raw), userId); } catch { throw failure(); }
}
export function writeInvoiceCorrection(storage: Storage, userId: string, command: InvoiceCorrectionCommand) {
  if (readInvoiceCorrection(storage, userId)) throw new Error('尚有未确认发票更正，请先重试原请求');
  const entry = { version: 1, userId, command };
  validate(entry, userId);
  storage.setItem(key(userId), JSON.stringify(entry));
}
export function clearInvoiceCorrection(storage: Storage, userId: string, operationId: string) {
  if (readInvoiceCorrection(storage, userId)?.operationId === operationId) storage.removeItem(key(userId));
}
