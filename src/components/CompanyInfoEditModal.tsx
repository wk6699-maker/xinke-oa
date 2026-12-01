/**
 * 公司信息记录编辑弹窗：新增或修改公司账号的名称、用户名、密码、网址与备注。
 */
import { Modal } from "./Common";
import type { CompanyInfoEntry } from "../types/domain";

type CompanyInfoDraft = {
  name: string;
  username: string;
  password: string;
  url: string;
  note: string;
};

export default function CompanyInfoEditModal({
  open,
  editingId,
  form,
  passwordConfirm,
  setPasswordConfirm,
  onUpdateField,
  onClose,
  onSave,
}: {
  open: boolean;
  editingId: string | null;
  form: CompanyInfoDraft;
  passwordConfirm: string;
  setPasswordConfirm: (value: string) => void;
  onUpdateField: (field: keyof CompanyInfoEntry, value: string) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  if (!open) return null;
  return (
    <Modal title={editingId ? "编辑信息记录" : "添加信息记录"} onClose={onClose}>
      <div className="form-grid">
        {(["name", "username", "password"] as const).map((field) => (
          <label key={field}>
            {field === "name" ? "名称" : field === "username" ? "用户名" : "密码"}
            <input type="text" autoComplete="off" value={form[field]} onChange={(event) => onUpdateField(field, event.target.value)} />
          </label>
        ))}
        <label>确认密码<input type="text" autoComplete="off" value={passwordConfirm} onChange={(event) => setPasswordConfirm(event.target.value)} /></label>
        {(["url", "note"] as const).map((field) => (
          <label className="company-info-form-full" key={field}>
            {field === "url" ? "网址" : "备注"}
            <input type="text" autoComplete="off" value={form[field]} onChange={(event) => onUpdateField(field, event.target.value)} />
          </label>
        ))}
      </div>
      <div className="modal-actions">
        <button className="secondary-btn" onClick={onClose}>取消</button>
        <button className="primary-btn" onClick={onSave}>保存信息</button>
      </div>
    </Modal>
  );
}
