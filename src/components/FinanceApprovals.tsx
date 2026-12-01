/**
 * 付款审批：展示供应商付款、客户退款和日常费用付款的申请与审批状态，供审核人、负责人和出纳处理，并可启停审批流程。
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigationSnapshot } from '../hooks/useNavigationHistory';
import { Ban, Check, Eye, Paperclip, Wallet, X } from 'lucide-react';
import { DashboardPagination, ScrollableRecords } from './Common';
import type { InventoryAttachment } from '../types/inventory';
import './InventoryPanel.css';
import { PaymentAccountSelect } from './PaymentAccountSelect';
import { InventoryActualFunds } from './InventoryActualFunds';
import type { ActualFundsTarget } from '../services/inventoryActualRecovery';
import { fundsDecimalToMinor } from '../services/fundsMoney';
import { SupplierPaymentCorrection, type PaymentCorrectionTarget } from './SupplierPaymentCorrection';
import { salaryLabels, type SalaryAmounts } from '../types/payroll';

type Approval = { id: string; targetId: string; type: string; status: string; version: number; createdBy: string; createdAt: string; reviewedBy?: string; approvedBy?: string; beforePayment?: { amount: number | string } & Partial<SalaryAmounts>; afterPayment?: { amount: number | string } & Partial<SalaryAmounts>; data: { amount: string; note?: string; salaryAmounts?: SalaryAmounts; attachments?: InventoryAttachment[] }; payment?: { date: string; method: string; attachments: InventoryAttachment[] }; history: { action: string; by: string; at: string; note: string; status: string }[] };
type Data = { enabled: boolean; administrator: boolean; permissions: string[]; userId: string; requests: Approval[]; operators: { id: string; name: string }[] };
const labels: Record<string, string> = { review: '待财务审核', approve: '待负责人审批', approved: '待出纳付款', rejected: '已驳回', cancelled: '已撤回', paid: '已付款' };
const isPaymentCorrection = (item: Approval) => ['supplierPayment.correct', 'dailyExpensePayment.correct', 'customerReceipt.correct', 'costPayment.correct', 'customerRefund.correct', 'supplierRefund.correct', 'payrollPayment.correct'].includes(item.type);
const refundCorrectionLabel = (type: string) => type === 'payrollPayment.correct' ? '工资金额更正' : type === 'customerRefund.correct' ? '客户退款更正' : type === 'supplierRefund.correct' ? '供应商退款更正' : '';
const approvalStatus = (item: Approval, status = item.status) => isPaymentCorrection(item) && status === 'paid' ? '已更正' : isPaymentCorrection(item) && status === 'approved' ? '待出纳更正' : labels[status];
export async function financeApprovalRequest<T>(url: string, data?: unknown): Promise<T> {
  const response = await fetch(url, { credentials: 'include', ...(data === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }) });
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('付款审批接口不可用，请检查后端服务是否已更新并重启。');
  const body = await response.json();
  if (!response.ok) throw new Error(body.error === 'FORBIDDEN' ? '没有付款审批权限' : body.error || '请求失败');
  return body;
}
const request = financeApprovalRequest;

export function FinanceApprovals({ onChanged }: { onChanged: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [funding, setFunding] = useState<ActualFundsTarget | null>(null);
  const [correction, setCorrection] = useState<PaymentCorrectionTarget | null>(null);
  const locked = useRef(false);
  const pending = useRef<{ signature: string; operationId: string } | null>(null);
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const navigation = useNavigationSnapshot('finance-approvals', { status: [status, setStatus], page: [page, setPage], pageSize: [pageSize, setPageSize] });
  useEffect(() => { if (!navigation.restoring) setPage(1); }, [status, pageSize]);
  const [details, setDetails] = useState<string | null>(null);
  const [action, setAction] = useState<{ item: Approval; type: string; pass?: boolean } | null>(null);
  const [note, setNote] = useState('');
  const [date, setDate] = useState(new Date().toLocaleDateString('sv-SE'));
  const [method, setMethod] = useState('银行转账');
  const [paymentAccountId, setPaymentAccountId] = useState('');
  const [attachments, setAttachments] = useState<InventoryAttachment[]>([]);
  async function load() { setData(await request<Data>('/api/finance-approvals')); }
  useEffect(() => {
    let active = true;
    const refresh = () => { void request<Data>('/api/finance-approvals').then(value => { if (active) { setData(value); setError(''); } }).catch(cause => { if (active) setError((cause as Error).message); }); };
    refresh(); const timer = window.setInterval(refresh, 15000);
    window.addEventListener('finance-approval-changed', refresh);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('finance-approval-changed', refresh); };
  }, []);
  async function command(type: string, values: unknown) {
    if (type === 'approval.pay' && action) {
      setFunding({ accountId: paymentAccountId, type, data: { id: action.item.id, version: action.item.version, date, method, attachments, note }, amountMinor: fundsDecimalToMinor(action.item.data.amount) });
      setAction(null);
      return;
    }
    if (locked.current) return;
    locked.current = true; setBusy(true); setError('');
    const signature = JSON.stringify({ type, data: values });
    if (pending.current?.signature !== signature) pending.current = { signature, operationId: crypto.randomUUID() };
    try {
      const isCorrection = action && isPaymentCorrection(action.item);
      await request(isCorrection ? '/api/funds/commands' : '/api/inventory/commands', { type: isCorrection ? type.replace('approval.', 'correction.') : type, data: values, operationId: pending.current.operationId });
      pending.current = null; setAction(null); onChanged();
      window.dispatchEvent(new Event('finance-approval-changed'));
      await load();
    } catch (cause) { setError((cause as Error).message); }
    finally { locked.current = false; setBusy(false); }
  }
  async function upload(files: FileList | null) {
    if (!files?.length || locked.current) return;
    locked.current = true; setBusy(true); setError('');
    try {
      for (const file of Array.from(files)) {
        const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('附件读取失败')); reader.readAsDataURL(file); });
        const result = await request<{ attachment: InventoryAttachment }>('/api/uploads', { name: file.name, mime: file.type, dataUrl });
        setAttachments(current => [...current, result.attachment]);
      }
    } catch (cause) { setError((cause as Error).message); }
    finally { locked.current = false; setBusy(false); }
  }
  const can = (key: string) => Boolean(data?.permissions.includes(key));
  const operator = (id: string) => data?.operators.find(item => item.id === id)?.name || id;
  const open = (item: Approval, type: string, pass?: boolean) => {
    if (isPaymentCorrection(item) && type === 'approval.pay') { setCorrection({ id: item.id, version: item.version, amountMinor: Number(fundsDecimalToMinor(item.data.amount)) }); return; }
    setAction({ item, type, pass }); setNote(''); setAttachments([]); setError(''); setDate(new Date().toLocaleDateString('sv-SE')); setMethod('银行转账');
  };
  const files = (items?: InventoryAttachment[]) => <div className="record-attachments">{items?.map(file => <a key={file.id} href={file.url} target="_blank" rel="noreferrer"><Paperclip size={13} />{file.name}</a>)}</div>;
  const filteredRequests = (data?.requests ?? []).filter(item => !status || item.status === status).slice().reverse();
  const pageCount = Math.max(1, Math.ceil(filteredRequests.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  useEffect(() => { if (data && !navigation.restoring) setPage(current => Math.min(current, pageCount)); }, [data, pageCount]);
  const visibleRequests = filteredRequests.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  return <section className="financial-record-panel" aria-label="付款审批">
    {data && <SupplierPaymentCorrection userId={data.userId} mode="execute" target={correction} onClose={() => setCorrection(null)} onSaved={() => { onChanged(); void load().catch(cause => setError((cause as Error).message)); }} />}
    <InventoryActualFunds scope="approval.pay" target={funding} onClose={() => setFunding(null)} onSaved={() => { onChanged(); window.dispatchEvent(new Event('finance-approval-changed')); void load().catch(cause => setError((cause as Error).message)); }} />
    <div className="supplier-accounting-header"><h3>付款审批</h3><select aria-label="审批状态" value={status} onChange={event => setStatus(event.target.value)}><option value="">全部状态</option>{Object.entries(labels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select>{data?.administrator && <button type="button" className="secondary-btn" disabled={busy} onClick={() => { if (window.confirm(data.enabled ? '关闭后，新增供应商付款、客户退款和日常费用付款恢复直接登记，历史审批与付款记录保留。有未完成申请时不能关闭。确认关闭？' : '启用后，新增供应商付款、客户退款和日常费用付款须经过不同操作员申请、审核、审批、出纳付款；采购只能挂账入库，付款记录禁止直接修改或删除。确认启用？')) void command(data.enabled ? 'approval.disable' : 'approval.enable', {}); }}>{data.enabled ? '关闭审批' : '启用付款审批'}</button>}<span>{data ? data.enabled ? '审批已启用' : '审批未启用' : error ? '读取失败' : '正在读取…'}</span></div>
    {error && <p className="inventory-error" role="alert">{error}</p>}
    <ScrollableRecords className="inventory-table-wrap"><table><thead><tr>{['申请日期', '业务', '单据', '金额', '申请人', '状态', '操作'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>
{data && visibleRequests.map(item => <tr key={item.id}><td>{item.createdAt.slice(0, 10)}</td><td>{refundCorrectionLabel(item.type) || (item.type === 'costPayment.correct' ? '客户零星付款更正' : item.type === 'customerReceipt.correct' ? '客户回款更正' : item.type === 'dailyExpensePayment.correct' ? '日常费用付款更正' : item.type === 'supplierPayment.correct' ? '供应商付款更正' : item.type === 'supplierPayment.add' ? '供应商付款' : item.type === 'dailyExpense.pay' ? '日常费用付款' : '客户退款')}</td><td>{item.targetId}{details === item.id && <div>{isPaymentCorrection(item) && item.beforePayment && <p>原收付金额：{Number(item.beforePayment.amount).toFixed(2)}；{item.afterPayment ? '更正后金额' : '申请更正金额'}：{Number(item.afterPayment?.amount ?? item.data.amount).toFixed(2)}</p>}{item.type === 'payrollPayment.correct' && item.data.salaryAmounts && <dl>{(Object.keys(salaryLabels) as (keyof SalaryAmounts)[]).filter(key => item.beforePayment?.[key] !== item.data.salaryAmounts?.[key]).map(key => <div key={key}><dt>{salaryLabels[key]}</dt><dd>{Number(item.beforePayment?.[key] ?? 0).toFixed(2)} → {Number(item.afterPayment?.[key] ?? item.data.salaryAmounts?.[key]).toFixed(2)}</dd></div>)}</dl>}<p>{item.data.note || '无备注'}</p>{files(item.data.attachments)}{item.history.map((entry, index) => <p key={index}>{new Date(entry.at).toLocaleString()} · {operator(entry.by)} · {approvalStatus(item, entry.status)} {entry.note}</p>)}{item.payment && <><p>{item.payment.date} · {item.payment.method}</p>{files(item.payment.attachments)}</>}</div>}</td><td>{Number(item.data.amount).toFixed(2)}</td><td>{operator(item.createdBy)}</td><td>{approvalStatus(item)}</td><td><div className="inventory-actions">
        <button type="button" title="审批明细" aria-label="审批明细" onClick={() => setDetails(details === item.id ? null : item.id)}><Eye size={16} /></button>
        {((item.status === 'review' && can('financeApprovalReview') && item.createdBy !== data.userId) || (item.status === 'approve' && can('financeApprovalApprove') && ![item.createdBy, item.reviewedBy].includes(data.userId))) && <><button type="button" title="通过" aria-label="通过" disabled={busy} onClick={() => open(item, item.status === 'review' ? 'approval.review' : 'approval.approve', true)}><Check size={16} /></button><button type="button" title="驳回" aria-label="驳回" disabled={busy} onClick={() => open(item, item.status === 'review' ? 'approval.review' : 'approval.approve', false)}><X size={16} /></button></>}
        {item.status === 'approved' && can('financeApprovalPay') && ![item.createdBy, item.reviewedBy, item.approvedBy].includes(data.userId) && <button type="button" title={isPaymentCorrection(item) ? '执行付款更正' : '登记付款'} aria-label={isPaymentCorrection(item) ? '执行付款更正' : '登记付款'} disabled={busy} onClick={() => open(item, 'approval.pay')}><Wallet size={16} /></button>}
        {['review', 'approve', 'approved'].includes(item.status) && item.createdBy === data.userId && can('financeApprovalRequest') && <button type="button" title="撤回申请" aria-label="撤回申请" disabled={busy} onClick={() => open(item, 'approval.cancel')}><Ban size={16} /></button>}
      </div></td></tr>)}
      {data && !filteredRequests.length && <tr><td colSpan={7} className="inventory-empty">暂无付款申请</td></tr>}
    </tbody></table></ScrollableRecords>
    {data && <DashboardPagination total={filteredRequests.length} page={currentPage} pageSize={pageSize} pageCount={pageCount} onPageChange={setPage} onPageSizeChange={setPageSize} />}
    {action && <div className="inventory-overlay"><form className="inventory-dialog" role="dialog" aria-modal="true" aria-label="处理付款申请" onSubmit={event => { event.preventDefault(); void command(action.type, { id: action.item.id, version: action.item.version, pass: action.pass, note, ...(action.type === 'approval.pay' ? { date, method, attachments } : {}) }); }}><div className="modal-head"><h3>{action.type === 'approval.pay' ? '登记付款' : action.type === 'approval.cancel' ? '撤回申请' : action.pass ? '确认通过' : '驳回申请'}</h3><button type="button" className="icon-btn" disabled={busy} title="关闭" aria-label="关闭" onClick={() => setAction(null)}><X size={18} /></button></div><p>申请金额：{Number(action.item.data.amount).toFixed(2)}</p>{error && <p role="alert" className="inventory-error">{error}</p>}<fieldset disabled={busy}><div className="inventory-fields">{action.type === 'approval.pay' && <><label>付款日期<input required type="date" value={date} onChange={event => setDate(event.target.value)} /></label><label>付款方式<PaymentAccountSelect value={method} onChange={(next, id) => { setMethod(next); setPaymentAccountId(id); }} /></label></>}<label>处理意见<input required={action.pass === false} maxLength={500} value={note} onChange={event => setNote(event.target.value)} /></label></div>{action.type === 'approval.pay' && <div className="attachment-upload-area"><label className="secondary-btn attachment-upload-btn"><Paperclip size={15} />付款凭证<input hidden type="file" multiple onChange={event => { void upload(event.target.files); event.target.value = ''; }} /></label>{files(attachments)}</div>}</fieldset><div className="modal-actions"><button type="button" className="secondary-btn" disabled={busy} onClick={() => setAction(null)}>取消</button><button type="submit" className="primary-btn" disabled={busy || action.type === 'approval.pay' && !attachments.length}>确认</button></div></form></div>}
  </section>;
}
