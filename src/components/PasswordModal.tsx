/**
 * 修改密码弹窗：供首次登录或密码被重置的用户设置新密码后继续使用系统。
 */
import { Check, ShieldCheck } from "lucide-react";
import { Modal } from "./Common";

export default function PasswordModal({
  open,
  mustChangePassword,
  newPassword,
  onNewPasswordChange,
  confirmPassword,
  onConfirmPasswordChange,
  onSave,
  onClose,
}: {
  open: boolean;
  mustChangePassword: boolean;
  newPassword: string;
  onNewPasswordChange: (value: string) => void;
  confirmPassword: string;
  onConfirmPasswordChange: (value: string) => void;
  onSave: () => void;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <Modal
      title={mustChangePassword ? "首次登录修改密码" : "修改密码"}
      onClose={() => {
        if (!mustChangePassword) onClose();
      }}
    >
      {mustChangePassword && (
        <div className="permission-note">
          <ShieldCheck size={18} />
          <div>
            <strong>请先设置新密码</strong>
            <span>
              首次登录或管理员重置密码后，需要修改密码才能继续使用。
            </span>
          </div>
        </div>
      )}
      <div className="form-grid">
        <label>
          新密码
          <input
            type="password"
            value={newPassword}
            onChange={(e) => onNewPasswordChange(e.target.value)}
            placeholder="至少8位，至少三类字符"
          />
        </label>
        <label>
          确认新密码
          <input
            type="password"
            value={confirmPassword}
            onChange={(e) => onConfirmPasswordChange(e.target.value)}
          />
        </label>
      </div>
      <div className="modal-actions">
        <button className="primary-btn" onClick={onSave}>
          <Check size={16} />
          保存新密码
        </button>
      </div>
    </Modal>
  );
}
