/**
 * 工资管理面板：按月份、员工与状态筛选工资记录，支持登记、导入导出与打印工资条。
 */
import { useEffect, useRef, useState } from 'react';
import { Copy, Edit3, Paperclip, Plus, Printer, Trash2, Upload, Wallet, X } from 'lucide-react';
import { ToolbarClear, ToolbarExport } from "./ui";
import { downloadPayrollTemplate, payrollExportCsv, readPayrollWorkbook, type PayrollImportRow } from '../services/payrollWorkbook';
import { payrollCopyDraft, payrollPaymentBatches, payrollPaymentDateLabel, payrollStatusLabels, payrollUnpaidMinor, type PayrollDraft, type PayrollPaymentMode } from '../services/payrollPayments';
import { PayrollPaymentList, PayrollPaymentNumbers } from './PayrollPaymentList';
import { payrollVerifiedPaidMinor } from '../services/payrollExpenseSummary';
import { printPayrollPayslip } from '../services/payrollPayslip';
import { DashboardPagination, Modal, ScrollableRecords } from './Common';
import { InventorySearchPicker } from './PurchaseProductPicker';
import { PayrollPaymentDialog, emptyPayrollPaymentDraft, payrollPaymentIssue, payrollPaymentMissing, type PayrollPaymentDraft } from './PayrollPaymentDialog';
import { pickedFiles, uploadPayrollAttachments } from '../services/payrollAttachments';
import { PaymentAccountSelect } from './PaymentAccountSelect';
import { randomUUID } from '../services/uuid';
import { salaryLabels, type PayrollRecord, type SalaryAmounts } from '../types/payroll';
import type { PermissionKey } from '../types/domain';
import './PayrollPanel.css';

const statuses = payrollStatusLabels;
const fields = Object.keys(salaryLabels) as (keyof SalaryAmounts)[];
const zero = Object.fromEntries(fields.map(key => [key, 0])) as SalaryAmounts;
const localDate = () => new Date().toLocaleDateString('sv-SE');
const money = (value: number) => value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// 编辑已有记录时表单只承载工资数据；登记新记录时多一个款项状态二选一，
// 选「已付款」才带付款字段，提交时串行落草稿再记一笔待核实明细。
export type PayrollEditorForm = PayrollDraft & { id?: string; version?: number; mode?: PayrollPaymentMode; payment?: PayrollPaymentDraft };
type Form = PayrollEditorForm;
type Data = { records: PayrollRecord[]; employees: { id: string; name: string; username: string }[] };

// 已付款路径重试时要判断「工资数据有没有变」：只有金额与归属变了才重新保存草稿，
// 否则重发 save 会撞上服务端的「该员工当月工资已存在」。
const salarySignature = (form: Form) => JSON.stringify([form.employeeId, form.month, fields.map(key => form[key]), form.note]);

const emptyPayment = (netMinor: number): PayrollPaymentDraft => emptyPayrollPaymentDraft(netMinor > 0 ? (netMinor / 100).toFixed(2) : '');

export function PayrollPanel({ canAccess, apiFetch, userId, readOnly = false, onChanged, sourceId, onClearSource, initialData, initialForm }: {
  canAccess: (key: PermissionKey) => boolean;
  apiFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  userId: string; readOnly?: boolean;
  onChanged?: () => void;
  sourceId?: string; onClearSource?: () => void;
  // 静态渲染用例用它注入初值，避免在无 DOM 环境里等异步加载。
  initialData?: Data;
  // 同上：直接渲染「登记工资」弹窗打开后的状态，静态渲染没有点击可以打开它。
  initialForm?: PayrollEditorForm;
}) {
  const [data, setData] = useState<Data>(() => initialData ?? { records: [], employees: [] });
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [month, setMonth] = useState(localDate().slice(0, 7));
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [form, setForm] = useState<Form | null>(() => initialForm ?? null);
  const [addingEmployee, setAddingEmployee] = useState<string | null>(null);
  const [detail, setDetail] = useState<PayrollRecord | null>(null);
  const [paying, setPaying] = useState<PayrollRecord | null>(null);
  // 打印与导出要把明细上的 accountId 翻成账户名；加载失败就退回显示 id，不挡页面。
  const [accounts, setAccounts] = useState<{ id: string; name: string }[]>([]);
  const importInput = useRef<HTMLInputElement>(null);
  const [importRows, setImportRows] = useState<PayrollImportRow[] | null>(null);
  // 已付款路径的两步提交状态：草稿落库结果与付款操作的幂等 ID，都只活在这一次弹窗会话里。
  const savedDraft = useRef<{ id: string; version: number; signature: string } | undefined>(undefined);
  const pendingPayment = useRef<{ signature: string; operationId: string } | undefined>(undefined);
  const attachmentLock = useRef(false);
  const allowed = (key: PermissionKey) => !readOnly && canAccess('payroll') && canAccess(key);
  const canExport = canAccess('payrollExport');
  const accountNames = Object.fromEntries(accounts.map(account => [account.id, account.name]));
  async function load() {
    const response = await apiFetch('/api/payroll');
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || '工资数据加载失败');
    setData(body);
  }
  useEffect(() => {
    let active = true;
    setLoading(true);
    apiFetch('/api/payroll').then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || '工资数据加载失败');
      if (active) setData(body);
    }).catch(reason => { if (active) setError(String(reason.message)); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [userId, apiFetch]);
  useEffect(() => setPage(1), [month, search, status, size]);
  // 账户名只在打印/导出时用到，且不该为没权限的人多打一次接口。
  useEffect(() => {
    if (!canExport) return;
    let active = true;
    apiFetch('/api/funds/accounts').then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || '资金账户加载失败');
      if (active) setAccounts(body.accounts || []);
    }).catch(() => { if (active) setAccounts([]); });
    return () => { active = false; };
  }, [apiFetch, canExport]);
  const filtered = data.records.filter(item => sourceId ? item.id === sourceId : (!month || item.month === month) && (!status || item.status === status) && item.employeeName.toLowerCase().includes(search.trim().toLowerCase())).sort((a, b) => b.month.localeCompare(a.month) || a.employeeName.localeCompare(b.employeeName, 'zh-CN'));
  const pages = Math.max(1, Math.ceil(filtered.length / size));
  const currentPage = Math.min(page, pages);
  const visible = filtered.slice((currentPage - 1) * size, currentPage * size);
  // 已发放按已核实明细累加：部分发放如实显示，老模型无明细时回落到记录级已发放。
  // 不能用 status === 'paid' 代替——记录级三态由明细重算，部分发放时仍是 unpaid。
  const totals = filtered.reduce((sum, item) => ({ gross: sum.gross + Math.round(item.gross * 100), net: sum.net + Math.round(item.net * 100), paid: sum.paid + payrollVerifiedPaidMinor(item) }), { gross: 0, net: 0, paid: 0 });
  // 只发命令、不关弹窗：登记工资的「已付款」路径要在保存与登记付款之间拿到记录 id 与 version。
  async function send(type: string, record?: PayrollRecord | Form, extra = {}) {
    const response = await apiFetch('/api/payroll/commands', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, id: record?.id, version: record?.version, ...(type === 'save' ? { data: record } : {}), ...extra }) });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || '保存失败');
    return body.result as PayrollRecord;
  }
  async function command(type: string, record?: PayrollRecord | Form, extra = {}) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      await send(type, record, extra);
      setForm(null); setDetail(null); setImportRows(null);
      await load();
      onChanged?.();
    } catch (reason) { setError(reason instanceof Error ? reason.message : '操作失败'); }
    finally { setBusy(false); }
  }
  // 登记工资选「已付款」时两步串行：先落草稿，再记一笔待核实明细。
  // 草稿的 id 与 version 记在 ref 里，第二步失败后重试不会重复保存（同月同员工会被判重复），
  // 只有工资数据被改过才带 id/version 重新保存一次。
  async function submitEditor(current: Form) {
    if (busy) return;
    if (current.id || current.mode !== 'paid' || !current.payment) { void command('save', current); return; }
    if (paymentIssue) { setError(paymentIssue); return; }
    // 填完了才提交：账户、日期、凭证缺哪样就提示哪样，不让用户对着灰按钮猜。
    if (paymentMissing) { setError(paymentMissing); return; }
    setBusy(true); setError('');
    const payment = current.payment;
    try {
      const signature = salarySignature(current);
      if (!savedDraft.current || savedDraft.current.signature !== signature) {
        const record = await send('save', savedDraft.current ? { ...current, id: savedDraft.current.id, version: savedDraft.current.version } : current);
        savedDraft.current = { id: record.id, version: record.version, signature };
      }
      // 指纹按整条记录算，必须在保存之后重新取，不能沿用弹窗打开时的旧值。
      const contextResponse = await apiFetch(`/api/payroll/payment?id=${encodeURIComponent(savedDraft.current.id)}`);
      const context = await contextResponse.json();
      if (!contextResponse.ok) throw new Error(context.error || '工资付款上下文加载失败');
      const data = { id: context.id, fingerprint: context.fingerprint, amount: Number(payment.amount || (formNet / 100).toFixed(2)), date: payment.date, method: payment.method, accountId: payment.accountId, note: payment.note, attachments: payment.attachments };
      // 同一份付款内容重试复用同一个操作 ID，内容变了才换新，避免重复登记两笔。
      const request = JSON.stringify(data);
      if (pendingPayment.current?.signature !== request) pendingPayment.current = { signature: request, operationId: randomUUID() };
      const response = await apiFetch('/api/payroll/commands', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'payroll.payment.register', operationId: pendingPayment.current.operationId, data }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || '登记付款失败');
      savedDraft.current = undefined; pendingPayment.current = undefined;
      setForm(null); setDetail(null); setImportRows(null);
      await load(); onChanged?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '登记工资失败');
      // 草稿已经落库就让它出现在列表里：用户可以继续用行操作的「登记付款」补完。
      if (savedDraft.current) await load().catch(() => {});
    } finally { setBusy(false); }
  }
  // 打印视图由 payrollPayslip 生成 HTML：一条记录按付款批次展开成多行，才可能被静态用例覆盖。
  function print(record: PayrollRecord) {
    printPayrollPayslip(record, { accountNames });
  }
  function exportCsv() {
    const csv = payrollExportCsv(filtered, { accountNames });
    const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a'); a.href = url; a.download = `工资-${month || '全部'}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const formGross = form ? fields.filter(key => !['absence', 'insurance', 'housingFund', 'tax'].includes(key)).reduce((sum, key) => sum + Math.round(form[key] * 100), 0) : 0;
  const formDeduction = form ? ['absence', 'insurance', 'housingFund', 'tax'].reduce((sum, key) => sum + Math.round(form[key as keyof SalaryAmounts] * 100), 0) : 0;
  // 已付款路径第一步成功后，草稿已经在列表里；重试时不能把它自己当成「重复记录」拦下来。
  const savedDraftId = savedDraft.current?.id;
  const duplicate = form && data.records.some(item => item.id !== form.id && item.id !== savedDraftId && item.employeeId === form.employeeId && item.month === form.month);
  const formIssue = duplicate ? '该员工本月已有工资记录，请修改原记录或选择其他月份。' : formDeduction > formGross ? '扣款合计不能超过应发合计，请检查收入和扣款金额。' : '';
  // 「已付款」只在登记新记录时可选，且必须真有「登记工资发放」权限——否则提交到一半会被服务端拒绝。
  const canPay = allowed('payrollPay');
  const payMode: PayrollPaymentMode = form?.mode === 'paid' && !form.id && canPay ? 'paid' : 'unpaid';
  const payment = form?.payment;
  const formNet = formGross - formDeduction;
  // 付款校验只用到金额口径：前端这里未付金额就是实发，服务端会按真实明细再算一遍。
  // 金额留空时按实发算，与 placeholder 的提示一致。
  const paidAmount = payment && payment.amount === '' && formNet > 0 ? (formNet / 100).toFixed(2) : payment?.amount || '';
  // 只把「填错了」（金额格式、超出上限）算作 issue：它边填边提示、也压住提交按钮。
  // 账户、日期、凭证空着是刚展开表单的正常状态，等点提交时再由 submitEditor 报出，见 paymentMissing。
  const paymentIssue = payMode === 'paid' && payment
    ? payrollPaymentIssue({ ...payment, amount: paidAmount }, { id: '', docId: '', amountMinor: formNet, paidMinor: 0, remainingMinor: formNet, fingerprint: '' })
    : '';
  const paymentMissing = payMode === 'paid' && payment ? payrollPaymentMissing(payment) : '';
  const employeeOptions = form?.id && !data.employees.some(item => item.id === form.employeeId) ? [...data.employees, { id: form.employeeId, name: data.records.find(item => item.id === form.id)?.employeeName || '', username: '' }] : data.employees;
  const validEmployee = form && employeeOptions.some(item => item.id === form.employeeId);
  const previousMonth = form?.month.match(/^\d{4}-\d{2}$/) ? (() => { const [year, month] = form.month.split('-').map(Number); return `${month === 1 ? year - 1 : year}-${String(month === 1 ? 12 : month - 1).padStart(2, '0')}`; })() : '';
  const previousRecord = form && data.records.find(item => item.employeeId === form.employeeId && item.month === previousMonth);
  return <section className="payroll-page">
    <div className="panel-head payroll-toolbar"><h3>{canAccess('payroll') ? '工资管理' : '我的工资条'}</h3>
      {sourceId && <button className="text-btn" onClick={onClearSource}>清除来源筛选</button>}
      <label>月份<input aria-label="工资月份筛选" type="month" value={month} onChange={e => setMonth(e.target.value)} /></label>
      <div className="payroll-search-group">
        <input aria-label="搜索员工" placeholder="搜索员工" value={search} onChange={e => setSearch(e.target.value)} />
      </div>
      <select aria-label="工资状态" value={status} onChange={e => setStatus(e.target.value)}><option value="">全部状态</option>{Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
      <ToolbarClear filtered={!!(month || search || status)} onClear={() => { setMonth(''); setSearch(''); setStatus(''); }} />
      {canAccess('payrollExport') && <ToolbarExport disabled={loading || !filtered.length} onExport={exportCsv} />}
      <div className="toolbar-actions">
        {allowed('payrollEdit') && <><input ref={importInput} type="file" accept=".xlsx" aria-label="导入工资文件" hidden onChange={async e => {
          const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
          setBusy(true); setError('');
          try { setImportRows(await readPayrollWorkbook(file, data.employees, data.records)); }
          catch (reason) { setError(reason instanceof Error ? reason.message : '读取失败'); }
          finally { setBusy(false); }
        }} /><button className="small-btn" disabled={busy || loading} onClick={() => importInput.current?.click()}><Upload size={15} />导入</button><button className="small-btn" disabled={busy} onClick={() => { void downloadPayrollTemplate().catch(() => setError('模板下载失败')); }}>下载模板</button></>}
        {allowed('payrollEdit') && <button className="primary small-btn" disabled={loading} onClick={() => { setError(''); setForm({ ...zero, employeeId: '', month: month || localDate().slice(0, 7), note: '' }); }}><Plus size={15} />登记工资</button>}
      </div>
    </div>
    {error && <p className="payroll-error" role="alert">{error}</p>}
    <div className="payroll-summary"><span>应发合计<strong>¥{money(totals.gross / 100)}</strong></span><span>实发合计<strong>¥{money(totals.net / 100)}</strong></span><span>已发放<strong>¥{money(totals.paid / 100)}</strong></span><span>待发放<strong>¥{money((totals.net - totals.paid) / 100)}</strong></span></div>
    <ScrollableRecords><table className="payroll-table"><thead><tr>{['月份', '员工', '应发工资', '扣款合计', '实发工资', '状态', '发放日期', '备注', '操作员', '操作'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>
      {visible.map(item => <tr key={item.id}><td>{item.month}</td><td><button className="text-btn" onClick={() => setDetail(item)}>{item.employeeName}</button></td><td>{money(item.gross)}</td><td>{money(item.deduction)}</td><td><strong>{money(item.net)}</strong></td><td><span className={`payroll-status ${item.status}`}>{statuses[item.status]}</span></td><td className="payroll-paid-date">{payrollPaymentDateLabel(item)}<PayrollPaymentNumbers payments={payrollPaymentBatches(item)} /></td><td className="payroll-note" title={item.note}>{item.note || '-'}</td><td>{item.operatorName}</td><td><div className="payroll-actions">
        {allowed('payrollEdit') && item.status !== 'paid' && <button className="icon-btn" title="编辑工资" aria-label="编辑工资" disabled={busy} onClick={() => { setError(''); setForm({ ...payrollCopyDraft(item, item.month), id: item.id, version: item.version }); }}><Edit3 size={15} /></button>}
        {allowed('payrollPay') && payrollUnpaidMinor(item) > 0 && <button className="icon-btn" title="登记付款" aria-label="登记付款" disabled={busy} onClick={() => { setError(''); setPaying(item); }}><Wallet size={15} /></button>}
        {allowed('payrollEdit') && <button className="icon-btn" title="复制到其他月份" aria-label="复制到其他月份" onClick={() => { const [y, m] = item.month.split('-').map(Number); setError(''); setForm(payrollCopyDraft(item, `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}`)); }}><Copy size={15} /></button>}
        {canAccess('payrollExport') && <button className="icon-btn" title="打印工资条" aria-label="打印工资条" onClick={() => print(item)}><Printer size={15} /></button>}
        {allowed('payrollDelete') && item.status === 'draft' && <button className="icon-btn" title="删除草稿" aria-label="删除草稿" disabled={busy} onClick={() => { if (window.confirm('确认删除这条工资草稿？')) void command('delete', item); }}><Trash2 size={15} /></button>}
      </div></td></tr>)}
      {!visible.length && <tr><td colSpan={10}>{loading ? '加载中...' : '暂无工资记录'}</td></tr>}
    </tbody></table></ScrollableRecords>
    <DashboardPagination total={filtered.length} page={currentPage} pageSize={size} pageCount={pages} onPageChange={setPage} onPageSizeChange={setSize} />
    {importRows && <Modal title="工资导入预览" onClose={() => { if (!busy) setImportRows(null); }} className="payroll-modal">
      {error && <p role="alert" className="payroll-error">{error}</p>}
      <ScrollableRecords><table className="payroll-table"><thead><tr><th>行号</th><th>月份</th><th>员工</th>{fields.map(key => <th key={key}>{salaryLabels[key]}</th>)}<th>备注</th><th>校验结果</th></tr></thead><tbody>{importRows.map(row => <tr key={row.row}><td>{row.row}</td><td>{row.month}</td><td>{row.employeeName}</td>{fields.map(key => <td key={key}>{String(row[key])}</td>)}<td>{row.note}</td><td className={row.issues.length ? 'payroll-error' : ''}>{row.issues.join('；') || '可导入'}</td></tr>)}</tbody></table></ScrollableRecords>
      <div className="modal-actions"><span>共 {importRows.length} 条</span><button className="small-btn" disabled={busy} onClick={() => setImportRows(null)}>取消</button><button className="primary small-btn" disabled={busy || importRows.some(row => row.issues.length > 0)} onClick={() => void command('import', undefined, { rows: importRows })}>确认导入草稿</button></div>
    </Modal>}
    {form && <Modal title={form.id ? '编辑工资' : '登记工资'} onClose={() => { if (!busy) { setForm(null); savedDraft.current = undefined; pendingPayment.current = undefined; } }} className="payroll-modal payroll-editor"><form onSubmit={e => { e.preventDefault(); if (!formIssue && validEmployee) void submitEditor(form); }}>
      <div className="payroll-editor-body">
        <fieldset disabled={busy} className="payroll-section"><legend>基本信息</legend><div className={form.id ? 'payroll-form' : 'payroll-form payroll-form-basic'}>
          <label>工资月份<input required type="month" value={form.month} onChange={e => setForm({ ...form, month: e.target.value })} /></label>
          <label>员工<InventorySearchPicker name="员工" placeholder="请输入员工姓名" options={employeeOptions.map(item => ({ id: item.id, name: item.name }))} value={form.employeeId} onChange={employeeId => setForm({ ...form, employeeId })} onAdd={allowed('employees') ? name => { setError(''); setAddingEmployee(name); } : undefined} /></label>
          {/* 款项状态只在登记新记录时出现，与月份、员工同行：付款状态在「登记」这一刻选一次，之后的批次走行上的「登记付款」。 */}
          {!form.id && <label>款项状态<select aria-label="工资款项状态" value={payMode} onChange={e => { const mode = e.target.value as PayrollPaymentMode; setForm({ ...form, mode, payment: mode === 'paid' ? (form.payment || emptyPayment(formNet)) : undefined }); }}>
            <option value="unpaid">未付款</option>
            <option value="paid" disabled={!canPay}>已付款</option>
          </select>{!canPay && <span className="payroll-payment-mode-hint" role="note">无登记工资发放权限</span>}</label>}
        </div>{previousRecord && <button type="button" className="small-btn payroll-reuse" onClick={() => { if (window.confirm('将用上月金额替换当前收入及扣款，是否继续？')) setForm({ ...form, ...Object.fromEntries(fields.map(key => [key, previousRecord[key]])) }); }}><Copy size={14} />沿用上月工资</button>}</fieldset>
        {(['income', 'deduction'] as const).map(group => <fieldset disabled={busy} className="payroll-section" key={group}><legend>{group === 'income' ? '收入项目' : '扣款项目'}</legend><div className="payroll-form">{fields.filter(key => ['absence', 'insurance', 'housingFund', 'tax'].includes(key) === (group === 'deduction')).map(key => <label key={key}>{salaryLabels[key]}<input required type="number" min="0" max="10000000" step="0.01" value={form[key]} onFocus={e => e.target.select()} onChange={e => setForm({ ...form, [key]: e.target.value === '' ? '' : Number(e.target.value) } as Form)} /></label>)}</div></fieldset>)}
        {/* 已付款才展开这四个字段：付款方式由账户类型决定，选账户即带出，不再单独展示。 */}
        {/* 金额留空时按当前实发自动带出，改小即视为部分付款。 */}
        {payMode === 'paid' && payment && <fieldset disabled={busy} className="payroll-section"><legend>付款信息</legend>
          <div className="payroll-form">
            {/* 金额的原生 required/min/max 会抢在前端校验之前拦下提交，用户只看到浏览器气泡、看不到我们的提示；
                空金额按实发登记（与 placeholder 一致），填错由 paymentIssue 报，所以这里不挂原生校验属性。 */}
            <label>付款金额<input aria-label="工资付款金额" type="number" step="0.01" value={payment.amount} placeholder={formNet > 0 ? (formNet / 100).toFixed(2) : ''} onFocus={event => event.target.select()} onChange={event => { setError(''); setForm({ ...form, payment: { ...payment, amount: event.target.value } }); }} /></label>
            <label>发放日期<input aria-label="工资发放日期" type="date" value={payment.date} onChange={event => { setError(''); setForm({ ...form, payment: { ...payment, date: event.target.value } }); }} /></label>
            <label>付款账户<PaymentAccountSelect required={false} label="工资付款账户" value={payment.method} accountId={payment.accountId} disabled={busy} onChange={(method, accountId) => { setError(''); setForm({ ...form, payment: { ...payment, method, accountId } }); }} /></label>
          </div>
          <div className="payroll-payment-upload">
            <label className="secondary-btn attachment-upload-btn"><Paperclip size={15} />付款凭证<input hidden type="file" multiple aria-label="上传工资付款凭证" onChange={async event => {
              const files = pickedFiles(event.target);
              if (!files.length || attachmentLock.current) return;
              attachmentLock.current = true; setBusy(true); setError('');
              try { await uploadPayrollAttachments(files, apiFetch, attachment => setForm(current => current?.payment ? { ...current, payment: { ...current.payment, attachments: [...current.payment.attachments, attachment] } } : current)); }
              catch (reason) { setError(reason instanceof Error ? reason.message : '上传凭证失败'); }
              finally { attachmentLock.current = false; setBusy(false); }
            }} /></label>
            {/* 没有附件时不渲染空框：.record-attachments 自带边框与底色，空着就是一个空方块。 */}
            {payment.attachments.length > 0 && <div className="record-attachments">{payment.attachments.map(file => <span key={file.id}><a href={file.url} target="_blank" rel="noreferrer">{file.name}</a><button type="button" className="icon-btn" title="移除凭证" aria-label={`移除${file.name}`} onClick={() => setForm({ ...form, payment: { ...payment, attachments: payment.attachments.filter(item => item.id !== file.id) } })}><X size={13} /></button></span>)}</div>}
          </div>
        </fieldset>}
        <div className="payroll-form"><label className="payroll-wide">备注<textarea disabled={busy} rows={2} maxLength={2000} value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} /></label></div>
      </div>
      <div className="payroll-editor-footer">
        {(error || formIssue || paymentIssue) && <p className="payroll-error" role="alert">{error || formIssue || paymentIssue}</p>}
        <div className="payroll-calculation" aria-live="polite"><span>应发合计<strong>¥{money(formGross / 100)}</strong></span><b aria-hidden="true">−</b><span className="deduction">扣款合计<strong>¥{money(formDeduction / 100)}</strong></span><b aria-hidden="true">=</b><span className="net">实发工资<strong>¥{money(formNet / 100)}</strong></span></div>
        <div className="modal-actions"><button type="button" className="small-btn" disabled={busy} onClick={() => { setForm(null); savedDraft.current = undefined; pendingPayment.current = undefined; }}>取消</button><button className="primary small-btn" disabled={busy || Boolean(formIssue) || Boolean(paymentIssue) || !validEmployee}>{busy ? '保存中...' : payMode === 'paid' ? '保存并登记付款' : '确定提交'}</button></div>
      </div>
    </form></Modal>}
    {detail && <Modal title={`${detail.employeeName} · ${detail.month} 工资条`} onClose={() => setDetail(null)}><dl className="payroll-detail">{fields.map(key => <div key={key}><dt>{salaryLabels[key]}</dt><dd>{money(detail[key])}</dd></div>)}<div><dt>应发合计</dt><dd>{money(detail.gross)}</dd></div><div><dt>扣款合计</dt><dd>{money(detail.deduction)}</dd></div><div><dt>实发工资</dt><dd><strong>{money(detail.net)}</strong></dd></div><div><dt>状态</dt><dd>{statuses[detail.status]}</dd></div><div><dt>发放日期</dt><dd>{payrollPaymentDateLabel(detail)}</dd></div></dl><div className="payroll-detail-payments"><h4>付款明细</h4><PayrollPaymentList payments={payrollPaymentBatches(detail)} /></div><p>{detail.note}</p>{canAccess('payrollExport') && <button className="small-btn" onClick={() => print(detail)}><Printer size={15} />打印工资条</button>}</Modal>}
    {paying && <PayrollPaymentDialog record={paying} apiFetch={apiFetch} onClose={() => setPaying(null)} onSaved={async () => { await load(); onChanged?.(); }} />}
    {addingEmployee !== null && <Modal title="增加员工" onClose={() => { if (!busy) setAddingEmployee(null); }}><form onSubmit={async event => {
      event.preventDefault(); if (busy) return;
      setBusy(true); setError('');
      try {
        const response = await apiFetch('/api/payroll/commands', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'employeeCreate', name: addingEmployee.trim() }) });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || '添加员工失败');
        await load();
        onChanged?.();
        setForm(current => current ? { ...current, employeeId: body.result.id } : current);
        setAddingEmployee(null);
      } catch (reason) { setError(reason instanceof Error ? reason.message : '添加员工失败'); }
      finally { setBusy(false); }
    }}><label>员工姓名<input aria-label="员工姓名" required maxLength={100} disabled={busy} value={addingEmployee} onChange={event => setAddingEmployee(event.target.value)} /></label>{error && <p role="alert" className="payroll-error">{error}</p>}<div className="modal-actions"><button type="button" className="small-btn" disabled={busy} onClick={() => setAddingEmployee(null)}>取消</button><button className="primary small-btn" disabled={busy || !addingEmployee.trim()}>添加员工</button></div></form></Modal>}
  </section>;
}
