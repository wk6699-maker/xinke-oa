/**
 * 日常费用保存载荷：把弹窗里的付款状态与付款账户翻成后端 `dailyExpense.save` 要的 `payment` 字段。
 *
 * 后端 `firstPayment` 认三种情况——`payment: null` 明确不付款、`payment` 对象登记首笔、不传则按账户
 * 全额登记首笔（老调用方的行为）。前端只走前两种：新建时按付款状态二选一，编辑时一言不发地保住
 * 已有状态，绝不让「改个备注」顺手生出一笔付款明细。
 */
import { dailyExpenseRevision } from '../../shared/daily-expense-model.mjs';
import type { Attachment, DailyExpense } from '../types/domain';

export type DailyExpensePaymentMode = 'unpaid' | 'paid';

export type DailyExpenseFormDraft = {
  docId: string;
  recordDate: string;
  expenseType: string;
  reimburser: string;
  amount: string;
  note: string;
  accountId: string;
  method: string;
  payMode: DailyExpensePaymentMode;
};

export function dailyExpenseSaveData({ form, attachments, existing }: {
  form: DailyExpenseFormDraft;
  attachments: Attachment[];
  /** 编辑态的原始费用；新建时为 null。 */
  existing: DailyExpense | null;
}) {
  const base = {
    recordDate: form.recordDate,
    expenseType: form.expenseType,
    reimburser: form.reimburser,
    amount: form.amount,
    note: form.note.trim(),
    attachments,
  };
  if (existing) {
    // 编辑不改付款状态：明细只能由「登记付款」产生。无明细的费用显式声明不付款，
    // 否则后端会按表单里的账户回退登记首笔——改个备注就凭空多出一笔待核实付款。
    // 有明细的费用照原样带上账户与方式，剩下的交给后端守卫（单笔驳回可重提，其余直接拒绝）。
    return {
      ...base,
      ...(existing.paymentRecords?.length
        ? { accountId: existing.accountId, method: existing.method }
        : { payment: null }),
      id: existing.id,
      revision: dailyExpenseRevision(existing),
    };
  }
  // 新建：已付款当场登记首笔（按费用全额，付款方式由所选账户类型带出），未付款不留任何付款痕迹。
  // 付款凭证不单独上传——`payment.attachments` 缺省时后端回落到费用凭证。
  return form.payMode === 'paid'
    ? { ...base, accountId: form.accountId, method: form.method, payment: { amount: form.amount, date: form.recordDate, method: form.method, accountId: form.accountId } }
    : { ...base, payment: null };
}
