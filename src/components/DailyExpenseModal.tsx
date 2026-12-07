/**
 * 日常费用录入弹窗：添加或修改日常费用的时间、费用类型、报销人、金额、付款账户与费用凭证。
 */
import type { ChangeEvent, Dispatch, RefObject, SetStateAction } from "react";
import { Check } from "lucide-react";
import { Modal } from "./Common";
import { AttachmentPanel } from "./AttachmentPanel";
import { PaymentAccountSelect } from "./PaymentAccountSelect";
import type { Attachment, DailyExpense, PendingAttachment } from "../types/domain";

type DailyExpenseDraft = {
  docId: string;
  recordDate: string;
  expenseType: string;
  reimburser: string;
  amount: string;
  note: string;
  accountId: string;
  method: string;
};

export default function DailyExpenseModal({
  dailyExpenseModal,
  formDailyExpense,
  setFormDailyExpense,
  dailyExpenseTypes,
  reimbursers,
  dailyExpenseAttachmentInput,
  savedDailyExpenseAttachments,
  pendingDailyExpenseAttachments,
  onAttachmentsChange,
  onRemoveSavedAttachment,
  onRemovePendingAttachment,
  dailyExpenseSaving,
  onClose,
  onSave,
}: {
  dailyExpenseModal: DailyExpense | "new" | null;
  formDailyExpense: DailyExpenseDraft;
  setFormDailyExpense: Dispatch<SetStateAction<DailyExpenseDraft>>;
  dailyExpenseTypes: string[];
  reimbursers: string[];
  dailyExpenseAttachmentInput: RefObject<HTMLInputElement | null>;
  savedDailyExpenseAttachments: Attachment[];
  pendingDailyExpenseAttachments: PendingAttachment[];
  onAttachmentsChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onRemoveSavedAttachment: (attachment: Attachment) => void;
  onRemovePendingAttachment: (id: string) => void;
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
        <label>付款账户
          <PaymentAccountSelect label="日常费用付款账户" accountId={formDailyExpense.accountId} value={formDailyExpense.method} onChange={(method, accountId) => setFormDailyExpense(current => ({ ...current, method, accountId }))} />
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
        <AttachmentPanel
          note="费用凭证必填，选中后立即上传"
          inputRef={dailyExpenseAttachmentInput}
          savedAttachments={savedDailyExpenseAttachments}
          pendingAttachments={pendingDailyExpenseAttachments}
          onChange={onAttachmentsChange}
          onRemoveSaved={onRemoveSavedAttachment}
          onRemovePending={onRemovePendingAttachment}
        />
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
          disabled={
            dailyExpenseSaving || pendingDailyExpenseAttachments.length > 0
          }
        >
          <Check size={16} />
          {dailyExpenseSaving ? "正在保存" : "保存日常费用"}
        </button>
      </div>
    </Modal>
  );
}
