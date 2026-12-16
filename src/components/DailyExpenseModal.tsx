/**
 * 日常费用录入弹窗：添加或修改日常费用的时间、费用类型、报销人、金额与备注。
 *
 * 录入与付款分工（票 02）：弹窗不再有「付款状态」下拉、「付款账户」选择与附件上传区。
 * 新建保存一律不付款；编辑不出现任何付款控件，付款明细只能由「登记付款」入口产生。
 */

import type { Dispatch, SetStateAction } from "react";
import { Check } from "lucide-react";
import { Modal } from "./Common";
import type { DailyExpenseFormDraft } from "../services/dailyExpensePaymentDraft";
import type { DailyExpense } from "../types/domain";

export type DailyExpenseDraft = DailyExpenseFormDraft;

export default function DailyExpenseModal({
  dailyExpenseModal,
  formDailyExpense,
  setFormDailyExpense,
  dailyExpenseTypes,
  reimbursers,
  dailyExpenseSaving,
  onClose,
  onSave,
}: {
  dailyExpenseModal: DailyExpense | "new" | null;
  formDailyExpense: DailyExpenseDraft;
  setFormDailyExpense: Dispatch<SetStateAction<DailyExpenseDraft>>;
  dailyExpenseTypes: string[];
  reimbursers: string[];
  dailyExpenseSaving: boolean;
  onClose: () => void;
  onSave: () => void;
}) {
  if (!dailyExpenseModal) return null;
  return (
    <Modal
      title={dailyExpenseModal === "new" ? "添加日常费用" : "编辑日常费用"}
      onClose={onClose}
    >
      {dailyExpenseModal !== 'new' && dailyExpenseModal.paymentRecords?.[0]?.status === 'rejected' && <p className="funds-rejected-status">驳回原因：{dailyExpenseModal.paymentRecords[0].rejectionReason}</p>}
      <div className="form-grid daily-expense-form">
        <label>
          费用单据ID
          <input
            value={
              dailyExpenseModal === "new"
                ? formDailyExpense.docId
                : dailyExpenseModal.docId
            }
            readOnly
          />
        </label>
        <label>
          时间选择
          <input
            type="date"
            value={formDailyExpense.recordDate}
            onChange={(event) =>
              setFormDailyExpense((current) => ({
                ...current,
                recordDate: event.target.value,
              }))
            }
          />
        </label>
        <label>
          费用类型
          <select
            required
            value={formDailyExpense.expenseType}
            onChange={(event) =>
              setFormDailyExpense((current) => ({
                ...current,
                expenseType: event.target.value,
              }))
            }
          >
            <option value="">请选择费用类型</option>
            {dailyExpenseTypes.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <label>
          报销人
          <select
            required
            value={formDailyExpense.reimburser}
            onChange={(event) =>
              setFormDailyExpense((current) => ({
                ...current,
                reimburser: event.target.value,
              }))
            }
          >
            <option value="">请选择报销人</option>
            {reimbursers.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <label>
          成本费用（元）
          <input
            type="number"
            min="0"
            value={formDailyExpense.amount}
            onChange={(event) =>
              setFormDailyExpense((current) => ({
                ...current,
                amount: event.target.value,
              }))
            }
          />
        </label>
        <label className="full">
          备注
          <textarea
            rows={3}
            value={formDailyExpense.note}
            onChange={(event) =>
              setFormDailyExpense((current) => ({
                ...current,
                note: event.target.value,
              }))
            }
            placeholder="填写报销事由或费用说明"
          />
        </label>
      </div>
      <div className="modal-actions">
        <button
          className="secondary-btn"
          onClick={onClose}
          disabled={dailyExpenseSaving}
        >
          取消
        </button>
        <button
          className="primary-btn"
          onClick={onSave}
          disabled={dailyExpenseSaving}
        >
          <Check size={16} />
          {dailyExpenseSaving ? "正在保存" : "保存日常费用"}
        </button>
      </div>
    </Modal>
  );
}
