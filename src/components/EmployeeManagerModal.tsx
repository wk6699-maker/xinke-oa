/**
 * 业务经理管理弹窗：查看业务经理列表，并新增、重命名或删除业务经理。
 */
import type { Dispatch, SetStateAction } from "react";
import { Check, Edit3, Plus, Trash2 } from "lucide-react";
import { Modal } from "./Common";
import { sortTextValues } from "../services/formatters";

export default function EmployeeManagerModal({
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
    <Modal title="业务经理管理" onClose={onClose}>
      <div className="group-manager employee-manager">
        <span className="group-list-label">业务经理（按姓名长度排序）</span>
        {sortTextValues(items).map((employee) => (
          <div className="group-row employee-manager-row" key={employee}>
            <strong title={employee}>{employee}</strong>
            <div className="group-row-actions">
              <button
                className="icon-btn"
                onClick={() => {
                  setEditingValue(employee);
                  setEditingName(employee);
                }}
                disabled={!canManage}
                aria-label={`编辑${employee}`}
                title="编辑业务经理"
              >
                <Edit3 size={15} />
              </button>
              <button
                className="icon-btn danger"
                onClick={() => onRemove(employee)}
                disabled={!canManage}
                aria-label={`删除${employee}`}
                title="删除业务经理"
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
          placeholder={editingValue ? "修改业务经理姓名" : "新增业务经理姓名"}
        />
        <button
          className="secondary-btn"
          onClick={editingValue ? onSaveEdit : onAdd}
          disabled={!canManage}
        >
          {editingValue ? <Check size={15} /> : <Plus size={15} />}
          {editingValue ? "保存修改" : "添加业务经理"}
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
