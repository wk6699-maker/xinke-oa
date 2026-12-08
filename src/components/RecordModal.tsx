/**
 * 费用明细弹窗：新增或编辑客户的费用记录，填写单据、费用类型、起止时间、金额与发票要求。
 *
 * 输入状态（票 01：受控输入下沉）由弹窗自己持有：父层只在打开时给一份初始快照
 * initialDraft，连续打字只让本弹窗重渲染；保存时通过 onSubmit 把最终草稿交回父层。
 */
import { useReducer, type ChangeEvent, type RefObject } from "react";
import { Check } from "lucide-react";
import { Modal } from "./Common";
import { AttachmentPanel } from "./AttachmentPanel";
import { recordDraftReducer, type RecordDraft } from "./recordDraft";
import { makeDocId, money } from "../services/formatters";
import type { Attachment, Client, PendingAttachment, RecordItem } from "../types/domain";
import { invoiceTypes } from "../../shared/invoice-ledger.mjs";
import { saveButtonBlocked, saveButtonLabel, saveFeedback } from "./syncFeedback";

export default function RecordModal({
  recordModal,
  selected,
  initialDraft,
  records,
  feeTypes,
  employees,
  recordDateInput,
  recordPaymentDateInput,
  recordAttachmentInput,
  savedAttachments,
  pendingAttachments,
  onAttachmentsChange,
  onRemoveSavedAttachment,
  onRemovePendingAttachment,
  recordSaving,
  canCreateFee,
  canEditFee,
  onClose,
  onSubmit,
}: {
  recordModal: RecordItem | "new" | null;
  selected: Client | undefined;
  initialDraft: RecordDraft;
  records: RecordItem[];
  feeTypes: string[];
  employees: string[];
  recordDateInput: RefObject<HTMLInputElement | null>;
  recordPaymentDateInput: RefObject<HTMLInputElement | null>;
  recordAttachmentInput: RefObject<HTMLInputElement | null>;
  savedAttachments: Attachment[];
  pendingAttachments: PendingAttachment[];
  onAttachmentsChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onRemoveSavedAttachment: (attachment: Attachment) => void;
  onRemovePendingAttachment: (id: string) => void;
  recordSaving: boolean;
  canCreateFee: boolean;
  canEditFee: boolean;
  onClose: () => void;
  onSubmit: (draft: RecordDraft) => void;
}) {
  const [draft, dispatch] = useReducer(recordDraftReducer, initialDraft);
  const setDraft = (patch: Partial<RecordDraft>) => dispatch({ type: "patch", patch });
  /**
   * 保存反馈（票 02 / 缺陷 #15）。
   *
   * 这里没有 error 入参：费用明细的失败文案由父层在弹窗关闭后统一提示，
   * 弹窗自身只表达「请求还在飞」这一件事 —— 与 CostEditModal 的处理一致。
   * 保存期间按钮必须变成「正在同步」并禁用，否则用户看不出请求在飞，会反复点。
   */
  const feedback = saveFeedback(recordSaving, "");
  if (!recordModal) return null;
  return (
    <Modal
      title={
        recordModal === "new"
          ? `添加费用明细 · ${selected?.company ?? ""}`
          : `编辑费用明细 · ${selected?.company ?? ""}`
      }
      onClose={onClose}
      className="record-modal"
    >
      <div className="form-grid record-form-grid">
        {recordModal !== "new" && (
          <label>
            单据ID
            <input value={recordModal.docId} readOnly />
          </label>
        )}
        {recordModal === "new" && (
          <label>
            单据ID
            <input
              value={makeDocId(draft.recordDate, records)}
              readOnly
            />
          </label>
        )}
        <label>
          费用类型
          <select
            required
            value={draft.feeType}
            onChange={(e) => setDraft({ feeType: e.target.value })}
          >
            <option value="" disabled>
              请选择费用类型
            </option>
            {feeTypes.map((type) => (
              <option key={type}>{type}</option>
            ))}
          </select>
        </label>
        <label>
          开始时间
          <input
            ref={recordDateInput}
            type="date"
            value={draft.recordDate}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setDraft({ recordDate: value });
            }}
            onInput={(e) => {
              const value = e.currentTarget.value;
              setDraft({ recordDate: value });
            }}
          />
        </label>
        <label>
          结束时间
          <input
            type="date"
            min={draft.recordDate || undefined}
            value={draft.end}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setDraft({ end: value });
            }}
          />
        </label>
        <label>
          业务经理
          <select
            required
            value={draft.employee}
            onChange={(e) => setDraft({ employee: e.target.value })}
          >
            <option value="" disabled>
              请选择业务经理
            </option>
            {employees.map((employee) => (
              <option key={employee} value={employee}>
                {employee}
              </option>
            ))}
          </select>
        </label>
        <label>
          费用金额（元）
          <input
            type="number"
            min="0"
            value={draft.fee}
            onChange={(e) => setDraft({ fee: e.target.value })}
          />
        </label>
        <label>
          预计支付时间
          <input
            ref={recordPaymentDateInput}
            type="date"
            value={draft.paymentDate}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setDraft({ paymentDate: value });
            }}
            onInput={(e) => {
              const value = e.currentTarget.value;
              setDraft({ paymentDate: value });
            }}
          />
        </label>
        <label>
          项目名称
          <input
            value={draft.projectName}
            onChange={(e) => setDraft({ projectName: e.target.value })}
            placeholder="可选填写项目名称"
          />
        </label>
        <label>
          客户发票要求
          <select
            value={draft.invoiceStatus}
            onChange={(event) => setDraft({ invoiceStatus: event.target.value })}
            disabled={!!(recordModal && recordModal !== "new" && recordModal.sourceId)}
          >
            {draft.invoiceStatus === 'unknown' && <option value="unknown" disabled>请选择</option>}
            {draft.invoiceStatus === 'required' && <option value="required" disabled>需要发票（请选择票种）</option>}
            {Object.entries(invoiceTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            <option value="notRequired">不需要发票</option>
          </select>
        </label>
        <label className="full">
          备注
          <textarea
            rows={3}
            value={draft.note}
            onChange={(e) => setDraft({ note: e.target.value })}
            placeholder="填写服务内容或收款备注"
          />
        </label>
        <AttachmentPanel
          note="选中后立即上传"
          inputRef={recordAttachmentInput}
          savedAttachments={savedAttachments}
          pendingAttachments={pendingAttachments}
          onChange={onAttachmentsChange}
          onRemoveSaved={onRemoveSavedAttachment}
          onRemovePending={onRemovePendingAttachment}
        />
      </div>
      <div className="calc-box">
        <strong>
          未支付{" "}
          {money(
            Math.max(
              0,
              Number(draft.fee || 0) - Number(draft.paid || 0),
            ),
          )}
        </strong>
      </div>
      <div className="modal-actions">
        <button
          className="secondary-btn"
          onClick={onClose}
          disabled={recordSaving}
        >
          取消
        </button>
        <button
          className="primary-btn"
          onClick={() => onSubmit(draft)}
          disabled={
            saveButtonBlocked(feedback) ||
            pendingAttachments.length > 0 ||
            (recordModal === "new" ? !canCreateFee : !canEditFee)
          }
        >
          <Check size={16} />
          {saveButtonLabel(feedback, "保存费用明细")}
        </button>
      </div>
    </Modal>
  );
}
