/**
 * 团队成员弹窗：新增或编辑成员的用户名、姓名、联系方式与角色，并可要求首次登录修改密码。
 */
import { Check } from "lucide-react";
import { Modal } from "./Common";
import type { Role } from "../types/domain";

export type UserFormState = {
  name: string;
  username: string;
  email: string;
  phone: string;
  password: string;
  role: Role;
};

export default function UserModal({
  open,
  isNew,
  form,
  onChange,
  roleOptions,
  mustChangeOnFirstLogin,
  onMustChangeChange,
  onSave,
  onClose,
}: {
  open: boolean;
  isNew: boolean;
  form: UserFormState;
  onChange: (next: UserFormState) => void;
  roleOptions: { id: string; name: string }[];
  mustChangeOnFirstLogin: boolean;
  onMustChangeChange: (checked: boolean) => void;
  onSave: () => void;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <Modal
      title={`${isNew ? "添加" : "编辑"}团队成员`}
      onClose={onClose}
    >
      <div className="form-grid">
        <label>
          用户名
          <input
            value={form.username}
            onChange={(e) =>
              onChange({ ...form, username: e.target.value })
            }
          />
        </label>
        <label>
          {isNew ? "初始密码" : "新密码（留空则不修改）"}
          <input
            type="password"
            autoComplete="new-password"
            value={form.password}
            onChange={(e) =>
              onChange({ ...form, password: e.target.value })
            }
          />
        </label>
        <label>
          姓名
          <input
            value={form.name}
            onChange={(e) =>
              onChange({ ...form, name: e.target.value })
            }
          />
        </label>
        <label>
          手机号
          <input
            value={form.phone}
            onChange={(e) =>
              onChange({ ...form, phone: e.target.value })
            }
          />
        </label>
        <label>
          邮箱
          <input
            type="email"
            value={form.email}
            onChange={(e) =>
              onChange({ ...form, email: e.target.value })
            }
          />
        </label>
        <label>
          角色
          <select
            value={form.role}
            onChange={(e) =>
              onChange({ ...form, role: e.target.value as Role })
            }
          >
            {roleOptions.map((group) => (
              <option key={group.id} value={group.name}>
                {group.name}
              </option>
            ))}
          </select>
        </label>
        {isNew && (
          <label className="password-change-option">
            <span>首次登录时要求修改密码</span>
            <input
              type="checkbox"
              checked={mustChangeOnFirstLogin}
              onChange={(e) => onMustChangeChange(e.target.checked)}
            />
            <i />
          </label>
        )}
      </div>
      <div className="modal-actions">
        <button
          className="secondary-btn"
          onClick={onClose}
        >
          取消
        </button>
        <button className="primary-btn" onClick={onSave}>
          <Check size={16} />
          {isNew ? "添加成员" : "保存修改"}
        </button>
      </div>
    </Modal>
  );
}
