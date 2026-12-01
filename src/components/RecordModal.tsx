/**
 * 费用明细弹窗：新增或编辑客户的费用记录，填写单据、费用类型、起止时间、金额与发票要求。
 */
import type { ChangeEvent, Dispatch, RefObject, SetStateAction } from "react";
import { Check } from "lucide-react";
import { Modal } from "./Common";
import { AttachmentPanel } from "./AttachmentPanel";
import { makeDocId, money } from "../services/formatters";
import type { Attachment, Client, PendingAttachment, RecordItem } from "../types/domain";
import { invoiceTypes } from "../../shared/invoice-ledger.mjs";

type RecordDraft = {
  invoiceStatus: string;
  start: string;
  end: string;
  recordDate: string;
  fee: string;
  paid: string;
  paymentDate: string;
  method: string;
  feeType: string;
  employee: string;
  projectName: string;
  note: string;
};

export default function RecordModal({
  recordModal,
  selected,
  formRecord,
  setFormRecord,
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
  onSave,
}: {
  recordModal: RecordItem | "new" | null;
  selected: Client | undefined;
  formRecord: RecordDraft;
  setFormRecord: Dispatch<SetStateAction<RecordDraft>>;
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
  onSave: () => void;
}) {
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
              value={makeDocId(formRecord.recordDate, records)}
              readOnly
            />
          </label>
        )}
        <label>
          费用类型
          <select
            required
            value={formRecord.feeType}
            onChange={(e) =>
              setFormRecord({ ...formRecord, feeType: e.target.value })
            }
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
            value={formRecord.recordDate}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setFormRecord((current) => ({
                ...current,
                recordDate: value,
              }));
            }}
            onInput={(e) => {
              const value = e.currentTarget.value;
              setFormRecord((current) => ({
                ...current,
                recordDate: value,
              }));
            }}
          />
        </label>
        <label>
          结束时间
          <input
            type="date"
            min={formRecord.recordDate || undefined}
            value={formRecord.end}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setFormRecord((current) => ({ ...current, end: value }));
            }}
          />
        </label>
        <label>
          业务经理
          <select
            required
            value={formRecord.employee}
            onChange={(e) =>
              setFormRecord({ ...formRecord, employee: e.target.value })
            }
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
            value={formRecord.fee}
            onChange={(e) =>
              setFormRecord({ ...formRecord, fee: e.target.value })
            }
          />
        </label>
        <label>
          预计支付时间
          <input
            ref={recordPaymentDateInput}
            type="date"
            value={formRecord.paymentDate}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setFormRecord((current) => ({
                ...current,
                paymentDate: value,
              }));
            }}
            onInput={(e) => {
              const value = e.currentTarget.value;
              setFormRecord((current) => ({
                ...current,
                paymentDate: value,
              }));
            }}
          />
        </label>
        <label>
          项目名称
          <input
            value={formRecord.projectName}
            onChange={(e) =>
              setFormRecord({ ...formRecord, projectName: e.target.value })
            }
            placeholder="可选填写项目名称"
          />
        </label>
        <label>
          客户发票要求
          <select
            value={formRecord.invoiceStatus}
            onChange={(event) => setFormRecord({ ...formRecord, invoiceStatus: event.target.value })}
            disabled={!!(recordModal && recordModal !== "new" && recordModal.sourceId)}
          >
            {formRecord.invoiceStatus === 'unknown' && <option value="unknown" disabled>请选择</option>}
            {formRecord.invoiceStatus === 'required' && <option value="required" disabled>需要发票（请选择票种）</option>}
            {Object.entries(invoiceTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            <option value="notRequired">不需要发票</option>
          </select>
        </label>
        <label className="full">
          备注
          <textarea
            rows={3}
            value={formRecord.note}
            onChange={(e) =>
              setFormRecord({ ...formRecord, note: e.target.value })
            }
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
              Number(formRecord.fee || 0) - Number(formRecord.paid || 0),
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
          onClick={onSave}
          disabled={
            recordSaving ||
            pendingAttachments.length > 0 ||
            (recordModal === "new" ? !canCreateFee : !canEditFee)
          }
        >
          <Check size={16} />
          {recordSaving ? "正在保存" : "保存费用明细"}
        </button>
      </div>
    </Modal>
  );
}
