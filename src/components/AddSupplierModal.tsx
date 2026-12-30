/**
 * 成本弹窗里「添加上下游」的弹窗：名称、联系人、联系电话。
 * 业务动作可以由调用方传入（保存后把新上下游选回成本单），也可以直接发起 supplier.save 命令。
 */
import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { Modal } from './Common';

export type NewSupplierInput = { name: string; contact: string; phone: string };
export type NewSupplierResult = { name: string; contact?: string; phone?: string };

export function AddSupplierModal({
  initialName = '',
  busy = false,
  onClose,
  onSubmit,
}: {
  initialName?: string;
  busy?: boolean;
  onClose: () => void;
  onSubmit: (input: NewSupplierInput) => Promise<boolean>;
}) {
  const [name, setName] = useState(initialName);
  const [contact, setContact] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const disabled = busy || saving;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (disabled) return;
    const trimmed = name.trim();
    if (!trimmed) { setError('请填写上下游名称'); return; }
    setSaving(true);
    setError('');
    try {
      const saved = await onSubmit({ name: trimmed, contact: contact.trim(), phone: phone.trim() });
      if (saved) onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '新增上下游失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="添加上下游" className="supplier-add-modal" backdropClassName="cost-nested-backdrop" onClose={() => { if (!disabled) onClose(); }}>
      <form className="supplier-add-modal-form" onSubmit={e => void submit(e)}>
        <label>
          名称
          <input required value={name} onChange={event => setName(event.target.value)} disabled={disabled} placeholder="请输入上下游名称" autoFocus />
        </label>
        <label>
          联系人
          <input value={contact} onChange={event => setContact(event.target.value)} disabled={disabled} placeholder="请输入联系人" />
        </label>
        <label>
          联系电话
          <input value={phone} onChange={event => setPhone(event.target.value)} disabled={disabled} placeholder="请输入联系电话" />
        </label>
        {error && <p role="alert" className="supplier-add-modal-error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="secondary-btn" disabled={disabled} onClick={onClose}>取消</button>
          <button type="submit" className="primary-btn" disabled={disabled}>{saving ? '保存中…' : '保存'}</button>
        </div>
      </form>
    </Modal>
  );
}
