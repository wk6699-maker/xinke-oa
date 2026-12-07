/**
 * 日常费用付款弹窗：按费用单据登记付款金额、日期、方式、账户和付款凭证，并显示已登记与未登记金额。
 */
import { useEffect, useRef, useState } from 'react';
import { randomUUID } from '../services/uuid';
import { Check, Paperclip, X } from 'lucide-react';
import type { DailyExpense } from '../types/domain';
import type { InventoryAttachment } from '../types/inventory';
import type { ActualFundsTarget } from '../services/inventoryActualRecovery';
import { fundsDecimalToMinor } from '../services/fundsMoney';
import { InventoryActualFunds } from './InventoryActualFunds';
import { PaymentAccountSelect } from './PaymentAccountSelect';

type Context = { id: string; docId: string; fingerprint: string; amountMinor: number; paidMinor: number; remainingMinor: number; enabled: boolean };
async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, { credentials: 'include', ...(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error === 'FORBIDDEN' ? '没有日常费用付款权限' : result.error || '请求失败');
  return result;
}

export function DailyExpensePayment({ expense, onClose, onSaved }: { expense: DailyExpense | null; onClose: () => void; onSaved: () => void }) {
  const [context, setContext] = useState<Context>();
  const [funding, setFunding] = useState<ActualFundsTarget | null>(null);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  const [method, setMethod] = useState('银行转账');
  const [accountId, setAccountId] = useState('');
  const [note, setNote] = useState('');
  const [attachments, setAttachments] = useState<InventoryAttachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const locked = useRef(false);
  const pending = useRef<{ signature: string; operationId: string } | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setContext(undefined); setError(''); setAttachments([]); setNote(''); setMethod('银行转账'); setDate(new Date().toLocaleDateString('sv-SE'));
    pending.current = undefined;
    if (expense) void request<Context>(`/api/daily-expense-payment?id=${encodeURIComponent(expense.id)}`).then(value => { if (live) { setContext(value); setAmount((value.remainingMinor / 100).toFixed(2)); } }).catch(cause => { if (live) setError((cause as Error).message); });
    return () => { live = false; };
  }, [expense]);
  async function upload(files: FileList | null) {
    if (!files?.length || locked.current) return;
    locked.current = true; setBusy(true); setError('');
    try {
      for (const file of Array.from(files)) {
        const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('读取附件失败')); reader.readAsDataURL(file); });
        const result = await request<{ attachment: InventoryAttachment }>('/api/uploads', { name: file.name, mime: file.type, dataUrl });
        setAttachments(items => [...items, result.attachment]);
      }
    } catch (cause) { setError((cause as Error).message); }
    finally { locked.current = false; setBusy(false); }
  }
  async function submit() {
    if (!context || locked.current) return;
    locked.current = true; setBusy(true); setError('');
    try {
      const amountMinor = fundsDecimalToMinor(amount);
      if (amountMinor <= 0 || amountMinor > context.remainingMinor) throw new Error('付款金额须大于零且不超过未登记金额');
      if (!attachments.length) throw new Error('请上传付款凭证');
      const data = { id: context.id, fingerprint: context.fingerprint, amount, date, method, note, attachments };
      if (context.enabled) {
        const signature = JSON.stringify(data);
        if (pending.current?.signature !== signature) pending.current = { signature, operationId: randomUUID() };
        await request('/api/inventory/commands', { type: 'dailyExpense.pay', data, operationId: pending.current.operationId });
        pending.current = undefined; onClose(); onSaved(); window.dispatchEvent(new Event('finance-approval-changed'));
      } else { setFunding({ type: 'dailyExpense.pay', data, amountMinor, accountId }); onClose(); }
    } catch (cause) { setError((cause as Error).message); }
    finally { locked.current = false; setBusy(false); }
  }
  return <>
    <InventoryActualFunds scope="dailyExpense.pay" target={funding} onClose={() => setFunding(null)} onSaved={onSaved} />
    {expense && <div className="inventory-overlay"><form className="inventory-dialog" role="dialog" aria-modal="true" aria-label="日常费用付款" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <header><h3>日常费用付款</h3><button type="button" aria-label="关闭日常费用付款" title="关闭" disabled={busy} onClick={onClose}><X size={18} /></button></header>
      <p>{expense.docId} · {expense.reimburser}</p>
      {context && <p>费用 {(context.amountMinor / 100).toFixed(2)} · 已登记付款 {(context.paidMinor / 100).toFixed(2)} · 未登记 {(context.remainingMinor / 100).toFixed(2)}</p>}
      {error && <p role="alert" className="inventory-error">{error}</p>}
      {(expense.paymentRecords || []).map(payment => <div key={payment.id}><p>{payment.date} · {payment.method} · {payment.amount.toFixed(2)} · {payment.operatorName || payment.operatorId}</p><div className="record-attachments">{payment.attachments.map(file => <a key={file.id} href={file.url} target="_blank" rel="noreferrer"><Paperclip size={13} />{file.name}</a>)}</div></div>)}
      {context && context.remainingMinor > 0 && <>
        <fieldset disabled={busy}><div className="inventory-fields">
          <label>付款金额<input required type="number" min="0.01" max={context.remainingMinor / 100} step="0.01" value={amount} onChange={event => setAmount(event.target.value)} /></label>
          <label>付款日期<input required type="date" value={date} onChange={event => setDate(event.target.value)} /></label>
          <label>付款方式<PaymentAccountSelect label="日常费用付款方式" value={method} onChange={(next, id) => { setMethod(next); setAccountId(id); }} /></label>
          <label>付款备注<input maxLength={500} value={note} onChange={event => setNote(event.target.value)} /></label>
        </div><label className="secondary-btn attachment-upload-btn"><Paperclip size={15} />付款凭证<input hidden type="file" multiple onChange={event => { void upload(event.target.files); event.target.value = ''; }} /></label><div className="record-attachments">{attachments.map(file => <span key={file.id}><a href={file.url} target="_blank" rel="noreferrer">{file.name}</a><button type="button" title="移除凭证" aria-label={`移除${file.name}`} onClick={() => setAttachments(items => items.filter(item => item.id !== file.id))}><X size={13} /></button></span>)}</div></fieldset>
        <footer><button disabled={busy || !attachments.length}><Check size={16} />{context.enabled ? '提交付款申请' : '选择付款账户'}</button></footer>
      </>}
    </form></div>}
  </>;
}
