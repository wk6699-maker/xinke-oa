/**
 * 客户类型管理弹窗：查看客户类型列表，并新增、重命名或删除客户类型。
 */
import type { Dispatch, SetStateAction } from "react";
import { Check, Edit3, Plus, Trash2 } from "lucide-react";
import { Modal } from "./Common";
import { compareTextLength } from "../services/formatters";
import type { ClientGroup } from "../types/domain";

export default function ClientTypeManagerModal({
  open,
  groups,
  canManage,
  editingId,
  name,
  setEditingId,
  setName,
  onRemove,
  onSaveEdit,
  onAdd,
  onClose,
  onComplete,
}: {
  open: boolean;
  groups: ClientGroup[];
  canManage: boolean;
  editingId: string | null;
  name: string;
  setEditingId: Dispatch<SetStateAction<string | null>>;
  setName: Dispatch<SetStateAction<string>>;
  onRemove: (id: string) => void;
  onSaveEdit: () => void;
  onAdd: () => void;
  onClose: () => void;
  onComplete: () => void;
}) {
  if (!open) return null;
  return (
    <Modal title="客户类型管理" className="client-type-manager-modal" onClose={onClose}>
      <div className="group-manager">
        <span className="group-list-label">客户类型</span>
        {[...groups].sort((a, b) => compareTextLength(a.name, b.name)).map((group) => (
          <div className="group-row" key={group.id}>
            <strong>{group.name}</strong>
            <div className="group-row-actions">
              <button
                className="icon-btn"
                onClick={() => {
                  setEditingId(group.id);
                  setName(group.name);
                }}
                disabled={!canManage}
                aria-label={`编辑${group.name}`}
                title="编辑客户类型"
              >
                <Edit3 size={15} />
              </button>
              <button
                className="icon-btn danger"
                onClick={() => onRemove(group.id)}
                disabled={!canManage}
                aria-label={`删除${group.name}`}
                title="删除客户类型"
              >
                <Trash2 size={15} />
              </button>
            </div>
          </div>
        ))}
      </div>
      <div className="group-add-form">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={!canManage}
          placeholder={editingId ? "修改客户类型名称" : "新增客户类型名称"}
        />
        <button
          className="secondary-btn"
          onClick={editingId ? onSaveEdit : onAdd}
          disabled={!canManage}
        >
          {editingId ? <Check size={15} /> : <Plus size={15} />}
          {editingId ? "保存修改" : "添加类型"}
        </button>
      </div>
      <div className="modal-actions">
        <button className="primary-btn" onClick={onComplete}>
          <Check size={16} />
          完成
        </button>
      </div>
    </Modal>
  );
}
