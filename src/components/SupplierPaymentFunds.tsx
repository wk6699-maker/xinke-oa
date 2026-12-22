/**
 * 采购付款登记：为采购单登记付款金额、日期、方式与附件，并选择资金账户入账。
 */
import { useEffect, useRef, useState } from 'react';
import { randomUUID } from '../services/uuid';
import { Check, Paperclip, Trash2, X } from 'lucide-react';
import type { InventoryAttachment, InventoryDocument, SupplierPayment } from '../types/inventory';
import type { FundsAccountsData } from '../types/funds';
import type { SupplierPaymentCommand } from '../types/supplierPayment';
import { clearSupplierPaymentRecovery, readSupplierPaymentRecovery, writeSupplierPaymentRecovery } from '../services/supplierPaymentRecovery';
import { fundsDecimalToMinor } from '../services/fundsMoney';
import { purchaseSettlement } from '../services/purchaseSettlement';
import './SupplierPaymentFunds.css';
import { PaymentAccountSelect, accountPaymentMethod } from './PaymentAccountSelect';

async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, { credentials: 'include', method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || '请求失败'), { status: response.status });
  return result;
}

export function SupplierPaymentFunds({ purchase, payment = null, onClose, onSaved }: { purchase: InventoryDocument | null; payment?: SupplierPayment | null; onClose: () => void; onSaved: () => void }) {
  const [userId, setUserId] = useState('');
  const [pending, setPending] = useState<SupplierPaymentCommand>();
  const pendingRef = useRef<SupplierPaymentCommand | undefined>(undefined);
  const locked = useRef(false);
  const [saving, setSaving] = useState(false);
  const [journalError, setJournalError] = useState('');
  const [error, setError] = useState('');
  const [accounts, setAccounts] = useState<FundsAccountsData>();
  const [revision, setRevision] = useState(0);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(() => new Date().toLocaleDateString('sv-SE'));
  const [method, setMethod] = useState('银行转账');
  const [note, setNote] = useState('');
  const [attachments, setAttachments] = useState<InventoryAttachment[]>([]);
  const [accountId, setAccountId] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const active = Boolean(purchase || pending);
  const formLocked = saving || Boolean(pending) || Boolean(journalError);

  useEffect(() => {
    let live = true;
    void request<{ user: { id: string } }>('/api/auth/me').then(({ user }) => {
      if (!live) return;
      setUserId(user.id);
      try {
        const restored = readSupplierPaymentRecovery(sessionStorage, user.id);
        pendingRef.current = restored;
        setPending(restored);
      } catch (cause) { setJournalError((cause as Error).message); }
    }).catch(cause => { if (live) setJournalError((cause as Error).message); });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (pendingRef.current) return;
    setAmount(''); setNote(''); setAttachments([]); setAccountId(''); setError('');
    setDate(new Date().toLocaleDateString('sv-SE')); setMethod('银行转账');
  }, [purchase?.id]);

  useEffect(() => {
    if (!payment) return;
    setAmount(String(payment.amount)); setDate(payment.date); setMethod(payment.method || '银行转账');
    setNote(payment.note || ''); setAttachments(payment.attachments || []); setAccountId(payment.fundsAccountId || payment.accountId || '');
  }, [payment]);

  useEffect(() => {
    if (!active) return;
    let live = true;
    setAccounts(undefined);
    void request<FundsAccountsData>('/api/funds/accounts').then(value => { if (live) setAccounts(value); }).catch(cause => { if (live) setError((cause as Error).message); });
    return () => { live = false; };
  }, [active, revision]);

  async function submit() {
    if (locked.current || journalError || !userId) return;
    locked.current = true; setSaving(true); setError('');
    let sending = false;
    let confirmed = false;
    try {
      if (!pendingRef.current) {
        if (!purchase || !accounts) throw new Error('请等待资金账户加载完成');
        if (!attachments.length) throw new Error('请上传付款附件');
        const available = accounts.accounts.filter(account => account.enabled && account.effectiveRights?.includes('post'));
        if (!available.length) throw new Error('没有可登记收支的启用账户，请先配置资金账户及授权');
        const amountMinor = fundsDecimalToMinor(amount);
        const account = available.find(item => item.id === accountId);
        if (!account) throw new Error('请选择有登记权限的启用账户');
        const allocations = [{ accountId: account.id, amountMinor }];
        if (amountMinor <= 0) throw new Error('付款金额必须大于零');
        const data = { id: purchase.id, version: purchase.version, amount, date, method: accountPaymentMethod(account), note, attachments };
        const command: SupplierPaymentCommand = payment
          ? { type: 'supplierPayment.edit', operationId: randomUUID(), data: { ...data, paymentId: payment.id, expectedUpdatedAt: payment.updatedAt || payment.createdAt }, funds: { version: accounts.version, splits: allocations } }
          : { type: 'supplierPayment.add', operationId: randomUUID(), data, funds: { version: accounts.version, splits: allocations } };
        writeSupplierPaymentRecovery(sessionStorage, userId, command);
        pendingRef.current = command; setPending(command);
      }
      sending = true;
      await request('/api/inventory/commands', pendingRef.current);
      confirmed = true;
      clearSupplierPaymentRecovery(sessionStorage, userId, pendingRef.current!.operationId);
      pendingRef.current = undefined; setPending(undefined);
      onClose(); onSaved();
    } catch (cause) {
      const failure = cause as Error & { status?: number };
      // Only an explicit rejection permits editing; a lost response must replay the original command.
      if (sending && !confirmed && [400, 409].includes(failure.status || 0)) {
        try {
          clearSupplierPaymentRecovery(sessionStorage, userId, pendingRef.current!.operationId);
          pendingRef.current = undefined; setPending(undefined); setRevision(value => value + 1);
        } catch (storageError) { setJournalError((storageError as Error).message); }
      }
      setError(failure.message);
    } finally { locked.current = false; setSaving(false); }
  }

  async function upload(files: File[]) {
    if (locked.current || pendingRef.current || journalError) return;
    locked.current = true; setSaving(true); setError('');
    try {
      for (const file of files) {
        const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file); });
        const result = await request<{ attachment: InventoryAttachment }>('/api/uploads', { name: file.name, mime: file.type, dataUrl });
        setAttachments(current => [...current, result.attachment]);
      }
    } catch (cause) { setError((cause as Error).message); }
    finally { locked.current = false; setSaving(false); }
  }

  if (!active) return journalError ? <p role="alert">{journalError}</p> : null;
  const original = pending?.data;
  const available = accounts?.accounts.filter(account => account.enabled && account.effectiveRights?.includes('post')) || [];
  return <div className="inventory-overlay"><section role="dialog" aria-modal="true" aria-label={payment ? '修改采购付款' : '登记采购付款'} className="inventory-dialog supplier-payment-funds">
    <header><h3>{payment ? '修改采购付款' : '登记采购付款'}</h3><button type="button" aria-label="关闭采购付款" title="关闭" disabled={formLocked} onClick={() => { if (!locked.current && !pendingRef.current) onClose(); }}><X size={18} /></button></header>
    <p className="supplier-payment-context">采购单：{original?.id || purchase?.id}</p>
    {!pending && purchase && <p>未付款：{(Number(purchaseSettlement(purchase)?.debt?.toFixed(2)) + (payment?.amount || 0)).toFixed(2)}{payment ? '（含本笔原金额）' : ''}</p>}
    {(journalError || error) && <p role="alert" className="inventory-error">{journalError || error}</p>}
    {pending && <p role="status">付款结果待确认，请重试原请求。</p>}
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <fieldset disabled={formLocked} className="supplier-payment-fields">
        <div className="inventory-fields">
          <label>本次付款金额<input aria-label="本次付款金额" required type="number" min="0.01" step="0.01" value={original?.amount ?? amount} onChange={event => setAmount(event.target.value)} /></label>
          <label>付款日期<input aria-label="付款日期" required type="date" value={original?.date ?? date} onChange={event => setDate(event.target.value)} /></label>
          <label>付款方式<PaymentAccountSelect value={original?.method ?? method} accounts={accounts} accountId={pending?.funds.splits[0]?.accountId ?? accountId} disabled={formLocked} onChange={(next, id) => { setMethod(next); setAccountId(id); }} /></label>
          <label>付款备注<input aria-label="付款备注" value={original?.note ?? note} onChange={event => setNote(event.target.value)} /></label>
        </div>
        <div className="record-attachments full"><div className="record-attachments-head"><strong>付款附件</strong><button type="button" onClick={() => fileInput.current?.click()}><Paperclip size={15} />添加附件</button><input ref={fileInput} type="file" hidden multiple aria-label="付款附件" onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; if (files.length) void upload(files); }} /></div>
          <div className="attachment-list">{(original?.attachments ?? attachments).map(file => <div className="attachment-item" key={file.id}><a href={file.url} target="_blank" rel="noreferrer">{file.name}</a><button type="button" title="移除付款附件" aria-label={`移除付款附件${file.name}`} onClick={() => setAttachments(current => current.filter(item => item.id !== file.id))}><Trash2 size={14} /></button></div>)}</div>
        </div>
      </fieldset>
      <footer><button disabled={saving || Boolean(journalError) || !userId || (!pending && (!accounts || !available.length))}><Check size={16} />{saving ? '正在确认…' : pending ? '重试原付款' : payment ? '保存修改' : '登记付款'}</button></footer>
    </form>
  </section></div>;
}
