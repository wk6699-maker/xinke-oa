/**
 * 保存权限前的确认弹窗：提示当前角色权限修改并等待用户确认。
 */
import { Check, X } from "lucide-react";

export default function PermissionSaveConfirmModal({
  open,
  onClose,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  if (!open) return null;
  return (
    <div
      className="modal-backdrop confirm-backdrop"
      onMouseDown={onClose}
    >
      <div
        className="modal confirm-modal"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <h3>确认保存</h3>
          <button
            className="icon-btn"
            onClick={onClose}
            aria-label="关闭确认"
          >
            <X size={18} />
          </button>
        </div>
        <p className="confirm-message">确认保存当前角色的权限修改吗？</p>
        <div className="modal-actions">
          <button
            className="secondary-btn"
            onClick={onClose}
          >
            取消
          </button>
          <button
            className="primary-btn"
            onClick={onConfirm}
          >
            <Check size={16} />
            确认保存
          </button>
        </div>
      </div>
    </div>
  );
}
