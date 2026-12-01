/**
 * 实际收付恢复：审批付款、退款、工资与日常费用付款命令的本地存储校验、读写与按范围清除。
 */
import type { InventoryAttachment } from '../types/inventory';
import { fundsDecimalToMinor } from './fundsMoney';

export type ActualFundsData = { id?: string; version?: number; fingerprint?: string; sourceId?: string; clientId?: string; docId?: string; amount?: string; date: string; method: string; note?: string; attachments: InventoryAttachment[] };
export type ActualFundsTarget = { type: 'approval.pay' | 'refund.save' | 'supplierRefund.save' | 'payroll.pay' | 'dailyExpense.pay'; data: ActualFundsData; amountMinor: number; accountId?: string };
export type ActualFundsCommand = { type: ActualFundsTarget['type']; data: ActualFundsData; operationId: string; funds: { version: number; splits: { accountId: string; amountMinor: number }[] } };
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;
const key = (userId: string, scope: string) => `yunqiao-unconfirmed-actual:${encodeURIComponent(userId)}:${scope}`;
const validVersion = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const nonempty = (value: unknown) => typeof value === 'string' && !!value.trim();
const failure = () => new Error('未确认收付恢复信息异常，请先核对原记录，勿重复登记');

function validate(value: unknown, userId: string, scope: ActualFundsTarget['type']): ActualFundsCommand {
  try {
    const entry = value as { version: number; userId: string; command: ActualFundsCommand };
    const c = entry.command, d = c.data, f = c.funds;
    if (!nonempty(userId) || entry.version !== 1 || entry.userId !== userId || c.type !== scope ||
        !nonempty(c.operationId) || c.operationId.length > 180 || !d ||
        !/^\d{4}-\d{2}-\d{2}$/.test(d.date) || new Date(d.date).toISOString().slice(0, 10) !== d.date ||
        !['银行转账', '转账', '现金', '微信支付', '支付宝'].includes(d.method) ||
        !Array.isArray(d.attachments) || d.attachments.some(a => !a || !/^upload-[a-f0-9-]+\.[a-z0-9]+$/i.test(a.id) || !nonempty(a.name) || a.url !== `/uploads/${a.id}`) ||
        !f || !validVersion(f.version) || !Array.isArray(f.splits) || !f.splits.length ||
        f.splits.some(s => !nonempty(s.accountId) || !Number.isSafeInteger(s.amountMinor) || s.amountMinor <= 0) ||
        new Set(f.splits.map(s => s.accountId)).size !== f.splits.length) throw failure();
    const total = f.splits.reduce((sum, s) => sum + BigInt(s.amountMinor), 0n);
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw failure();
    if (c.type === 'approval.pay') {
      if (!nonempty(d.id) || !validVersion(d.version) || !d.attachments.length) throw failure();
    } else {
      if (c.type === 'refund.save' ? !nonempty(d.sourceId) || !nonempty(d.clientId) || !nonempty(d.docId) : !nonempty(d.id)) throw failure();
      if (c.type === 'payroll.pay' && !validVersion(d.version)) throw failure();
      if (c.type === 'dailyExpense.pay' && (!/^[a-f0-9]{64}$/.test(d.fingerprint || '') || !d.attachments.length)) throw failure();
      if (typeof d.amount !== 'string' || fundsDecimalToMinor(d.amount) <= 0 || BigInt(fundsDecimalToMinor(d.amount)) !== total) throw failure();
    }
    return c;
  } catch { throw failure(); }
}
export function readActualRecovery(storage: Storage, userId: string, scope: ActualFundsTarget['type']) {
  const raw = storage.getItem(key(userId, scope));
  if (raw === null) return;
  try { return validate(JSON.parse(raw), userId, scope); } catch { throw failure(); }
}
export function writeActualRecovery(storage: Storage, userId: string, command: ActualFundsCommand) {
  if (readActualRecovery(storage, userId, command.type)) throw new Error('尚有未确认收付，请先重试原请求');
  const entry = { version: 1, userId, command };
  validate(entry, userId, command.type);
  storage.setItem(key(userId, command.type), JSON.stringify(entry));
}
export function clearActualRecovery(storage: Storage, userId: string, scope: ActualFundsTarget['type'], operationId: string) {
  if (readActualRecovery(storage, userId, scope)?.operationId === operationId) storage.removeItem(key(userId, scope));
}
