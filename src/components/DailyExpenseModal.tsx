/**
 * 日常费用录入弹窗：添加或修改日常费用的时间、费用类型、报销人、金额、付款账户与费用凭证。
 *
 * 添加时多一个「付款状态」下拉（照工资登记弹窗的款项状态长）：选未付款就不渲染付款账户，
 * 这条费用先记着，不产生任何付款动作；选已付款就当场展开付款账户，保存时与费用一起登记首笔付款。
 * 编辑时不出现任何付款控件——付款状态只在登记这一刻选一次，明细只能由「登记付款」产生。
 */
import type { ChangeEvent, Dispatch, RefObject, SetStateAction } from "react";
import { Check } from "lucide-react";
import { Modal } from "./Common";
import { AttachmentPanel } from "./AttachmentPanel";
import { PaymentAccountSelect } from "./PaymentAccountSelect";
import type { DailyExpenseFormDraft, DailyExpensePaymentMode } from "../services/dailyExpensePaymentDraft";
import type { Attachment, DailyExpense, PendingAttachment } from "../types/domain";

export type DailyExpenseDraft = DailyExpenseFormDraft;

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
  canPay,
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
  /** 有「登记日常费用付款」权限才可选已付款；没有就只留下未付款并对着一行提示。 */
  canPay: boolean;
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
        {dailyExpenseModal === "new" && (
          <label>
            付款状态
            <select
              aria-label="日常费用付款状态"
              value={formDailyExpense.payMode}
              onChange={(event) =>
                setFormDailyExpense((current) => ({
                  ...current,
                  payMode: event.target.value as DailyExpensePaymentMode,
                }))
              }
            >
              <option value="unpaid">未付款</option>
              <option value="paid" disabled={!canPay}>已付款</option>
            </select>
            {!canPay && (
              <span className="payroll-payment-mode-hint" role="note">无登记日常费用付款权限</span>
            )}
          </label>
        )}
        {(dailyExpenseModal !== "new" || formDailyExpense.payMode === "paid") && (
          <label>
            付款账户
            <PaymentAccountSelect required={false} label="日常费用付款账户" accountId={formDailyExpense.accountId} value={formDailyExpense.method} onChange={(method, accountId) => setFormDailyExpense(current => ({ ...current, method, accountId }))} />
          </label>
        )}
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
          note={
            dailyExpenseModal === "new" && formDailyExpense.payMode === "paid"
              ? "费用凭证同时作为付款凭证，必填，选中后立即上传"
              : "费用凭证必填，选中后立即上传"
          }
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
