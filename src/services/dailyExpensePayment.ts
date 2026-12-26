/**
 * 日常费用付款口径：三态文案、明细状态文案与登记付款的输入校验。
 * 金额与三态一律走 shared/payment-status，列表与弹窗不各算一套。
 */
import { dailyExpensePaymentTotals, type DailyExpensePaymentStatus } from '../../shared/payment-status.mjs';
import { fundsDecimalToMinor, fundsMinorToDecimal } from './fundsMoney';
import type { ApiFetch } from './moduleSyncQueue';
import type { DailyExpense } from '../types/domain';
import type { InventoryAttachment } from '../types/inventory';

export type DailyExpensePaymentDraft = {
  amount: string;
  date: string;
  method: string;
  note: string;
  attachments: InventoryAttachment[];
  // 所选付款账户：登记命令带上它，审批流路径才不会退回到费用保存时那个可能为空的账户。
  accountId: string;
};

// 记录级三态：列表的付款状态列与弹窗汇总行共用这一份文案。
export const dailyExpenseStatusLabels: Record<DailyExpensePaymentStatus, string> = {
  unpaid: '未付款', partial: '未付清', paid: '已付款',
};

// 明细的入账状态：票 01 的旧明细没有 status，那是已经付出去的一笔，按「已付款」展示。
export function dailyExpensePaymentRecordStatusLabel(status?: string): string {
  if (status === 'verified') return '已入账';
  if (status === 'rejected') return '已驳回';
  if (status === 'pending') return '待补录';
  return '已付款';
}

export function dailyExpenseTotals(expense: DailyExpense): { amountMinor: number; paidMinor: number; remainingMinor: number; status: DailyExpensePaymentStatus } {
  return dailyExpensePaymentTotals(expense);
}

const displayMoney = (minor: number) => fundsMinorToDecimal(minor).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

// 付款日期与后端 validDate 同口径：格式、可解析、且回写后仍是同一天。
function validDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

// 填错了的金额：格式与上限。空金额也按「填错了」处理——表单打开时已带入待付金额，
// 清空等于主动抹掉金额，不该悄悄按别的东西提交。
export function dailyExpensePaymentIssue(draft: DailyExpensePaymentDraft, remainingMinor: number, originalMinor = 0): string {
  let amountMinor: number;
  try { amountMinor = fundsDecimalToMinor(draft.amount); } catch { return '付款金额须为最多两位小数的金额'; }
  if (amountMinor <= 0) return '付款金额须大于零';
  // 票 07：修改已入账的一笔时，可改到的上限是「待付金额 + 这笔原来的金额」。
  const availableMinor = remainingMinor + originalMinor;
  if (amountMinor > availableMinor) return `付款金额不得超过待付金额 ${displayMoney(availableMinor)}`;
  return '';
}

// 还没填完的必填项：日期、付款方式与凭证。
export function dailyExpensePaymentMissing(draft: DailyExpensePaymentDraft): string {
  if (!validDate(draft.date)) return '请选择付款日期';
  if (!draft.method) return '请选择付款方式';
  if (!draft.attachments.length) return '请上传付款凭证';
  return '';
}

// 提交前先看填错了没有，再看填完没有——一次只报一件事。
export function dailyExpensePaymentSubmitIssue(draft: DailyExpensePaymentDraft, remainingMinor: number, originalMinor = 0): string {
  return dailyExpensePaymentIssue(draft, remainingMinor, originalMinor) || dailyExpensePaymentMissing(draft);
}

export type DailyExpensePendingOperation = { signature: string; operationId: string };

// 网络失败后重试必须复用同一个 operationId，否则后端会当第二笔重新登记。
// 只有载荷变化（金额、日期、方式、备注、凭证或指纹）才换 id。
export function dailyExpensePaymentOperation(
  draft: DailyExpensePaymentDraft,
  context: { id: string; fingerprint: string },
  previous: DailyExpensePendingOperation | undefined,
  newOperationId: () => string,
) {
  const data = {
    id: context.id, fingerprint: context.fingerprint, amount: draft.amount, date: draft.date, method: draft.method,
    note: draft.note, attachments: draft.attachments, ...(draft.accountId ? { accountId: draft.accountId } : {}),
  };
  const signature = JSON.stringify(data);
  const operationId = previous?.signature === signature ? previous.operationId : newOperationId();
  return { data, signature, operationId };
}

export type DailyExpensePaymentContext = {
  id: string;
  docId: string;
  fingerprint: string;
  amountMinor: number;
  paidMinor: number;
  remainingMinor: number;
  status: DailyExpensePaymentStatus;
  accountId: string | null;
};

async function paymentRequest<T>(apiFetch: ApiFetch, url: string, body?: unknown): Promise<T> {
  const response = await apiFetch(url, body === undefined
    ? { headers: { accept: 'application/json' } }
    : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error === 'FORBIDDEN' ? '没有日常费用付款权限' : result.error || '请求失败');
  return result;
}

export const loadDailyExpensePaymentContext = (apiFetch: ApiFetch, id: string) =>
  paymentRequest<DailyExpensePaymentContext>(apiFetch, `/api/daily-expense-payment?id=${encodeURIComponent(id)}`);

/**
 * 票 34：「付款记录」查看弹窗里删除一笔日常费用付款。
 * 先取最新上下文拿指纹（读到的上下文过时服务端会 409 拒绝），再发 dailyExpense.payment.delete 命令；
 * 成功后由调用方刷新列表，让弹窗里的汇总与明细按最新数据重算。
 */
export async function deleteDailyExpensePayment(apiFetch: ApiFetch, expenseId: string, paymentId: string, newOperationId: () => string) {
  const latest = await loadDailyExpensePaymentContext(apiFetch, expenseId);
  await paymentRequest(apiFetch, '/api/inventory/commands', {
    type: 'dailyExpense.payment.delete', operationId: newOperationId(),
    data: { id: latest.id, paymentId, fingerprint: latest.fingerprint },
  });
}
