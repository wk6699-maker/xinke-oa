import { Check } from "lucide-react";
import type { ChangeEvent, Dispatch, MutableRefObject, RefObject, SetStateAction } from "react";
import { Modal } from "../Common";
import { AttachmentPanel } from "../AttachmentPanel";
import { apiFetch } from "../../services/apiClient";
import type { Attachment, Client, PendingAttachment } from "../../types/domain";

export type CustomerInfoDraft = {
  name: string;
  note: string;
};

export type CustomerInfoEditorProps = {
  open: boolean;
  editingCustomerInfoId: string | null;
  selected: Client | undefined;
  formCustomerInfo: CustomerInfoDraft;
  setFormCustomerInfo: Dispatch<SetStateAction<CustomerInfoDraft>>;
  closeCustomerInfoModal: () => void;
  saveCustomerInfo: () => void;
  canEditInfoRecord: boolean;
  canCreateInfo: boolean;
  infoAttachmentInput: RefObject<HTMLInputElement | null>;
  infoAttachments: Attachment[];
  setInfoAttachments: Dispatch<SetStateAction<Attachment[]>>;
  infoPendingAttachments: PendingAttachment[];
  setInfoPendingAttachments: Dispatch<SetStateAction<PendingAttachment[]>>;
  infoUploadIds: MutableRefObject<Set<string>>;
  infoPendingIds: MutableRefObject<Set<string>>;
  handleInfoAttachments: (event: ChangeEvent<HTMLInputElement>) => void;
};

export function CustomerInfoEditor({
  open,
  editingCustomerInfoId,
  selected,
  formCustomerInfo,
  setFormCustomerInfo,
  closeCustomerInfoModal,
  saveCustomerInfo,
  canEditInfoRecord,
  canCreateInfo,
  infoAttachmentInput,
  infoAttachments,
  setInfoAttachments,
  infoPendingAttachments,
  setInfoPendingAttachments,
  infoUploadIds,
  infoPendingIds,
  handleInfoAttachments,
}: CustomerInfoEditorProps) {
  if (!open) return null;
  return (
    <Modal
      className="customer-info-edit"
      title={`${editingCustomerInfoId ? "编辑" : "添加"}运维资料 · ${selected?.company ?? ""}`}
      onClose={closeCustomerInfoModal}
    >
      <div className="form-grid">
        <label>
          名称
          <input
            value={formCustomerInfo.name}
            onChange={(e) =>
              setFormCustomerInfo({
                ...formCustomerInfo,
                name: e.target.value,
              })
            }
            placeholder="例如：网络规划、设备配置、施工信息"
          />
        </label>
        <label className="full">
          备注
          <textarea
            rows={10}
            value={formCustomerInfo.note}
            onChange={(e) =>
              setFormCustomerInfo({
                ...formCustomerInfo,
                note: e.target.value,
              })
            }
            placeholder="填写运维资料备注"
          />
        </label>
        <AttachmentPanel
          note=""
          inputRef={infoAttachmentInput}
          savedAttachments={infoAttachments}
          pendingAttachments={infoPendingAttachments}
          onChange={handleInfoAttachments}
          onRemoveSaved={(attachment) => {
            setInfoAttachments((current) =>
              current.filter((file) => file.id !== attachment.id)
            );
            if (infoUploadIds.current.delete(attachment.id)) {
              void apiFetch(`/api/uploads/${encodeURIComponent(attachment.id)}`, {
                method: "DELETE",
              }).catch(() => null);
            }
          }}
          onRemovePending={(id) => {
            infoPendingIds.current.delete(id);
            setInfoPendingAttachments((current) => {
              const item = current.find((file) => file.id === id);
              if (item) URL.revokeObjectURL(item.previewUrl);
              return current.filter((file) => file.id !== id);
            });
          }}
        />
      </div>
      <div className="modal-actions">
        <button className="secondary-btn" onClick={closeCustomerInfoModal}>
          取消
        </button>
        <button
          className="primary-btn"
          onClick={saveCustomerInfo}
          disabled={
            infoPendingAttachments.length > 0 ||
            (editingCustomerInfoId ? !canEditInfoRecord : !canCreateInfo)
          }
        >
          <Check size={16} />
          {editingCustomerInfoId ? "保存修改" : "保存运维资料"}
        </button>
      </div>
    </Modal>
  );
}
