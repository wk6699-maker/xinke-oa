/**
 * 工资管理面板：按月份、员工与状态筛选工资记录，支持登记、导入导出与打印工资条。
 * 票 05 起这里只管工资：登记与编辑表单没有款项状态，也没有任何付款字段；
 * 登记工资付款从「公司费用管理」的工资记录页签走，但工资条详情仍列出付款明细。
 */
import { useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { boardHeaderToolbarContext, boardTabActionsContext } from './boardHeaderToolbar';
import { Copy, Edit3, Plus, Printer, Trash2, Upload } from 'lucide-react';
import { ToolbarClear, ToolbarExport } from "./ui";
import { downloadPayrollTemplate, payrollExportCsv, readPayrollWorkbook, type PayrollImportRow } from '../services/payrollWorkbook';
import { payrollCopyDraft, payrollPaymentBatches, payrollPaymentDateLabel, payrollStatusLabels, type PayrollDraft } from '../services/payrollPayments';
import { PayrollPaymentList } from './PayrollPaymentList';
import { payrollVerifiedPaidMinor } from '../services/payrollExpenseSummary';
import { printPayrollPayslip } from '../services/payrollPayslip';
import { DashboardPagination, Modal, ScrollableRecords } from './Common';
import { InventorySearchPicker } from './PurchaseProductPicker';
import { salaryLabels, type PayrollRecord, type SalaryAmounts } from '../types/payroll';
import type { PermissionKey } from '../types/domain';
import './PayrollPanel.css';

const statuses = payrollStatusLabels;
const fields = Object.keys(salaryLabels) as (keyof SalaryAmounts)[];
const zero = Object.fromEntries(fields.map(key => [key, 0])) as SalaryAmounts;
const localDate = () => new Date().toLocaleDateString('sv-SE');
const money = (value: number) => value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// 表单只承载工资数据。票 05 撤掉了「登记时直接标记为已付款」的路径，
// 所以既没有款项状态，也没有随之展开的付款字段。
export type PayrollEditorForm = PayrollDraft & { id?: string; version?: number };
type Form = PayrollEditorForm;
type Data = { records: PayrollRecord[]; employees: { id: string; name: string; username: string }[] };

export function PayrollPanel({ canAccess, apiFetch, userId, readOnly = false, onChanged, sourceId, onClearSource, initialData, initialForm, initialDetail }: {
  canAccess: (key: PermissionKey) => boolean;
  apiFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  userId: string; readOnly?: boolean;
  onChanged?: () => void;
  sourceId?: string; onClearSource?: () => void;
  // 静态渲染用例用它注入初值，避免在无 DOM 环境里等异步加载。
  initialData?: Data;
  // 同上：直接渲染「登记工资」弹窗打开后的状态，静态渲染没有点击可以打开它。
  initialForm?: PayrollEditorForm;
  // 同上：直接渲染工资条详情弹窗，静态渲染没有点击可以打开它。
  initialDetail?: PayrollRecord;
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
  const [detail, setDetail] = useState<PayrollRecord | null>(() => initialDetail ?? null);
  // 打印与导出要把明细上的 accountId 翻成账户名；加载失败就退回显示 id，不挡页面。
  const [accounts, setAccounts] = useState<{ id: string; name: string }[]>([]);
  const importInput = useRef<HTMLInputElement>(null);
  const [importRows, setImportRows] = useState<PayrollImportRow[] | null>(null);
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
  // 只发命令、不关弹窗：收尾（清表单、重新拉数据）统一放在 command 里。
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
  // 票 05 起登记工资只有一个动作：保存工资数据。付款统归公司费用管理的工资记录页签，
  // 所以这里没有「先落草稿再登记付款」的两步提交，也没有需要重试保幂等的付款请求。
  function submitEditor(current: Form) {
    void command('save', current);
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
  const formNet = formGross - formDeduction;
  const duplicate = form && data.records.some(item => item.id !== form.id && item.employeeId === form.employeeId && item.month === form.month);
  const formIssue = duplicate ? '该员工本月已有工资记录，请修改原记录或选择其他月份。' : formDeduction > formGross ? '扣款合计不能超过应发合计，请检查收入和扣款金额。' : '';
  const employeeOptions = form?.id && !data.employees.some(item => item.id === form.employeeId) ? [...data.employees, { id: form.employeeId, name: data.records.find(item => item.id === form.id)?.employeeName || '', username: '' }] : data.employees;
  const validEmployee = form && employeeOptions.some(item => item.id === form.employeeId);
  const previousMonth = form?.month.match(/^\d{4}-\d{2}$/) ? (() => { const [year, month] = form.month.split('-').map(Number); return `${month === 1 ? year - 1 : year}-${String(month === 1 ? 12 : month - 1).padStart(2, '0')}`; })() : '';
  const previousRecord = form && data.records.find(item => item.employeeId === form.employeeId && item.month === previousMonth);
  // 公司费用管理「工资管理」页签：工具条投到卡片头签行，标题由板块承担，不再重复 h3。
  const boardHeaderToolbar = useContext(boardHeaderToolbarContext);
  // 页签行的操作槽位：公司费用管理的「工资管理」页签把导入 / 下载模板 / 登记工资
  // 投到页签行右侧，与页签同排；独立工资页与无页签行的板块并回工具条。
  const tabActions = useContext(boardTabActionsContext);
  const tabActionsSlot = boardHeaderToolbar.embedded ? tabActions.slot : null;
  // 三个操作按钮统一为同一套主按钮样式，与借款、日常费用的操作按钮一致。
  const actionButtons = (
    <>
      {allowed('payrollEdit') && <><input ref={importInput} type="file" accept=".xlsx" aria-label="导入工资文件" hidden onChange={async e => {
        const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
        setBusy(true); setError('');
        try { setImportRows(await readPayrollWorkbook(file, data.employees, data.records)); }
        catch (reason) { setError(reason instanceof Error ? reason.message : '读取失败'); }
        finally { setBusy(false); }
      }} /><button className="primary-btn small" disabled={busy || loading} onClick={() => importInput.current?.click()}><Upload size={15} />导入</button><button className="primary-btn small" disabled={busy} onClick={() => { void downloadPayrollTemplate().catch(() => setError('模板下载失败')); }}>下载模板</button></>}
      {allowed('payrollEdit') && <button className="primary-btn small" disabled={loading} onClick={() => { setError(''); setForm({ ...zero, employeeId: '', month: month || localDate().slice(0, 7), note: '' }); }}><Plus size={15} />登记工资</button>}
    </>
  );
  const toolbarControls = (
    <>
      {sourceId && <button className="text-btn" onClick={onClearSource}>清除来源筛选</button>}
      <label>月份<input aria-label="工资月份筛选" type="month" value={month} onChange={e => setMonth(e.target.value)} /></label>
      <div className="payroll-search-group">
        <input aria-label="搜索员工" placeholder="搜索员工" value={search} onChange={e => setSearch(e.target.value)} />
      </div>
      <select aria-label="工资状态" value={status} onChange={e => setStatus(e.target.value)}><option value="">全部状态</option>{Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
      <ToolbarClear filtered={!!(month || search || status)} onClear={() => { setMonth(''); setSearch(''); setStatus(''); }} />
      {canAccess('payrollExport') && <ToolbarExport disabled={loading || !filtered.length} onExport={exportCsv} />}
      {!tabActionsSlot && <div className="toolbar-actions">{actionButtons}</div>}
    </>
  );
  return <section className="payroll-page">
    {tabActionsSlot ? createPortal(actionButtons, tabActionsSlot) : null}
    {boardHeaderToolbar.embedded ? (
      boardHeaderToolbar.slot ? createPortal(toolbarControls, boardHeaderToolbar.slot) : null
    ) : (
      <div className="panel-head payroll-toolbar"><h3>{canAccess('payroll') ? '工资管理' : '我的工资条'}</h3>{toolbarControls}</div>
    )}
    {error && <p className="payroll-error" role="alert">{error}</p>}
    <div className="payroll-summary"><span>应发合计<strong>¥{money(totals.gross / 100)}</strong></span><span>实发合计<strong>¥{money(totals.net / 100)}</strong></span><span>已发放<strong>¥{money(totals.paid / 100)}</strong></span><span>待发放<strong>¥{money((totals.net - totals.paid) / 100)}</strong></span></div>
    <ScrollableRecords><table className="payroll-table"><thead><tr>{['月份', '员工', '应发工资', '扣款合计', '实发工资', '状态', '备注', '操作员', '操作'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>
      {visible.map(item => <tr key={item.id}><td>{item.month}</td><td><button className="text-btn" onClick={() => setDetail(item)}>{item.employeeName}</button></td><td>{money(item.gross)}</td><td>{money(item.deduction)}</td><td><strong>{money(item.net)}</strong></td><td><span className={`payroll-status ${item.status}`}>{statuses[item.status]}</span></td><td className="payroll-note" title={item.note}>{item.note || '-'}</td><td>{item.operatorName}</td><td><div className="payroll-actions">
        {allowed('payrollEdit') && item.status !== 'paid' && <button className="icon-btn" title="编辑工资" aria-label="编辑工资" disabled={busy} onClick={() => { setError(''); setForm({ ...payrollCopyDraft(item, item.month), id: item.id, version: item.version }); }}><Edit3 size={15} /></button>}
        {allowed('payrollEdit') && <button className="icon-btn" title="复制到其他月份" aria-label="复制到其他月份" onClick={() => { const [y, m] = item.month.split('-').map(Number); setError(''); setForm(payrollCopyDraft(item, `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}`)); }}><Copy size={15} /></button>}
        {canAccess('payrollExport') && <button className="icon-btn" title="打印工资条" aria-label="打印工资条" onClick={() => print(item)}><Printer size={15} /></button>}
        {allowed('payrollDelete') && item.status === 'draft' && <button className="icon-btn" title="删除草稿" aria-label="删除草稿" disabled={busy} onClick={() => { if (window.confirm('确认删除这条工资草稿？')) void command('delete', item); }}><Trash2 size={15} /></button>}
      </div></td></tr>)}
      {!visible.length && <tr><td colSpan={9}>{loading ? '加载中...' : '暂无工资记录'}</td></tr>}
    </tbody></table></ScrollableRecords>
    <DashboardPagination total={filtered.length} page={currentPage} pageSize={size} pageCount={pages} onPageChange={setPage} onPageSizeChange={setSize} />
    {importRows && <Modal title="工资导入预览" onClose={() => { if (!busy) setImportRows(null); }} className="payroll-modal">
      {error && <p role="alert" className="payroll-error">{error}</p>}
      <ScrollableRecords><table className="payroll-table"><thead><tr><th>行号</th><th>月份</th><th>员工</th>{fields.map(key => <th key={key}>{salaryLabels[key]}</th>)}<th>备注</th><th>校验结果</th></tr></thead><tbody>{importRows.map(row => <tr key={row.row}><td>{row.row}</td><td>{row.month}</td><td>{row.employeeName}</td>{fields.map(key => <td key={key}>{String(row[key])}</td>)}<td>{row.note}</td><td className={row.issues.length ? 'payroll-error' : ''}>{row.issues.join('；') || '可导入'}</td></tr>)}</tbody></table></ScrollableRecords>
      <div className="modal-actions"><span>共 {importRows.length} 条</span><button className="small-btn" disabled={busy} onClick={() => setImportRows(null)}>取消</button><button className="primary small-btn" disabled={busy || importRows.some(row => row.issues.length > 0)} onClick={() => void command('import', undefined, { rows: importRows })}>确认导入草稿</button></div>
    </Modal>}
    {form && <Modal title={form.id ? '编辑工资' : '登记工资'} onClose={() => { if (!busy) setForm(null); }} className="payroll-modal payroll-editor"><form onSubmit={e => { e.preventDefault(); if (!formIssue && validEmployee) submitEditor(form); }}>
      <div className="payroll-editor-body">
        <fieldset disabled={busy} className="payroll-section"><legend>基本信息</legend><div className="payroll-form">
          <label>工资月份<input required type="month" value={form.month} onChange={e => setForm({ ...form, month: e.target.value })} /></label>
          <label>员工<InventorySearchPicker name="员工" placeholder="请输入员工姓名" options={employeeOptions.map(item => ({ id: item.id, name: item.name }))} value={form.employeeId} onChange={employeeId => setForm({ ...form, employeeId })} onAdd={allowed('employees') ? name => { setError(''); setAddingEmployee(name); } : undefined} /></label>
        </div>{previousRecord && <button type="button" className="small-btn payroll-reuse" onClick={() => { if (window.confirm('将用上月金额替换当前收入及扣款，是否继续？')) setForm({ ...form, ...Object.fromEntries(fields.map(key => [key, previousRecord[key]])) }); }}><Copy size={14} />沿用上月工资</button>}</fieldset>
        {(['income', 'deduction'] as const).map(group => <fieldset disabled={busy} className="payroll-section" key={group}><legend>{group === 'income' ? '收入项目' : '扣款项目'}</legend><div className="payroll-form">{fields.filter(key => ['absence', 'insurance', 'housingFund', 'tax'].includes(key) === (group === 'deduction')).map(key => <label key={key}>{salaryLabels[key]}<input required type="number" min="0" max="10000000" step="0.01" value={form[key]} onFocus={e => e.target.select()} onChange={e => setForm({ ...form, [key]: e.target.value === '' ? '' : Number(e.target.value) } as Form)} /></label>)}</div></fieldset>)}
        <div className="payroll-form"><label className="payroll-wide">备注<textarea disabled={busy} rows={2} maxLength={2000} value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} /></label></div>
      </div>
      <div className="payroll-editor-footer">
        {(error || formIssue) && <p className="payroll-error" role="alert">{error || formIssue}</p>}
        <div className="payroll-calculation" aria-live="polite"><span>应发合计<strong>¥{money(formGross / 100)}</strong></span><b aria-hidden="true">−</b><span className="deduction">扣款合计<strong>¥{money(formDeduction / 100)}</strong></span><b aria-hidden="true">=</b><span className="net">实发工资<strong>¥{money(formNet / 100)}</strong></span></div>
        <div className="modal-actions"><button type="button" className="small-btn" disabled={busy} onClick={() => setForm(null)}>取消</button><button className="primary small-btn" disabled={busy || Boolean(formIssue) || !validEmployee}>{busy ? '保存中...' : '确定提交'}</button></div>
      </div>
    </form></Modal>}
    {detail && <Modal title={`${detail.employeeName} · ${detail.month} 工资条`} onClose={() => setDetail(null)}><dl className="payroll-detail">{fields.map(key => <div key={key}><dt>{salaryLabels[key]}</dt><dd>{money(detail[key])}</dd></div>)}<div><dt>应发合计</dt><dd>{money(detail.gross)}</dd></div><div><dt>扣款合计</dt><dd>{money(detail.deduction)}</dd></div><div><dt>实发工资</dt><dd><strong>{money(detail.net)}</strong></dd></div><div><dt>状态</dt><dd>{statuses[detail.status]}</dd></div><div><dt>发放日期</dt><dd>{payrollPaymentDateLabel(detail)}</dd></div></dl><div className="payroll-detail-payments"><h4>付款明细</h4><PayrollPaymentList payments={payrollPaymentBatches(detail)} /></div><p>{detail.note}</p>{canAccess('payrollExport') && <button className="small-btn" onClick={() => print(detail)}><Printer size={15} />打印工资条</button>}</Modal>}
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
