/**
 * 登记工资付款弹窗：先拉只读上下文（应发/已登记/未登记与指纹），再登记一笔付款。
 * 指纹按整条记录计算，所以每次打开与每次登记成功后都要重新拉上下文。
 */
import { useEffect, useRef, useState } from 'react';
import { Check, Paperclip, Pencil, Plus, Trash2, X } from 'lucide-react';
import { Modal, ScrollableRecords } from './Common';
import { PaymentAccountSelect } from './PaymentAccountSelect';
import { fundsDecimalToMinor, fundsMinorToDecimal } from '../services/fundsMoney';
import { randomUUID } from '../services/uuid';
import type { InventoryAttachment } from '../types/inventory';
import type { PayrollRecord } from '../types/payroll';
import { pickedFiles } from '../services/payrollAttachments';
import { payrollPaymentStatusLabels } from '../services/payrollPayments';
import './PayrollPanel.css';

// 明细行与汇总同源：都来自一次上下文读取，弹窗里不会出现汇总已刷新、明细还旧的情况。
export type PayrollPaymentHistoryRow = {
  id: string;
  date: string;
  amount: number;
  method: string;
  note?: string;
  attachments?: { id: string; name: string; url: string }[];
  operatorId?: string;
  operatorName?: string;
  status: 'pending' | 'verified' | 'rejected';
  recordNumber?: string;
  // 票 07：明细行带上原账户，编辑时按原账户回填。
  accountId?: string;
  // 票 26：明细行带上账户名称，表格「方式」列直接显示真实账户。
  accountName?: string;
};

export type PayrollPaymentContext = { id: string; docId: string; amountMinor: number; paidMinor: number; remainingMinor: number; fingerprint: string; history?: PayrollPaymentHistoryRow[] };

export type PayrollPaymentDraft = {
  amount: string;
  date: string;
  method: string;
  accountId: string;
  note: string;
  attachments: InventoryAttachment[];
};

export const emptyPayrollPaymentDraft = (amount = ''): PayrollPaymentDraft => ({
  amount, date: new Date().toLocaleDateString('sv-SE'), method: '银行转账', accountId: '', note: '', attachments: [],
});

// 与工资面板的金额口径一致：先精确转成两位小数，再加千分位。
const money = (minor: number) => fundsMinorToDecimal(minor).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

// 前端只做友好提示：服务端仍会按「指纹 → 金额 → 方式 → 账户类型 → 日期」重算一遍。
// 这里只管「填错了」：金额格式与上限。这类问题边填边提示才有意义，所以它同时压住提交按钮。
export function payrollPaymentIssue(draft: PayrollPaymentDraft, context: PayrollPaymentContext, originalMinor = 0): string {
  // 空金额属于「还没填完」，不是「填错了」：新开表单金额本就是空的，此时报格式错等于一进就红字。
  if (!draft.amount.trim()) return '';
  let amountMinor: number;
  try { amountMinor = fundsDecimalToMinor(draft.amount); } catch { return '付款金额须为最多两位小数的金额'; }
  if (amountMinor <= 0) return '付款金额须大于零';
  // 票 07：修改已入账的一笔时，可改到的上限是「未登记金额 + 这笔原来的金额」。
  const availableMinor = context.remainingMinor + originalMinor;
  if (amountMinor > availableMinor) return `付款金额不得超过未登记金额 ${money(availableMinor)}`;
  return '';
}

// 「还没填完」不算错：一进表单账户、日期、凭证本来就空着，此时弹红字只是噪音。
// 这些只在点提交时统一提示，按钮保持可点，让用户点得下去、再被告知还差什么。
export function payrollPaymentMissing(draft: PayrollPaymentDraft): string {
  if (!draft.accountId) return '请选择付款账户';
  if (!draft.date) return '请选择付款日期';
  if (!draft.attachments.length) return '请上传付款凭证';
  return '';
}

// 提交前的完整校验：先看填错了没有，再看填完没有。
export function payrollPaymentSubmitIssue(draft: PayrollPaymentDraft, context: PayrollPaymentContext, originalMinor = 0): string {
  return payrollPaymentIssue(draft, context, originalMinor) || payrollPaymentMissing(draft);
}

export function PayrollPaymentForm({ record, context, loaded, history, draft, busy, error, canSubmit, formOpen, editingPaymentId, canEditPayment = false, canDeletePayment = false, onOpenForm, onCancelForm, onEditPayment, onDeletePayment, onChange, onUpload, onRemoveAttachment, onClose, onSubmit }: {
  record: Pick<PayrollRecord, 'id' | 'employeeName' | 'month'> & { note?: string };
  context: Pick<PayrollPaymentContext, 'amountMinor' | 'paidMinor' | 'remainingMinor'>;
  /** 付款上下文是否已到。未到时入口按钮照样渲染、只是禁用，避免用例与用户点空。 */
  loaded: boolean;
  history: PayrollPaymentHistoryRow[];
  draft: PayrollPaymentDraft;
  busy: boolean;
  error: string;
  canSubmit: boolean;
  formOpen: boolean;
  /** 票 07：正在修改哪一笔已入账付款；空表示新登记。 */
  editingPaymentId?: string;
  canEditPayment?: boolean;
  canDeletePayment?: boolean;
  onOpenForm: () => void;
  onCancelForm: () => void;
  onEditPayment?: (payment: PayrollPaymentHistoryRow) => void;
  onDeletePayment?: (payment: PayrollPaymentHistoryRow) => void;
  onChange: (patch: Partial<PayrollPaymentDraft>) => void;
  onUpload: (files: File[]) => void;
  onRemoveAttachment: (id: string) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  // 入口按钮在上下文到位前就渲染：上下文回来才知道还有没有未登记金额，
  // 但「按钮不存在」会让点它的用例与用户都点空，禁用比消失更稳。
  const canRegister = !loaded || context.remainingMinor > 0;
  const showActions = canEditPayment || canDeletePayment;
  const editing = Boolean(editingPaymentId);
  return <Modal title={editing ? '修改工资付款' : '登记工资付款'} onClose={() => { if (!busy) onClose(); }} className="payroll-modal payroll-editor payroll-payment-dialog">
    <div className="payroll-editor-body">
      <p className="payroll-payment-target">{record.employeeName} · {record.month} 工资</p>
      <div className="payroll-payment-figures" aria-live="polite">
        <span>应发<strong>¥{money(context.amountMinor)}</strong></span>
        <span>已登记<strong>¥{money(context.paidMinor)}</strong></span>
        <span className="remaining">未登记<strong>¥{money(context.remainingMinor)}</strong></span>
      </div>
      {error && !formOpen && <p className="payroll-error" role="alert">{error}</p>}
      <ScrollableRecords className="inventory-table-wrap payroll-payment-history"><table className="payroll-payment-list" aria-label="工资付款明细表"><thead><tr>
        {['付款日期', '金额', '方式', '备注', '附件', '经办人', '状态', ...(showActions ? ['操作'] : [])].map(label => <th key={label}>{label}</th>)}
      </tr></thead><tbody>
        {history.map(payment => <tr key={payment.id}>
          <td>{payment.date}</td>
          <td>{payment.amount.toFixed(2)}</td>
          <td>{payment.accountName || payment.accountId || '-'}</td>
          <td>{record.note?.trim() || '-'}</td>
          <td><div className="record-attachments">{payment.attachments?.length ? payment.attachments.map(file => <a key={file.id} href={file.url} target="_blank" rel="noreferrer" title={file.name}><Paperclip size={13} />{file.name}</a>) : <span>-</span>}</div></td>
          <td>{payment.operatorName || payment.operatorId || '-'}</td>
          <td className={payment.status === 'rejected' ? 'funds-rejected-status' : ''}>{payrollPaymentStatusLabels[payment.status]}</td>
          {showActions && <td><div className="cost-payment-history-actions">
            {canEditPayment && <button type="button" className="icon-btn" disabled={busy} title="修改付款记录" aria-label={`修改工资付款 ${payment.date}`} onClick={() => onEditPayment?.(payment)}><Pencil size={15} /></button>}
            {canDeletePayment && <button type="button" className="icon-btn danger" disabled={busy} title="删除付款记录" aria-label={`删除工资付款 ${payment.date}`} onClick={() => onDeletePayment?.(payment)}><Trash2 size={15} /></button>}
          </div></td>}
        </tr>)}
        {!history.length && <tr><td colSpan={showActions ? 8 : 7} className="inventory-empty">暂无付款记录</td></tr>}
      </tbody></table></ScrollableRecords>
      {!formOpen && canRegister && <div className="payroll-payment-actions"><button type="button" className="secondary-btn payroll-payment-add" disabled={busy || !loaded} onClick={onOpenForm}><Plus size={15} />登记付款</button></div>}
      {formOpen && <form onSubmit={event => { event.preventDefault(); if (canSubmit) onSubmit(); }}>
        <fieldset disabled={busy} className="payroll-section"><legend>付款信息</legend>
          <div className="payroll-form">
            {/* 票 07：修改一笔时上限是「未登记 + 这笔原来的金额」，否则把多笔并成一笔会被浏览器挡住。 */}
            <label>付款金额<input required aria-label="工资付款金额" type="number" min="0.01" max={(context.remainingMinor + (editingPaymentId ? Math.round((history.find(payment => payment.id === editingPaymentId)?.amount ?? 0) * 100) : 0)) / 100} step="0.01" value={draft.amount} onFocus={event => event.target.select()} onChange={event => onChange({ amount: event.target.value })} /></label>
            <label>付款日期<input required aria-label="工资付款日期" type="date" value={draft.date} onChange={event => onChange({ date: event.target.value })} /></label>
            <label>付款方式<PaymentAccountSelect label="工资付款方式" value={draft.method} accountId={draft.accountId} disabled={busy} onChange={(method, accountId) => onChange({ method, accountId })} /></label>
            <label>付款备注<input maxLength={500} value={draft.note} onChange={event => onChange({ note: event.target.value })} /></label>
          </div>
          <div className="payroll-payment-upload">
            {/* label 包裹隐藏 input 才能把点击转给文件选择框；span 包裹点不动。 */}
            <label className="secondary-btn attachment-upload-btn"><Paperclip size={15} />付款凭证<input hidden type="file" multiple aria-label="上传工资付款凭证" onChange={event => {
              onUpload(pickedFiles(event.target));
            }} /></label>
            {/* 没有附件时不渲染空框：.record-attachments 自带边框与底色，空着就是一个空方块。 */}
            {draft.attachments.length > 0 && <div className="record-attachments">{draft.attachments.map(file => <span key={file.id}><a href={file.url} target="_blank" rel="noreferrer">{file.name}</a><button type="button" className="icon-btn" title="移除凭证" aria-label={`移除${file.name}`} onClick={() => onRemoveAttachment(file.id)}><X size={13} /></button></span>)}</div>}
          </div>
        </fieldset>
        <div className="payroll-editor-footer">
          {error && <p className="payroll-error" role="alert">{error}</p>}
          <div className="modal-actions">
            <button type="button" className="small-btn" disabled={busy} onClick={onCancelForm}>取消</button>
            <button className="primary small-btn" disabled={busy || !canSubmit}>{busy ? (editing ? '保存中...' : '登记中...') : editing ? <><Check size={15} />保存修改</> : <><Check size={15} />登记付款</>}</button>
          </div>
        </div>
      </form>}
    </div>
    <div className="payroll-editor-footer">
      <div className="modal-actions">
        <button type="button" className="small-btn" disabled={busy} onClick={onClose}>关闭</button>
      </div>
    </div>
  </Modal>;
}

export function PayrollPaymentDialog({ record, apiFetch, onClose, onSaved, canEditPayment = false, canDeletePayment = false }: {
  record: PayrollRecord;
  apiFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
  canEditPayment?: boolean;
  canDeletePayment?: boolean;
}) {
  const [context, setContext] = useState<PayrollPaymentContext>();
  const [draft, setDraft] = useState<PayrollPaymentDraft>(() => emptyPayrollPaymentDraft());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // 登记成功后表单收起、弹窗留着：用户能立刻看到刚记下的那一笔进了明细。
  const [formOpen, setFormOpen] = useState(false);
  // 票 07：正在修改哪一笔已入账付款；为空表示新登记。
  const [editing, setEditing] = useState<PayrollPaymentHistoryRow | null>(null);
  const locked = useRef(false);
  // 同一份表单内容重试复用同一个操作 ID；内容变化才换新，避免重复登记两笔。
  const pending = useRef<{ signature: string; operationId: string } | undefined>(undefined);
  async function refresh() {
    const response = await apiFetch(`/api/payroll/payment?id=${encodeURIComponent(record.id)}`);
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || '工资付款上下文加载失败');
    setContext(body);
    setDraft(current => ({ ...current, amount: current.amount || fundsMinorToDecimal(body.remainingMinor) }));
    return body as PayrollPaymentContext;
  }
  useEffect(() => {
    let live = true;
    setContext(undefined); setError(''); setFormOpen(false); setEditing(null); pending.current = undefined;
    apiFetch(`/api/payroll/payment?id=${encodeURIComponent(record.id)}`).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || '工资付款上下文加载失败');
      if (!live) return;
      setContext(body);
      setDraft(emptyPayrollPaymentDraft(fundsMinorToDecimal(body.remainingMinor)));
    }).catch(reason => { if (live) setError(reason instanceof Error ? reason.message : '工资付款上下文加载失败'); });
    return () => { live = false; };
  }, [record.id, apiFetch]);
  async function upload(files: File[]) {
    if (!files.length || locked.current) return;
    locked.current = true; setBusy(true); setError('');
    try {
      for (const file of files) {
        const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('读取附件失败')); reader.readAsDataURL(file); });
        const response = await apiFetch('/api/uploads', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: file.name, mime: file.type, dataUrl }) });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || '上传凭证失败');
        setDraft(current => ({ ...current, attachments: [...current.attachments, body.attachment as InventoryAttachment] }));
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : '上传凭证失败'); }
    finally { locked.current = false; setBusy(false); }
  }
  function openEdit(payment: PayrollPaymentHistoryRow) {
    if (!context || locked.current) return;
    setEditing(payment);
    setError('');
    setFormOpen(true);
    setDraft({
      amount: fundsMinorToDecimal(Math.round(payment.amount * 100)),
      date: payment.date,
      method: payment.method,
      accountId: payment.accountId || '',
      note: payment.note || '',
      attachments: (payment.attachments || []).map(file => ({ ...file } as InventoryAttachment)),
    });
  }
  async function remove(payment: PayrollPaymentHistoryRow) {
    if (!context || locked.current) return;
    if (!window.confirm(`确定删除这笔 ${payment.amount.toFixed(2)} 元的工资付款吗？删除后原资金分录作废、账户余额同步恢复。`)) return;
    locked.current = true; setBusy(true); setError('');
    try {
      const fresh = await refresh();
      const response = await apiFetch('/api/payroll/commands', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
        type: 'payroll.payment.delete', operationId: randomUUID(),
        data: { id: fresh.id, paymentId: payment.id, fingerprint: fresh.fingerprint },
      }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || '删除付款失败');
      setFormOpen(false); setEditing(null); pending.current = undefined;
      await refresh();
      await onSaved();
    } catch (reason) { setError(reason instanceof Error ? reason.message : '删除付款失败'); }
    finally { locked.current = false; setBusy(false); }
  }
  async function submit() {
    if (!context || locked.current) return;
    // 点提交时才把「还没填完」一并算进来：账户、日期、凭证缺哪样就提示哪样。
    const originalMinor = editing ? Math.round(editing.amount * 100) : 0;
    const issue = payrollPaymentSubmitIssue(draft, context, originalMinor);
    if (issue) { setError(issue); return; }
    locked.current = true; setBusy(true); setError('');
    try {
      // 提交前重拉上下文：指纹按整条记录算，期间任何改动都会让服务端拒绝。
      const fresh = await refresh();
      if (fresh.fingerprint !== context.fingerprint) throw new Error('数据已变化，请刷新后重试');
      const data = { id: fresh.id, fingerprint: fresh.fingerprint, amount: Number(draft.amount), date: draft.date, method: draft.method, accountId: draft.accountId, note: draft.note, attachments: draft.attachments };
      const type = editing ? 'payroll.payment.edit' : 'payroll.payment.register';
      const payload = editing ? { ...data, paymentId: editing.id } : data;
      const signature = JSON.stringify({ type, data: payload });
      if (pending.current?.signature !== signature) pending.current = { signature, operationId: randomUUID() };
      const response = await apiFetch('/api/payroll/commands', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, operationId: pending.current.operationId, data: payload }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || (editing ? '修改付款失败' : '登记付款失败'));
      pending.current = undefined;
      // 保存后：表单收起、弹窗留着，并重拉上下文让明细与汇总一起更新。
      setFormOpen(false);
      setEditing(null);
      setDraft(emptyPayrollPaymentDraft());
      await refresh();
      await onSaved();
    } catch (reason) { setError(reason instanceof Error ? reason.message : editing ? '修改付款失败' : '登记付款失败'); }
    finally { locked.current = false; setBusy(false); }
  }
  // 这里只拦「填错了」：金额格式与上限。账户、日期、凭证空着不压按钮，点提交时由 submit 统一提示。
  const issue = context ? payrollPaymentIssue(draft, context, editing ? Math.round(editing.amount * 100) : 0) : '';
  return <PayrollPaymentForm record={record} context={context || { amountMinor: 0, paidMinor: 0, remainingMinor: 0 }} loaded={Boolean(context)}
    history={context?.history || []}
    draft={draft}
    busy={busy} error={error || (context ? '' : '正在加载工资付款信息')} canSubmit={Boolean(context) && !issue && !busy}
    formOpen={formOpen}
    editingPaymentId={editing?.id}
    canEditPayment={canEditPayment}
    canDeletePayment={canDeletePayment}
    onOpenForm={() => { setError(''); setEditing(null); setDraft(emptyPayrollPaymentDraft(fundsMinorToDecimal(context?.remainingMinor ?? 0))); setFormOpen(true); }}
    onCancelForm={() => { setError(''); setEditing(null); setFormOpen(false); }}
    onEditPayment={openEdit}
    onDeletePayment={payment => { void remove(payment); }}
    onChange={patch => { setDraft(current => ({ ...current, ...patch })); }}
    onUpload={files => { void upload(files); }}
    onRemoveAttachment={id => setDraft(current => ({ ...current, attachments: current.attachments.filter(file => file.id !== id) }))}
    onClose={onClose} onSubmit={() => { void submit(); }} />;
}
