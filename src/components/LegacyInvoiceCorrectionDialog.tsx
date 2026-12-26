/**
 * 历史发票登记更正弹窗：修改发票号码、日期、数量、金额、票种并填写更正原因、补充附件。
 */
import { useRef, useState, type FormEvent } from 'react';
import { Paperclip, X } from 'lucide-react';
import { Modal } from './Common';
import type { InventoryAttachment, InventoryData, InvoiceEntry, InvoiceEntryVersion } from '../types/inventory';
import { invoiceTypes } from '../../shared/invoice-ledger.mjs';

type Props = { entry: InvoiceEntry & InvoiceEntryVersion; data: InventoryData; busy: boolean; error: string; onClose: () => void; onSave: (payload: unknown) => Promise<boolean>; onUpload: (files: FileList) => Promise<InventoryAttachment[]> };

export function LegacyInvoiceCorrectionDialog({ entry, data, busy, error, onClose, onSave, onUpload }: Props) {
  const [form, setForm] = useState({ date: entry.date, number: entry.number, quantity: String(entry.quantity ?? ''), amount: entry.amount.toFixed(2), note: entry.note, reason: '', invoiceType: entry.invoiceType || 'vat1General' });
  const [files, setFiles] = useState(entry.attachments || []);
  const [uploading, setUploading] = useState(false);
  const [localError, setLocalError] = useState('');
  const pending = useRef<{ key: string; payload: unknown } | null>(null);
  const disabled = busy || uploading;
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (disabled) return;
    const key = JSON.stringify({ form, files });
    if (pending.current?.key !== key) pending.current = { key, payload: { ...form, attachments: files, entryId: entry.id, entryVersion: entry.version ?? 1, version: data.documents.find(item => item.id === entry.documentId)?.version } };
    if (await onSave(pending.current.payload)) onClose();
  };
  return <Modal title="更正发票登记" onClose={() => { if (!disabled) onClose(); }}>
    <form className="invoice-form" onSubmit={save}>
      <p>{entry.standalone ? entry.partyName : entry.documentId} · {entry.productName || data.products.find(item => item.id === entry.productId)?.name}</p>
      <fieldset disabled={disabled}>
        <div className="invoice-form-grid">
          {([['number', '发票号码', 'text'], ['date', '发票日期', 'date'], ['quantity', '登记商品数量', 'number'], ['amount', '发票金额', 'number']] as const).map(([key, label, type]) => <label key={key}>{label}<input required={!(entry.standalone && key === 'quantity')} type={type} maxLength={key === 'number' ? 100 : undefined} min={type === 'number' ? '0' : undefined} step={key === 'amount' ? '0.01' : key === 'quantity' ? entry.standalone ? '0.001' : 10 ** -(data.products.find(item => item.id === entry.productId)?.precision ?? 3) : undefined} value={form[key]} onChange={event => setForm({ ...form, [key]: event.target.value })} /></label>)}
          {entry.standalone && <label>发票票种<select value={form.invoiceType} onChange={event => setForm({ ...form, invoiceType: event.target.value })}>{Object.entries(invoiceTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>}
        </div>
        <label>备注<input required maxLength={500} value={form.note} onChange={event => setForm({ ...form, note: event.target.value })} /></label>
        <label>更正原因<input required maxLength={500} value={form.reason} onChange={event => setForm({ ...form, reason: event.target.value })} /></label>
        <label className="invoice-upload"><Paperclip size={16} />添加附件<input type="file" multiple onChange={async event => { const input = event.target.files; event.target.value = ''; if (!input) return; setUploading(true); setLocalError(''); try { const uploaded = await onUpload(input); setFiles(current => [...current, ...uploaded]); } catch (cause) { setLocalError((cause as Error).message); } finally { setUploading(false); } }} /></label>
        <div className="invoice-files">{files.map(file => <span key={file.id}><a href={file.url} target="_blank" rel="noreferrer">{file.name}</a><button type="button" className="icon-btn" aria-label={`移除${file.name}`} onClick={() => setFiles(files.filter(item => item.id !== file.id))}><X size={14} /></button></span>)}</div>
      </fieldset>
      {(localError || error) && <p role="alert">{localError || error}</p>}
      <footer><button disabled={disabled}>{disabled ? '处理中…' : '保存更正'}</button></footer>
    </form>
  </Modal>;
}
