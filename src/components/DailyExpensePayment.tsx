/**
 * 日常费用付款弹窗：自上而下三段——费用汇总、逐笔付款明细、内嵌登记付款表单。
 * 登记成功后弹窗留着，只收起表单并刷新汇总与明细；列表刷新由 onSaved 回调触发。
 */
import { useEffect, useRef, useState } from 'react';
import { Paperclip, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { DailyExpense } from '../types/domain';
import type { InventoryAttachment } from '../types/inventory';
import type { DailyExpensePaymentStatus } from '../../shared/payment-status.mjs';
import {
  dailyExpensePaymentOperation, dailyExpensePaymentRecordStatusLabel,
  dailyExpensePaymentSubmitIssue, dailyExpenseStatusLabels, dailyExpenseTotals,
  type DailyExpensePaymentDraft, type DailyExpensePendingOperation,
} from '../services/dailyExpensePayment';
import { fundsMinorToDecimal } from '../services/fundsMoney';
import { randomUUID } from '../services/uuid';
import { ScrollableRecords } from './Common';
import { PaymentAccountSelect } from './PaymentAccountSelect';
import './DailyExpensePayment.css';

type PaymentRecord = NonNullable<DailyExpense['paymentRecords']>[number];

type Context = {
  id: string;
  docId: string;
  fingerprint: string;
  amountMinor: number;
  paidMinor: number;
  remainingMinor: number;
  status: DailyExpensePaymentStatus;
  accountId: string | null;
  /** 票 36：服务端随上下文下发的付款明细，每行带真实资金账户名。 */
  history?: PaymentRecord[];
};

export type DailyExpensePaymentSummary = Pick<Context, 'amountMinor' | 'paidMinor' | 'remainingMinor' | 'status'>;

async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, { credentials: 'include', ...(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error === 'FORBIDDEN' ? '没有日常费用付款权限' : result.error || '请求失败');
  return result;
}

const loadContext = (id: string) => request<Context>(`/api/daily-expense-payment?id=${encodeURIComponent(id)}`);
const today = () => new Date().toLocaleDateString('sv-SE');
const money = (minor: number) => '¥' + fundsMinorToDecimal(minor).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const emptyDraft = (amount = '', method = '银行转账', accountId = ''): DailyExpensePaymentDraft => ({ amount, date: today(), method, note: '', attachments: [], accountId });

// 弹窗的展示层单独导出，是为了让静态渲染测试能检查三段结构与字段顺序；
// 它不是通用外壳：数据、回调都只服务于日常费用付款。
export function DailyExpensePaymentView({ docId, expenseType, reimburser, summary, history, error, busy, formOpen, editingPaymentId, canEditPayment = false, canDeletePayment = false, draft, accountId, onClose, onOpenForm, onCancelForm, onEditPayment, onDeletePayment, onDraftChange, onAccountChange, onUpload, onRemoveAttachment, onSubmit }: {
  docId: string;
  expenseType: string;
  reimburser: string;
  summary?: DailyExpensePaymentSummary;
  history: PaymentRecord[];
  error: string;
  busy: boolean;
  formOpen: boolean;
  /** 票 07：正在修改哪一笔已入账付款；空表示新登记。 */
  editingPaymentId?: string;
  canEditPayment?: boolean;
  canDeletePayment?: boolean;
  draft: DailyExpensePaymentDraft;
  accountId: string;
  onClose: () => void;
  onOpenForm: () => void;
  onCancelForm: () => void;
  onEditPayment?: (payment: PaymentRecord) => void;
  onDeletePayment?: (payment: PaymentRecord) => void;
  onDraftChange: (patch: Partial<DailyExpensePaymentDraft>) => void;
  onAccountChange: (method: string, nextAccountId: string) => void;
  onUpload: (files: FileList | null) => void;
  onRemoveAttachment: (id: string) => void;
  onSubmit: () => void;
}) {
  const canRegister = Boolean(summary && summary.remainingMinor > 0);
  const showActions = canEditPayment || canDeletePayment;
  const editing = Boolean(editingPaymentId);
  return <div className="inventory-overlay"><div className="inventory-dialog daily-expense-payment-modal" role="dialog" aria-modal="true" aria-label="日常费用付款明细">
    <div className="modal-head"><h3>日常费用付款明细</h3><button type="button" className="icon-btn" title="关闭" aria-label="关闭日常费用付款" disabled={busy} onClick={onClose}><X size={18} /></button></div>
    <p className="daily-expense-payment-context">{docId} · {expenseType} · {reimburser}</p>
    {summary && <p className="daily-expense-payment-summary">
      <span>费用金额<strong>{money(summary.amountMinor)}</strong></span>
      <span>已付金额<strong>{money(summary.paidMinor)}</strong></span>
      <span>待付金额<strong>{money(summary.remainingMinor)}</strong></span>
      <span>付款状态<strong>{dailyExpenseStatusLabels[summary.status]}</strong></span>
    </p>}
    {error && <p role="alert" className="inventory-error">{error}</p>}
    <ScrollableRecords className="inventory-table-wrap"><table aria-label="日常费用付款明细表"><thead><tr>
      {['付款日期', '金额', '方式', '备注', '附件', '经办人', '状态', ...(showActions ? ['操作'] : [])].map(label => <th key={label}>{label}</th>)}
    </tr></thead><tbody>
      {history.map(payment => <tr key={payment.id}>
        <td>{payment.date}</td>
        <td>{payment.amount.toFixed(2)}</td>
        <td>{payment.accountName || payment.method || '—'}</td>
        <td>{payment.note || '-'}</td>
        <td><div className="record-attachments">{payment.attachments?.length ? payment.attachments.map(file => <a key={file.id} href={file.url} target="_blank" rel="noreferrer" title={file.name}><Paperclip size={13} />{file.name}</a>) : <span>-</span>}</div></td>
        <td>{payment.operatorName || payment.operatorId || '-'}</td>
        <td className={payment.status === 'rejected' ? 'funds-rejected-status' : ''}>{dailyExpensePaymentRecordStatusLabel(payment.status)}</td>
        {showActions && <td><div className="cost-payment-history-actions">
          {canEditPayment && <button type="button" className="icon-btn" disabled={busy} title="修改付款记录" aria-label={`修改日常费用付款 ${payment.date}`} onClick={() => onEditPayment?.(payment)}><Pencil size={15} /></button>}
          {canDeletePayment && <button type="button" className="icon-btn danger" disabled={busy} title="删除付款记录" aria-label={`删除日常费用付款 ${payment.date}`} onClick={() => onDeletePayment?.(payment)}><Trash2 size={15} /></button>}
        </div></td>}
      </tr>)}
      {!history.length && <tr><td colSpan={showActions ? 8 : 7} className="inventory-empty">暂无付款记录</td></tr>}
    </tbody></table></ScrollableRecords>
    {!formOpen && canRegister && <div className="daily-expense-payment-actions"><button type="button" className="secondary-btn daily-expense-payment-add" disabled={busy} onClick={onOpenForm}><Plus size={15} />登记付款</button></div>}
    {formOpen && summary && <form className="daily-expense-payment-form" onSubmit={event => { event.preventDefault(); onSubmit(); }}>
      <h4>{editing ? '修改付款' : '登记付款'}</h4>
      <fieldset disabled={busy} className="customer-refund-fields"><div className="inventory-fields">
        {/* 票 07：修改一笔时上限是「待付 + 这笔原来的金额」，否则把多笔并成一笔会被浏览器挡住。 */}
        <label>付款金额<input required type="number" min="0.01" max={(summary.remainingMinor + (editingPaymentId ? Math.round((history.find(item => item.id === editingPaymentId)?.amount ?? 0) * 100) : 0)) / 100} step="0.01" value={draft.amount} onChange={event => onDraftChange({ amount: event.target.value })} /></label>
        <label>付款日期<input required type="date" value={draft.date} onChange={event => onDraftChange({ date: event.target.value })} /></label>
        <label>付款方式<PaymentAccountSelect label="日常费用付款方式" value={draft.method} accountId={accountId} onChange={onAccountChange} /></label>
        <label>付款备注<input maxLength={500} value={draft.note} onChange={event => onDraftChange({ note: event.target.value })} /></label>
      </div><div className="record-attachments full">
        <div className="record-attachments-head"><strong>付款凭证</strong><label className="secondary-btn attachment-upload-btn"><Paperclip size={15} />{busy ? '上传中…' : '添加凭证'}<input hidden type="file" multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt" aria-label="付款凭证" onChange={event => { onUpload(event.target.files); event.target.value = ''; }} /></label></div>
        <div className="attachment-list" aria-live="polite">{draft.attachments.map(file => <div className="attachment-item" key={file.id}><a href={file.url} target="_blank" rel="noreferrer">{file.name}</a><button type="button" className="icon-btn danger" title="移除凭证" aria-label={`移除凭证${file.name}`} onClick={() => onRemoveAttachment(file.id)}><Trash2 size={14} /></button></div>)}</div>
        {!draft.attachments.length && <span className="attachment-empty">暂无凭证</span>}
      </div></fieldset>
      <div className="modal-actions"><button type="button" className="secondary-btn" disabled={busy} onClick={onCancelForm}>取消</button><button type="submit" className="primary-btn" disabled={busy}>{busy ? '保存中…' : editing ? '保存修改' : '保存付款'}</button></div>
    </form>}
  </div></div>;
}

export function DailyExpensePayment({ expense, onClose, onSaved, canEditPayment = false, canDeletePayment = false, initialPaymentId }: { expense: DailyExpense | null; onClose: () => void; onSaved: () => void; canEditPayment?: boolean; canDeletePayment?: boolean; initialPaymentId?: string }) {
  const expenseId = expense?.id ?? '';
  const [context, setContext] = useState<Context>();
  const [extraRecords, setExtraRecords] = useState<PaymentRecord[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  // 票 07：正在修改哪一笔已入账付款；空表示新登记。
  const [editing, setEditing] = useState<PaymentRecord | null>(null);
  const [draft, setDraft] = useState<DailyExpensePaymentDraft>(emptyDraft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const locked = useRef(false);
  const pending = useRef<DailyExpensePendingOperation | undefined>(undefined);
  const handledInitialPaymentRef = useRef<string | null>(null);
  useEffect(() => {
    let live = true;
    setContext(undefined); setError(''); setExtraRecords([]); setFormOpen(false); setEditing(null); setDraft(emptyDraft('', expense?.method));
    pending.current = undefined;
    handledInitialPaymentRef.current = null;
    if (!expenseId) return;
    void loadContext(expenseId).then(value => { if (live) { setContext(value); setDraft(emptyDraft(fundsMinorToDecimal(value.remainingMinor), expense?.method, value.accountId ?? '')); } }).catch(cause => { if (live) setError((cause as Error).message); });
    return () => { live = false; };
  }, [expenseId, expense?.method]);
  async function upload(files: FileList | null) {
    if (!files?.length || locked.current) return;
    locked.current = true; setBusy(true); setError('');
    try {
      for (const file of Array.from(files)) {
        const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('读取附件失败')); reader.readAsDataURL(file); });
        const result = await request<{ attachment: InventoryAttachment }>('/api/uploads', { name: file.name, mime: file.type, dataUrl });
        setDraft(current => ({ ...current, attachments: [...current.attachments, result.attachment] }));
      }
    } catch (cause) { setError((cause as Error).message); }
    finally { locked.current = false; setBusy(false); }
  }
  // 登记成功后不关弹窗：表单收起，汇总与明细就地刷新，列表由 onSaved 触发轮询。
  async function afterRegistered(payment?: PaymentRecord) {
    if (payment) setExtraRecords(items => [...items.filter(item => item.id !== payment.id), payment]);
    setFormOpen(false);
    setEditing(null);
    try {
      const latest = await loadContext(expenseId);
      setContext(latest);
      setDraft(emptyDraft(fundsMinorToDecimal(latest.remainingMinor), expense?.method, latest.accountId ?? ''));
    } catch (cause) { setError(`付款已保存，但刷新失败：${(cause as Error).message}`); }
    onSaved();
  }
  function openEdit(payment: PaymentRecord) {
    if (!context || locked.current) return;
    setError(''); setEditing(payment); setFormOpen(true);
    setDraft({
      amount: String(payment.amount), date: payment.date, method: payment.method,
      note: payment.note || '', attachments: [...(payment.attachments || [])], accountId: payment.accountId || '',
    });
  }
  const openEditRef = useRef(openEdit);
  openEditRef.current = openEdit;
  // 票 34：从「付款记录」查看弹窗点「修改」进入编辑态：等上下文加载完成后，找到对应付款记录并回填表单。
  useEffect(() => {
    if (!initialPaymentId || !canEditPayment || !context || locked.current) return;
    if (handledInitialPaymentRef.current === initialPaymentId) return;
    const payment = (expense?.paymentRecords || []).find(item => item.id === initialPaymentId);
    if (!payment) return;
    handledInitialPaymentRef.current = initialPaymentId;
    openEditRef.current(payment);
  }, [initialPaymentId, canEditPayment, context, expense]);
  async function remove(payment: PaymentRecord) {
    if (!context || locked.current) return;
    if (!window.confirm(`确定删除这笔 ${payment.amount.toFixed(2)} 元的日常费用付款吗？删除后原资金分录作废、账户余额同步恢复。`)) return;
    locked.current = true; setBusy(true); setError('');
    try {
      const latest = await loadContext(context.id);
      setContext(latest);
      await request<{ result: PaymentRecord }>('/api/inventory/commands', { type: 'dailyExpense.payment.delete', operationId: randomUUID(), data: { id: latest.id, paymentId: payment.id, fingerprint: latest.fingerprint } });
      setExtraRecords(items => items.filter(item => item.id !== payment.id));
      await afterRegistered();
    } catch (cause) { setError((cause as Error).message); }
    finally { locked.current = false; setBusy(false); }
  }
  async function submit() {
    if (!context || locked.current) return;
    locked.current = true; setBusy(true); setError('');
    try {
      const originalMinor = editing ? Math.round(editing.amount * 100) : 0;
      const issue = dailyExpensePaymentSubmitIssue(draft, context.remainingMinor, originalMinor);
      if (issue) throw new Error(issue);
      // 填表期间费用可能被改：先重取视图，指纹变了就拒绝，并顺手把金额刷到最新待付。
      const latest = await loadContext(context.id);
      if (latest.fingerprint !== context.fingerprint) {
        setContext(latest);
        setDraft(current => ({ ...current, amount: fundsMinorToDecimal(latest.remainingMinor) }));
        throw new Error('费用或付款明细已变化，请刷新后重试');
      }
      setContext(latest);
      // 票 04：登记保存即入账，明细落成已入账形状并在同一次提交里写资金分录。
      const operation = dailyExpensePaymentOperation(draft, latest, pending.current, randomUUID);
      const type = editing ? 'dailyExpense.payment.edit' : 'dailyExpense.pay';
      const data = editing ? { ...operation.data, paymentId: editing.id } : operation.data;
      const signature = JSON.stringify({ type, data });
      if (pending.current?.signature !== signature) pending.current = { signature, operationId: randomUUID() };
      const body = await request<{ result: PaymentRecord; replay: boolean }>('/api/inventory/commands', { type, data, operationId: pending.current.operationId });
      pending.current = undefined;
      await afterRegistered(editing ? undefined : body.result);
      if (editing) setExtraRecords(items => items.filter(item => item.id !== editing.id));
    } catch (cause) { setError((cause as Error).message); }
    finally { locked.current = false; setBusy(false); }
  }
  const totals = expense ? dailyExpenseTotals(expense) : undefined;
  const summary: DailyExpensePaymentSummary | undefined = context
    ? { amountMinor: context.amountMinor, paidMinor: context.paidMinor, remainingMinor: context.remainingMinor, status: context.status }
    : totals;
  // 票 36：上下文里的明细带账户名，加载完成后以它为准；未加载时用页面已有的记录兜底。
  const history = context?.history
    ?? (expense ? [...(expense.paymentRecords || []), ...extraRecords.filter(item => !(expense.paymentRecords || []).some(payment => payment.id === item.id))] : []);
  return <>
    {expense && <DailyExpensePaymentView
      docId={expense.docId}
      expenseType={expense.expenseType}
      reimburser={expense.reimburser}
      summary={summary}
      history={history}
      error={error}
      busy={busy}
      formOpen={formOpen}
      editingPaymentId={editing?.id}
      canEditPayment={canEditPayment}
      canDeletePayment={canDeletePayment}
      draft={draft}
      accountId={draft.accountId}
      onClose={onClose}
      onOpenForm={() => { setError(''); setEditing(null); setFormOpen(true); setDraft(emptyDraft(fundsMinorToDecimal(context?.remainingMinor ?? 0), expense?.method, context?.accountId ?? '')); }}
      onCancelForm={() => { setEditing(null); setFormOpen(false); }}
      onEditPayment={openEdit}
      onDeletePayment={payment => { void remove(payment); }}
      onDraftChange={patch => setDraft(current => ({ ...current, ...patch }))}
      onAccountChange={(method, nextAccountId) => setDraft(current => ({ ...current, method, accountId: nextAccountId }))}
      onUpload={files => { void upload(files); }}
      onRemoveAttachment={id => setDraft(current => ({ ...current, attachments: current.attachments.filter(item => item.id !== id) }))}
      onSubmit={() => { void submit(); }}
    />}
  </>;
}
