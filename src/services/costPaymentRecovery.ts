/**
 * 成本付款恢复：未确认成本付款命令的本地存储校验与读写，重试原请求前阻止重复登记。
 */
import type { CostPaymentCommand } from '../types/costPayment';

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;
const key = (userId: string) => `yunqiao-unconfirmed-cost-payment:${encodeURIComponent(userId)}`;
const nonempty = (value: unknown): value is string => typeof value === 'string' && !!value.trim();

export function readCostPaymentRecovery(storage: Storage, userId: string): CostPaymentCommand | undefined {
  const raw = storage.getItem(key(userId));
  if (!raw) return;
  try {
    const entry = JSON.parse(raw);
    const command = entry?.command;
    if (entry?.version !== 1 || entry.userId !== userId || !command || !nonempty(command.operationId) ||
      !Array.isArray(command.costIds) || !command.costIds.length || !command.costIds.every(nonempty) || new Set(command.costIds).size !== command.costIds.length ||
      !nonempty(command.paymentDate) || !Array.isArray(command.attachments) ||
      command.attachments.some((file: Record<string, unknown>) => !file || !['id', 'name', 'mime', 'url'].every(field => typeof file[field] === 'string') || !nonempty(file.id) || typeof file.size !== 'number' || !Number.isSafeInteger(file.size) || file.size < 0) ||
      (command.action !== undefined && !['edit', 'delete'].includes(command.action)) ||
      (command.action && (!nonempty(command.paymentId) || !nonempty(command.expectedUpdatedAt))) ||
      (command.action !== 'delete' && (typeof command.amount !== 'number' || !Number.isFinite(command.amount) || command.amount <= 0))) throw new Error();
    const funds = command.funds;
    if (command.reviewVersion !== undefined && (!Number.isSafeInteger(command.reviewVersion) || command.reviewVersion < 0)) throw new Error();
    if (funds && (command.action === 'delete' || !Number.isSafeInteger(funds.version) || funds.version < 0 || !['银行转账', '现金', '微信支付', '支付宝'].includes(funds.method) ||
      !Array.isArray(funds.splits) || !funds.splits.length || funds.splits.some((split: { accountId: unknown; amountMinor: number }) => !split || !nonempty(split.accountId) || !Number.isSafeInteger(split.amountMinor) || split.amountMinor <= 0) ||
      new Set(funds.splits.map((split: { accountId: string }) => split.accountId)).size !== funds.splits.length ||
      funds.splits.reduce((sum: bigint, split: { amountMinor: number }) => sum + BigInt(split.amountMinor), 0n) !== BigInt(Math.round(command.amount * 100)))) throw new Error();
    return command;
  } catch {
    throw new Error('未确认付款恢复信息异常，请先核对原付款，勿重复登记');
  }
}

export function writeCostPaymentRecovery(storage: Storage, userId: string, command: CostPaymentCommand) {
  if (readCostPaymentRecovery(storage, userId)) throw new Error('尚有未确认付款，请先重试原请求');
  storage.setItem(key(userId), JSON.stringify({ version: 1, userId, command }));
}

export function clearCostPaymentRecovery(storage: Storage, userId: string, operationId: string) {
  if (readCostPaymentRecovery(storage, userId)?.operationId === operationId) storage.removeItem(key(userId));
}
