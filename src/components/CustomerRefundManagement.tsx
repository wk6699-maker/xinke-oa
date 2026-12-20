/**
 * 客户退款管理：按客户、退款状态和日期筛选退货单的应退金额，登记退款明细并上传附件。
 */
import { useContext, useEffect, useRef, useState } from 'react';
import { randomUUID } from '../services/uuid';
import { ToolbarClear } from "./ui";
import { useNavigationSnapshot } from '../hooks/useNavigationHistory';
import { Eye, Filter, Paperclip, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { DashboardPagination, ScrollableRecords } from './Common';
import { FinancialToolbar } from './FinancialToolbar';
import type { InventoryAttachment, InventoryData } from '../types/inventory';
import type { CustomerRefundPermission } from '../types/domain';
import './InventoryPanel.css';
import { PaymentAccountSelect } from './PaymentAccountSelect';
import { boardHeaderToolbarContext } from './boardHeaderToolbar';

type RefundRecord = InventoryData['refunds'][number] & { accountId?: string; version?: number; updatedBy?: string; fundsPosted?: boolean; fundsAccountId?: string };
type ReturnBalance = { id: string; date: string; clientId: string; feeDocId: string; note?: string; refundAmount: number; refunded: number; refundable: number; refundStatus: string };
type RefundData = { financeWorkflow?: { enabled: boolean }; documents: ReturnBalance[]; clients: { id: string; company: string }[]; refunds: RefundRecord[]; operators: { id: string; name: string }[]; permissions: CustomerRefundPermission[] };
type RefundForm = { id?: string; version?: number; amount: string; date: string; method: string; note: string; attachments: InventoryAttachment[] };
const money = (value: number | undefined) => Number(value || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const statusLabels: Record<string, string> = { pending: '待退款', partial: '部分退款', refunded: '已退款', none: '无需退款' };
const blankForm = (amount: number): RefundForm => ({ amount: amount > 0 ? String(amount) : '', date: new Date().toLocaleDateString('sv-SE'), method: '银行转账', note: '', attachments: [] });

async function request<T>(url: string, data?: unknown): Promise<T> {
  const response = await fetch(url, { credentials: 'include', ...(data === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error === 'FORBIDDEN' ? '没有客户退款操作权限' : result.error || '请求失败，请重试');
  return result;
}

export function CustomerRefundManagement({ sourceId, onChanged }: { sourceId?: string; onChanged: () => void }) {
  const [data, setData] = useState<RefundData | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [paymentAccountId, setPaymentAccountId] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const locked = useRef(false);
  const retry = useRef<{ signature: string; operationId: string } | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [selected, setSelected] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState('');
  const [form, setForm] = useState<RefundForm | null>(null);
  const [deleting, setDeleting] = useState<RefundRecord | null>(null);
  useEffect(() => {
    if (form) {
      formRef.current?.scrollIntoView({ block: 'nearest' });
      formRef.current?.querySelector('input')?.focus({ preventScroll: true });
    }
  }, [form]);
  const navigation = useNavigationSnapshot('customer-refunds', {
    search: [search, setSearch], status: [status, setStatus],
    start: [start, setStart], end: [end, setEnd], sourceFilter: [sourceFilter, setSourceFilter],
    page: [page, setPage], pageSize: [pageSize, setPageSize],
  });

  useEffect(() => {
    let active = true;
    void request<RefundData>('/api/customer-refunds').then(result => { if (active) setData(result); }).catch(cause => { if (active) setError((cause as Error).message); });
    return () => { active = false; };
  }, []);
  // 只在 sourceId 真正变化时重置。navigation.restoring 会在快照恢复后用 setTimeout(0)
  // 复位，若把它当作重置条件，reload 后立刻点开退款明细会被这次重跑关掉。
  const appliedSourceId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (navigation.restoring || appliedSourceId.current === sourceId) return;
    appliedSourceId.current = sourceId;
    setSourceFilter(sourceId || ''); setSelected(sourceId || null); setForm(null); setDeleting(null); setPage(1);
  }, [sourceId, navigation.restoring]);
  useEffect(() => { if (!navigation.restoring) setPage(1); }, [search, status, start, end, pageSize, sourceFilter, navigation.restoring]);

  const can = (key: CustomerRefundPermission) => Boolean(data?.permissions.includes(key));
  const client = (id?: string) => data?.clients.find(item => item.id === id)?.company || id || '未记录';
  const operator = (id?: string) => data?.operators.find(item => item.id === id)?.name || '未记录';
  const document = data?.documents.find(item => item.id === selected);
  const history = (data?.refunds || []).filter(item => item.sourceId ? item.sourceId === selected : item.clientId === document?.clientId && item.docId === document?.feeDocId).sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  const filtered = (data?.documents || []).filter(item => (!sourceFilter || item.id === sourceFilter)
    && (!status || item.refundStatus === status) && (!start || item.date >= start) && (!end || item.date <= end)
    && (!search.trim() || `${client(item.clientId)} ${item.id} ${item.feeDocId} ${item.note || ''}`.toLowerCase().includes(search.trim().toLowerCase())))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pages);
  const maximum = Math.round(((document?.refundable || 0) + (form?.id ? data?.refunds.find(item => item.id === form.id)?.amount || 0 : 0)) * 100) / 100;

  async function command(type: string, values: unknown) {
    if (locked.current) return false;
    locked.current = true; setBusy(true); setError('');
    const signature = JSON.stringify({ type, data: values });
    if (retry.current?.signature !== signature) retry.current = { signature, operationId: randomUUID() };
    try {
      const response = await request<{ approvalRequested?: boolean }>('/api/inventory/commands', { type, data: values, operationId: retry.current.operationId });
      if (response.approvalRequested) { window.dispatchEvent(new Event('finance-approval-changed')); window.alert('退款申请已提交，审核审批完成后由出纳登记退款；本次尚未记账。'); }
      retry.current = null;
      onChanged();
      try { setData(await request<RefundData>('/api/customer-refunds')); }
      catch (cause) { setError(`操作已保存，但刷新失败：${(cause as Error).message}。请重新打开页面核实。`); }
      return true;
    } catch (cause) { setError((cause as Error).message); return false; }
    finally { locked.current = false; setBusy(false); }
  }

  async function upload(files: FileList | null) {
    if (!files?.length || locked.current) return;
    locked.current = true; setBusy(true); setError('');
    try {
      for (const file of Array.from(files)) {
        const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('附件读取失败')); reader.readAsDataURL(file); });
        const uploaded = await request<{ attachment: InventoryAttachment }>('/api/uploads', { name: file.name, mime: file.type, dataUrl });
        setForm(current => current ? { ...current, attachments: [...current.attachments, uploaded.attachment] } : current);
      }
    } catch (cause) { setError((cause as Error).message); }
    finally { locked.current = false; setBusy(false); }
  }

  const close = () => { if (!locked.current) { setSelected(null); setForm(null); setDeleting(null); setError(''); } };
  const open = (item: ReturnBalance, create = false) => { setPaymentAccountId(''); setSelected(item.id); setForm(create ? blankForm(item.refundable) : null); setDeleting(null); setError(''); };
  const attachments = (files?: InventoryAttachment[]) => <div className="record-attachments">{files?.length ? files.map(file => <a key={file.id} href={file.url} target="_blank" rel="noreferrer" title={file.name}><Paperclip size={13} />{file.name}</a>) : <span>-</span>}</div>;

  const boardHeaderToolbar = useContext(boardHeaderToolbarContext);
  const toolbarControls = (
    <>
      <div className="dashboard-filter-wrap" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFilterOpen(false); }}>
        <button type="button" className="secondary-btn small dashboard-filter-btn" aria-expanded={filterOpen} onClick={() => setFilterOpen(!filterOpen)}><Filter size={14} />筛选</button>
        {filterOpen && <div className="dashboard-filter-dropdown"><strong>退货日期</strong><div className="form-grid"><label>开始日期<input type="date" aria-label="开始日期" value={start} max={end || undefined} onChange={event => setStart(event.target.value)} /></label><label>结束日期<input type="date" aria-label="结束日期" value={end} min={start || undefined} onChange={event => setEnd(event.target.value)} /></label></div><div className="modal-actions"><button type="button" className="primary-btn" onClick={() => setFilterOpen(false)}>确定</button></div></div>}
      </div>
      <div className="search-wrap"><Search size={16} /><input type="search" aria-label="搜索客户退款" placeholder="搜索客户或单据" value={search} onChange={event => setSearch(event.target.value)} /></div>
      <select aria-label="退款状态筛选" value={status} onChange={event => setStatus(event.target.value)}><option value="">全部状态</option>{Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
      <ToolbarClear filtered={!!(search || status || start || end || sourceFilter)} onClear={() => { setSearch(''); setStatus(''); setStart(''); setEnd(''); setSourceFilter(''); setFilterOpen(false); }} />
    </>
  );
  return <section className="inventory-page customer-refund-page" aria-label="客户退款管理">
    {error && <p role="alert" className="inventory-error">{error}</p>}
    {!data ? <p role="status">{error ? '客户退款数据读取失败' : '正在读取客户退款…'}</p> : <section className="financial-record-panel" aria-label="客户退款记录">
      {boardHeaderToolbar.embedded ? (
        boardHeaderToolbar.slot ? (
          <FinancialToolbar standalone={false} label="客户退款筛选" slot={boardHeaderToolbar.slot}>{toolbarControls}</FinancialToolbar>
        ) : null
      ) : (
        <div className="supplier-accounting-header">
          <h3>客户退款管理</h3>
          <FinancialToolbar standalone={false} label="客户退款筛选">{toolbarControls}</FinancialToolbar>
        </div>
      )}
      <ScrollableRecords className="inventory-table-wrap"><table><thead><tr>{['退货日期', '客户', '退货单据', '费用单据', '应退金额', '已退款', '待退款', '退款状态', '操作'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>
        {filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(item => <tr key={item.id}><td>{item.date}</td><td>{client(item.clientId)}</td><td>{item.id}</td><td>{item.feeDocId || '-'}</td><td>{money(item.refundAmount)}</td><td>{money(item.refunded)}</td><td className={item.refundable > 0 ? 'inventory-error' : ''}>{money(item.refundable)}</td><td>{statusLabels[item.refundStatus] || '无需退款'}</td><td><div className="inventory-actions"><button type="button" title="退款明细" aria-label="退款明细" onClick={() => open(item)}><Eye size={16} /></button>{can('customerRefundCreate') && item.refundable > 0 && <button type="button" title="登记客户退款" aria-label="登记客户退款" onClick={() => open(item, true)}><Plus size={16} /></button>}</div></td></tr>)}
        {!filtered.length && <tr><td colSpan={9} className="inventory-empty">暂无客户退款记录</td></tr>}
      </tbody></table></ScrollableRecords>
      <DashboardPagination total={filtered.length} page={currentPage} pageSize={pageSize} pageCount={pages} onPageChange={setPage} onPageSizeChange={setPageSize} />
    </section>}
    {selected && data && <div className="inventory-overlay"><div className="inventory-dialog customer-refund-modal" role="dialog" aria-modal="true" aria-label="客户退款明细">
      <div className="modal-head"><h3>客户退款明细</h3><button type="button" className="icon-btn" disabled={busy} title="关闭" aria-label="关闭" onClick={close}><X size={18} /></button></div>
      {error && <p role="alert" className="inventory-error">{error}</p>}
      {!document ? <p>退货单据不存在或未确认，请重新选择。</p> : <>
        <p className="customer-refund-context">{client(document.clientId)} · 退货单 {document.id} · 费用单 {document.feeDocId}</p>
        <p>应退金额：{money(document.refundAmount)}　已退款：{money(document.refunded)}　待退款：{money(document.refundable)}</p>
        <ScrollableRecords className="inventory-table-wrap"><table><thead><tr>{['退款日期', '金额', '方式', '备注', '附件', '操作员', '状态', '操作'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>
          {history.map(item => <tr key={item.id}><td>{item.date}</td><td>{money(item.amount)}</td><td>{item.method}</td><td>{item.note || '-'}</td><td>{attachments(item.attachments)}</td><td>{operator(item.updatedBy || item.createdBy)}</td><td>{item.status === 'cancelled' ? '已撤销' : item.fundsPosted ? '已退款·已入账' : '已退款·待补录'}</td><td><div className="inventory-actions">{item.status !== 'cancelled' && <>{!data.financeWorkflow?.enabled && can('customerRefundEdit') && item.sourceId && <button type="button" disabled={busy} aria-label="修改退款" title="修改退款" onClick={() => { setDeleting(null); setError(''); setPaymentAccountId(item.fundsAccountId || item.accountId || ''); setForm({ id: item.id, version: item.version || 1, amount: String(item.amount), date: item.date, method: item.method, note: item.note || '', attachments: item.attachments || [] }); }}><Pencil size={15} /></button>}{!data.financeWorkflow?.enabled && can('customerRefundDelete') && <button type="button" disabled={busy} aria-label="删除退款" title="删除退款" onClick={() => { setForm(null); setDeleting(item); setError(''); }}><Trash2 size={15} /></button>}</>}</div></td></tr>)}
          {!history.length && <tr><td colSpan={8} className="inventory-empty">暂无退款记录</td></tr>}
        </tbody></table></ScrollableRecords>
        {deleting && <div role="alert"><p>确认删除这笔 {money(deleting.amount)} 元退款？删除后同步恢复客户待退款余额。</p><div className="modal-actions"><button type="button" className="secondary-btn" disabled={busy} onClick={() => setDeleting(null)}>取消</button><button type="button" className="primary-btn" disabled={busy} onClick={async () => { if (await command('refund.delete', { id: deleting.id, version: deleting.version || 1 })) setDeleting(null); }}>确认删除退款</button></div></div>}
        {!form && !deleting && can('customerRefundCreate') && document.refundable > 0 && <button type="button" className="secondary-btn" disabled={busy} onClick={() => { setPaymentAccountId(''); setForm(blankForm(document.refundable)); }}><Plus size={15} />登记客户退款</button>}
        {form && <form ref={formRef} onSubmit={async event => { event.preventDefault(); if (!form.attachments.length) { setError('请上传退款附件'); return; } if (await command(form.id ? 'refund.edit' : 'refund.save', { ...form, accountId: paymentAccountId, sourceId: document.id, clientId: document.clientId, docId: document.feeDocId })) setForm(null); }}>
          <h4>{form.id ? '修改客户退款' : '登记客户退款'}</h4>
          <fieldset disabled={busy} className="customer-refund-fields"><div className="inventory-fields">
            <label>退款金额<input required type="number" min="0.01" max={maximum} step="0.01" value={form.amount} onChange={event => setForm({ ...form, amount: event.target.value })} /></label>
            <label>退款日期<input required type="date" value={form.date} onChange={event => setForm({ ...form, date: event.target.value })} /></label>
            <label>退款方式<PaymentAccountSelect label="退款方式" accountId={paymentAccountId} value={form.method} onChange={(next, id) => { setForm({ ...form, method: next }); setPaymentAccountId(id); }} /></label>
            <label>备注<input value={form.note} onChange={event => setForm({ ...form, note: event.target.value })} /></label>
          </div><div className="record-attachments full"><div className="record-attachments-head"><strong>退款附件</strong><button type="button" className="secondary-btn" disabled={busy} onClick={() => fileInput.current?.click()}><Paperclip size={15} />{busy ? '上传中…' : '添加附件'}</button></div><input ref={fileInput} hidden aria-label="退款附件" type="file" multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt" onChange={event => { void upload(event.target.files); event.target.value = ''; }} /><div className="attachment-list" aria-live="polite">{form.attachments.map(file => <div className="attachment-item" key={file.id}><a href={file.url} target="_blank" rel="noreferrer">{file.name}</a><button type="button" className="icon-btn danger" title="移除附件" aria-label={`移除附件${file.name}`} onClick={() => setForm({ ...form, attachments: form.attachments.filter(item => item.id !== file.id) })}><Trash2 size={14} /></button></div>)}</div>{!form.attachments.length && <span className="attachment-empty">暂无附件</span>}</div></fieldset>
          <div className="modal-actions"><button type="button" className="secondary-btn" disabled={busy} onClick={() => setForm(null)}>取消</button><button type="submit" className="primary-btn" disabled={busy}>{busy ? '保存中…' : data.financeWorkflow?.enabled ? '提交退款申请' : '保存退款'}</button></div>
        </form>}
      </>}
    </div></div>}
  </section>;
}
