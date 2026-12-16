/**
 * 日常费用保存载荷：把录入弹窗的字段翻成后端 `dailyExpense.save` 要的数据。
 *
 * 录入与付款分工（票 02）：弹窗不再选付款状态、付款账户与附件。新建一律 `payment: null`，
 * 不产生任何付款明细；编辑一言不发地保住已有状态，绝不让「改个备注」顺手生出一笔付款明细。
 * 附件界面已下掉：新建不带附件，编辑把原附件原样带回去（历史数据不迁移不删除）。
 */
import { dailyExpenseRevision } from '../../shared/daily-expense-model.mjs';
import type { DailyExpense } from '../types/domain';

export type DailyExpenseFormDraft = {
  docId: string;
  recordDate: string;
  expenseType: string;
  reimburser: string;
  amount: string;
  note: string;
};

export function dailyExpenseSaveData({ form, existing }: {
  form: DailyExpenseFormDraft;
  /** 编辑态的原始费用；新建时为 null。 */
  existing: DailyExpense | null;
}) {
  const base = {
    recordDate: form.recordDate,
    expenseType: form.expenseType,
    reimburser: form.reimburser,
    amount: form.amount,
    note: form.note.trim(),
  };
  if (existing) {
    // 编辑不改付款状态：明细只能由「登记付款」产生。无明细的费用显式声明不付款，
    // 否则后端会按表单里的账户回退登记首笔——改个备注就凭空多出一笔待核实付款。
    // 有明细的费用照原样带上账户与方式，剩下的交给后端守卫（单笔驳回可重提，其余直接拒绝）。
    return {
      ...base,
      attachments: existing.attachments ?? [],
      ...(existing.paymentRecords?.length
        ? { accountId: existing.accountId, method: existing.method }
        : { payment: null }),
      id: existing.id,
      revision: dailyExpenseRevision(existing),
    };
  }
  // 新建一律不付款：付款只能从「登记付款」入口登记。
  return { ...base, attachments: [], payment: null };
}
