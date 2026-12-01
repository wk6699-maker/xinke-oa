/**
 * 报销人管理弹窗：维护报销人名单，支持新增、修改与删除。
 */
import type { Dispatch, SetStateAction } from "react";
import { Check, Edit3, Plus, Trash2 } from "lucide-react";
import { Modal } from "./Common";
import { sortTextValues } from "../services/formatters";

export default function ReimburserManagerModal({
  open,
  items,
  canManage,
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
  canManage: boolean;
  editingValue: string | null;
  editingName: string;
  setEditingValue: Dispatch<SetStateAction<string | null>>;
  setEditingName: Dispatch<SetStateAction<string>>;
  removeValue: (kind: "reimburser", value: string) => void;
  saveValue: (kind: "reimburser") => void;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <Modal
      title="报销人管理"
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
                disabled={!canManage}
                aria-label={`编辑${item}`}
                title="编辑报销人"
              >
                <Edit3 size={15} />
              </button>
              <button
                className="icon-btn danger"
                onClick={() => removeValue("reimburser", item)}
                disabled={!canManage}
                aria-label={`删除${item}`}
                title="删除报销人"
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
          disabled={!canManage}
          placeholder={editingValue ? "修改报销人" : "新增报销人"}
        />
        <button
          className="secondary-btn"
          onClick={() => saveValue("reimburser")}
          disabled={!canManage}
        >
          {editingValue ? <Check size={15} /> : <Plus size={15} />}
          {editingValue ? "保存修改" : "添加报销人"}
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
