/**
 * 日常费用类型管理弹窗：查看费用类型列表，并新增、重命名或删除费用类型。
 */
import type { Dispatch, SetStateAction } from "react";
import { Check, Edit3, Plus, Trash2 } from "lucide-react";
import { Modal } from "./Common";
import { sortTextValues } from "../services/formatters";

export default function DailyExpenseTypeManagerModal({
  open,
  items,
  editingValue,
  editingName,
  setEditingValue,
  setEditingName,
  removeValue,
  saveValue,
  onClose,
}: {
  open: boolean;
  items: string[];
  editingValue: string | null;
  editingName: string;
  setEditingValue: Dispatch<SetStateAction<string | null>>;
  setEditingName: Dispatch<SetStateAction<string>>;
  removeValue: (kind: "type", value: string) => void;
  saveValue: (kind: "type") => void;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <Modal
      title="费用类型管理"
      onClose={onClose}
      className="daily-expense-manager-modal"
    >
      <div className="group-manager">
        {sortTextValues(items).map((item) => (
          <div className="group-row" key={item}>
            <strong>{item}</strong>
            <div className="group-row-actions">
              <button
                className="icon-btn"
                onClick={() => {
                  setEditingValue(item);
                  setEditingName(item);
                }}
                aria-label={`编辑${item}`}
                title="编辑费用类型"
              >
                <Edit3 size={15} />
              </button>
              <button
                className="icon-btn danger"
                onClick={() => removeValue("type", item)}
                aria-label={`删除${item}`}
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
          onChange={(event) => setEditingName(event.target.value)}
          placeholder={editingValue ? "修改费用类型" : "新增费用类型"}
        />
        <button className="secondary-btn" onClick={() => saveValue("type")}>
          {editingValue ? <Check size={15} /> : <Plus size={15} />}
          {editingValue ? "保存修改" : "添加类型"}
        </button>
      </div>
      <div className="modal-actions">
        <button className="primary-btn" onClick={onClose}>
          <Check size={16} />
          完成
        </button>
      </div>
    </Modal>
  );
}
