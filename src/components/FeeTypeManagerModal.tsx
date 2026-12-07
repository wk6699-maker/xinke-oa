/**
 * 费用类型管理弹窗：查看费用类型列表，并新增、重命名或删除费用类型。
 */
import type { Dispatch, SetStateAction } from "react";
import { Check, Edit3, Plus, Trash2 } from "lucide-react";
import { Modal } from "./Common";

export default function FeeTypeManagerModal({
  open,
  items,
  canManage,
  editingValue,
  editingName,
  setEditingValue,
  setEditingName,
  onRemove,
  onSaveEdit,
  onAdd,
  onClose,
  onComplete,
}: {
  open: boolean;
  items: string[];
  canManage: boolean;
  editingValue: string | null;
  editingName: string;
  setEditingValue: Dispatch<SetStateAction<string | null>>;
  setEditingName: Dispatch<SetStateAction<string>>;
  onRemove: (value: string) => void;
  onSaveEdit: () => void;
  onAdd: () => void;
  onClose: () => void;
  onComplete: () => void;
}) {
  if (!open) return null;
  return (
    <Modal title="费用类型管理" onClose={onClose}>
      <div className="group-manager compact-item-manager">
        <span className="group-list-label">费用类型（按字符长度自动排序）</span>
        {items.map((type) => (
          <div className="group-row compact-item-card" key={type}>
            <strong title={type}>{type}</strong>
            <div className="group-row-actions">
              <button
                className="icon-btn"
                onClick={() => {
                  setEditingValue(type);
                  setEditingName(type);
                }}
                disabled={!canManage}
                aria-label={`编辑${type}`}
                title="编辑费用类型"
              >
                <Edit3 size={15} />
              </button>
              <button
                className="icon-btn danger"
                onClick={() => onRemove(type)}
                disabled={!canManage}
                aria-label={`删除${type}`}
                title="删除费用类型"
              >
                <Trash2 size={15} />
              </button>
            </div>
          </div>
        ))}
      </div>
      <div className="group-add-form">
        <input
          value={editingName}
          onChange={(e) => setEditingName(e.target.value)}
          disabled={!canManage}
          placeholder={editingValue ? "修改费用类型" : "新增费用类型"}
        />
        <button
          className="secondary-btn"
          onClick={editingValue ? onSaveEdit : onAdd}
          disabled={!canManage}
        >
          {editingValue ? <Check size={15} /> : <Plus size={15} />}
          {editingValue ? "保存修改" : "添加类型"}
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
