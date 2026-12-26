/**
 * 客户成本付款管理：按客户成本汇总付款情况，支持筛选、批量或单笔登记付款及付款凭证维护。
 */
import { useEffect, useRef, useState } from "react";
import { randomUUID } from '../services/uuid';
import { ToolbarClear, ToolbarExport } from "./ui";
import { downloadCsv } from "../services/csvExport";
import { useNavigationSnapshot } from '../hooks/useNavigationHistory';
import { ArrowDown, ArrowUp, Check, ChevronDown, Edit3, Eye, Filter, Paperclip, Plus, Search, Trash2, Upload } from "lucide-react";
import type { Attachment, Client, CostItem, CostPaymentRecord } from "../types/domain";
import type { CostPaymentCommand } from '../types/costPayment';
import type { FundsAccountsData } from '../types/funds';
import { fundsDecimalToMinor, fundsMinorToDecimal } from '../services/fundsMoney';
import { clearCostPaymentRecovery, readCostPaymentRecovery, writeCostPaymentRecovery } from '../services/costPaymentRecovery';
import { DashboardPagination, Modal, ScrollableRecords } from "./Common";
import { FinancialToolbar } from "./FinancialToolbar";
import { PaymentAccountSelect, accountPaymentMethod } from './PaymentAccountSelect';
import "./UnpaidCostsPanel.css";
import { costPaidAmount as paidAmount, costRemainingAmount as remainingAmount, costPaymentSummary, costPaymentStatus } from '../services/costPaymentSummary';
import { isPostedReviewProjection } from '../services/fundsHistoryPresentation';

type Props = {
  initialCostId?: string;
  /** 票 21：从「查看记录」弹窗点「修改付款记录」时，打开弹窗后直接进入该付款记录的编辑态。 */
  initialPaymentId?: string;
  modalOnly?: boolean;
  onPaymentClose?: () => void;
  userId: string;
  incomingUnknownFilter?: { start: string; end: string; metric?: 'total' | 'paid' | 'unpaid' } | null;
  onUnknownFilterConsumed?: () => void;
  costs: CostItem[];
  clients: Client[];
  canPay: boolean;
  canEditPayment: boolean;
  canDeletePayment: boolean;
  formatMoney: (amount: number) => string;
  onOpenClient: (clientId: string, docId?: string, costId?: string) => void;
  upload: (file: File) => Promise<Attachment>;
  removeUpload: (id: string) => Promise<void>;
  onPay: (command: CostPaymentCommand) => Promise<void>;
  onEditCost?: (cost: CostItem) => void;
};


export function UnpaidCostsPanel({ initialCostId, initialPaymentId, modalOnly, onPaymentClose, userId, incomingUnknownFilter, onUnknownFilterConsumed, costs, clients, canPay, canEditPayment, canDeletePayment, formatMoney, onOpenClient, upload, removeUpload, onPay, onEditCost }: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [amountFilter, setAmountFilter] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [dateSort, setDateSort] = useState<'asc' | 'desc'>('desc');
  const resetSelection = () => { setPage(1); setSelectedIds([]); };
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [payIds, setPayIds] = useState<string[] | null>(null);
  const [paymentDate, setPaymentDate] = useState("");
  const [paymentAmount, setPaymentAmount] = useState("");
  const [editingPayment, setEditingPayment] = useState<CostPaymentRecord | null>(null);
  const [savedAttachments, setSavedAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<CostPaymentCommand | null>(null);
  const [pendingDelete, setPendingDelete] = useState<CostPaymentRecord | null>(null);
  const deletedPaymentId = useRef<string | null>(null);
  const pendingRef = useRef<CostPaymentCommand | null>(null);
  const locked = useRef(false);
  const [journalError, setJournalError] = useState(false);
  const [accounts, setAccounts] = useState<FundsAccountsData | null>(null);
  const [accountError, setAccountError] = useState('');
  const [accountRevision, setAccountRevision] = useState(0);
  const [method, setMethod] = useState('');
  const [splits, setSplits] = useState([{ accountId: '', amount: '' }]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const navigation = useNavigationSnapshot('cost-payments', {
    collapsed: [collapsed, setCollapsed], search: [search, setSearch], status: [status, setStatus],
    amountFilter: [amountFilter, setAmountFilter],
    dateSort: [dateSort, setDateSort],
    start: [start, setStart], end: [end, setEnd], page: [page, setPage], pageSize: [pageSize, setPageSize],
  });
  useEffect(() => {
    if (!incomingUnknownFilter || navigation.restoring) return;
    setStatus(incomingUnknownFilter.metric ? '' : 'unknown');
    setAmountFilter(incomingUnknownFilter.metric === 'total' ? '' : incomingUnknownFilter.metric || '');
    setSearch(''); setStart(incomingUnknownFilter.start); setEnd(incomingUnknownFilter.end);
    setCollapsed(false); setFilterOpen(false); setPage(1); setSelectedIds([]);
    onUnknownFilterConsumed?.();
  }, [incomingUnknownFilter, navigation.restoring, onUnknownFilterConsumed]);
  const uploaded = useRef<Attachment[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const operationId = useRef("");
  const handledInitialCostRef = useRef<string | null>(null);
  const handledInitialPaymentRef = useRef<string | null>(null);
  const canSave = pending?.action === 'delete' ? canDeletePayment : pending?.action === 'edit' || editingPayment ? canEditPayment : canPay;
  const formLocked = saving || uploading || !!pending;
  useEffect(() => {
    try {
      const command = readCostPaymentRecovery(sessionStorage, userId);
      if (!command) return;
      pendingRef.current = command; setPending(command); setPayIds(command.costIds);
      setPaymentDate(command.paymentDate); setPaymentAmount(String(command.amount ?? ''));
      setSavedAttachments(command.attachments); operationId.current = command.operationId;
      setMethod(command.funds?.method || '');
      if (command.funds) setSplits(command.funds.splits.map(split => ({ accountId: split.accountId, amount: fundsMinorToDecimal(split.amountMinor) })));
    } catch (cause) { setJournalError(true); setError((cause as Error).message); }
  }, [userId]);
  useEffect(() => {
    if (!payIds) return;
    let active = true;
    setAccounts(null); setAccountError('');
    void fetch('/api/funds/accounts', { credentials: 'include' }).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || '无法加载资金账户，请检查资金查看及入账权限');
      if (active) setAccounts(body);
    }).catch(cause => { if (active) setAccountError((cause as Error).message); });
    return () => { active = false; };
  }, [payIds, accountRevision]);
  const availableAccounts = accounts?.accounts.filter(account => account.enabled && account.effectiveRights?.includes('post')) || [];
  const company = (clientId: string) => clients.find(client => client.id === clientId)?.company || "客户已删除";
  const rows = costs.filter(cost => (!status || (status === "unknown" ? !costPaymentStatus(cost) : costPaymentStatus(cost) === status))
    && (!amountFilter || (amountFilter === 'paid' ? paidAmount(cost) !== 0 : costPaymentStatus(cost) === 'unpaid' && remainingAmount(cost) > 0))
    && (!start || cost.createdAt.slice(0, 10) >= start) && (!end || cost.createdAt.slice(0, 10) <= end)
    && [company(cost.clientId), cost.docId, cost.supplier, cost.note].some(text => text?.toLowerCase().includes(search.trim().toLowerCase())))
    .sort((a, b) => {
      const first = Date.parse(a.createdAt);
      const second = Date.parse(b.createdAt);
      if (!Number.isFinite(first)) return Number.isFinite(second) ? 1 : 0;
      if (!Number.isFinite(second)) return -1;
      return dateSort === 'desc' ? second - first : first - second;
    });
  const summary = costPaymentSummary(rows);
  const selected = costs.filter(cost => selectedIds.includes(cost.id) && costPaymentStatus(cost) === "unpaid");
  const selectedSupplier = selected[0]?.supplier?.trim();
  const payable = (cost: CostItem) => canPay && costPaymentStatus(cost) === "unpaid" && cost.amount > 0 && !!cost.supplier?.trim();
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const exportCostPayments = () => downloadCsv([
    ['客户名称', '时间', '费用单据', '上下游', '费用类型', '成本费用', '付款状态', '已付款金额', '未付款金额', '备注', '操作员'],
    ...rows.map(cost => [
      company(cost.clientId),
      cost.createdAt.slice(0, 10),
      cost.docId,
      cost.supplier || '未设置',
      cost.costType || '未设置',
      cost.amount.toFixed(2),
      costPaymentStatus(cost) === 'paid' ? '已付款' : costPaymentStatus(cost) === 'unpaid' ? '未付款' : '未设置',
      paidAmount(cost).toFixed(2),
      remainingAmount(cost).toFixed(2),
      cost.note || '',
      cost.operatorName || cost.operatorId || '',
    ]),
  ], '客户零星付款管理.csv');
  const currentPage = Math.min(page, pageCount);
  const visibleRows = rows.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const paymentCosts = costs.filter(cost => payIds?.includes(cost.id));
  const paymentHistory = Array.from(new Map(paymentCosts.flatMap(cost => cost.paymentRecords || []).map(record => [record.id, record])).values());
  const total = paymentCosts.reduce((sum, cost) => sum + Math.round(remainingAmount(cost) * 100) + (editingPayment ? Math.round((cost.paymentRecords?.find(record => record.id === editingPayment.id)?.amount || 0) * 100) : 0), 0) / 100;
  const openPayment = (ids: string[]) => {
    if (locked.current || pendingRef.current || journalError) return;
    setPayIds(ids); setError(""); uploaded.current = [];
    setEditingPayment(null); setSavedAttachments([]);
    setMethod(''); setSplits([{ accountId: '', amount: '' }]);
    operationId.current = randomUUID();
    setPaymentDate(new Date().toLocaleDateString("sv-SE"));
    setPaymentAmount((costs.filter(cost => ids.includes(cost.id)).reduce((sum, cost) => sum + Math.round(remainingAmount(cost) * 100), 0) / 100).toFixed(2));
  };
  const editPayment = (record: CostPaymentRecord) => {
    if (!canEditPayment || locked.current || pendingRef.current || journalError) return;
    for (const attachment of uploaded.current) void removeUpload(attachment.id);
    openPayment(record.costIds);
    setEditingPayment(record); setSavedAttachments(record.attachments);
    setMethod(record.paymentReview ? record.method || '' : '');
    setSplits([{ accountId: record.fundsAccountId || record.paymentReview?.accountId || '', amount: record.totalAmount.toFixed(2) }]);
    setPaymentDate(record.paymentDate); setPaymentAmount(record.totalAmount.toFixed(2));
  };
  const payableRef = useRef(payable);
  const openPaymentRef = useRef(openPayment);
  const editPaymentRef = useRef(editPayment);
  payableRef.current = payable;
  openPaymentRef.current = openPayment;
  editPaymentRef.current = editPayment;
  useEffect(() => {
    if (!initialCostId || !canPay) return;
    if (handledInitialCostRef.current === initialCostId) return;
    if (!costs.some(cost => cost.id === initialCostId && payableRef.current(cost))) return;
    handledInitialCostRef.current = initialCostId;
    openPaymentRef.current([initialCostId]);
  }, [initialCostId, canPay, costs]);
  // 票 21：从「查看记录」弹窗点「修改付款记录」进入编辑态，找到对应付款记录后复用 editPayment。
  useEffect(() => {
    if (!initialPaymentId || !canEditPayment || locked.current || pendingRef.current || journalError) return;
    if (handledInitialPaymentRef.current === initialPaymentId) return;
    const record = costs.flatMap(cost => cost.paymentRecords || []).find(item => item.id === initialPaymentId);
    if (!record) return;
    handledInitialPaymentRef.current = initialPaymentId;
    editPaymentRef.current(record);
  }, [initialPaymentId, canEditPayment, costs, journalError]);
  const deletePayment = (record: CostPaymentRecord) => {
    if (!canDeletePayment || locked.current || pendingRef.current || journalError) return;
    setError('');
    setPendingDelete(record);
  };
  const confirmDeletePayment = async () => {
    const record = pendingDelete;
    if (!record || locked.current || pendingRef.current || journalError) return;
    setPendingDelete(null);
    locked.current = true; setSaving(true); setError('');
    try { await submitCommand({ operationId: randomUUID(), costIds: record.costIds, action: 'delete', paymentId: record.id, expectedUpdatedAt: record.updatedAt || record.createdAt, paymentDate: record.paymentDate, attachments: [] }); }
    catch (failure) { setError(failure instanceof Error ? failure.message : '删除失败'); }
    finally { locked.current = false; setSaving(false); }
  };
  useEffect(() => {
    if (!deletedPaymentId.current || !payIds) return;
    if (paymentHistory.some(record => record.id === deletedPaymentId.current)) return;
    deletedPaymentId.current = null;
    setPaymentAmount(total.toFixed(2));
  }, [paymentHistory, payIds, total]);
  const closePayment = () => {
    if (locked.current || pendingRef.current || journalError) return;
    for (const attachment of uploaded.current) void removeUpload(attachment.id);
    uploaded.current = []; setPayIds(null); onPaymentClose?.();
  };
  const uploadVouchers = async (files: File[]) => {
    if (!files.length || locked.current || pendingRef.current || journalError) return;
    if ([...savedAttachments, ...files].reduce((sum, file) => sum + file.size, 0) > 200 * 1024 * 1024) { setError('付款凭证总大小不能超过200 MB'); return; }
    locked.current = true; setUploading(true); setError('');
    try {
      for (const file of files) {
        const attachment = await upload(file);
        uploaded.current.push(attachment);
        setSavedAttachments(current => [...current, attachment]);
      }
    } catch (failure) { setError(failure instanceof Error ? failure.message : '付款凭证上传失败，请重试'); }
    finally { locked.current = false; setUploading(false); }
  };
  const removeVoucher = async (attachment: Attachment) => {
    if (locked.current || pendingRef.current || journalError) return;
    locked.current = true; setUploading(true); setError('');
    try {
      // Existing vouchers stay on disk because saved payment records may still reference them.
      if (uploaded.current.some(file => file.id === attachment.id)) {
        await removeUpload(attachment.id);
        uploaded.current = uploaded.current.filter(file => file.id !== attachment.id);
      }
      setSavedAttachments(current => current.filter(file => file.id !== attachment.id));
    } catch (failure) { setError(failure instanceof Error ? failure.message : '移除付款凭证失败'); }
    finally { locked.current = false; setUploading(false); }
  };
  async function submitCommand(command: CostPaymentCommand) {
    if (!pendingRef.current) {
      writeCostPaymentRecovery(sessionStorage, userId, command);
      pendingRef.current = command; setPending(command);
    }
    try {
      await onPay(pendingRef.current);
    } catch (failure) {
      const status = (failure as { status?: number }).status;
      if (status === 400 || status === 409) {
        clearCostPaymentRecovery(sessionStorage, userId, command.operationId);
        pendingRef.current = null; setPending(null); setAccountRevision(value => value + 1);
      }
      throw failure;
    }
    // Keep the original request locked if browser storage cleanup fails after commit.
    clearCostPaymentRecovery(sessionStorage, userId, command.operationId);
    pendingRef.current = null; setPending(null);
    if (command.action === 'delete') {
      // 删除完成后登记成本付款界面保持打开，只刷新付款记录与未付金额。
      deletedPaymentId.current = command.paymentId || null;
      if (editingPayment?.id === command.paymentId) {
        uploaded.current = []; setEditingPayment(null); setSavedAttachments([]); setMethod(''); setSplits([{ accountId: '', amount: '' }]);
      }
      return;
    }
    uploaded.current = []; setPayIds(null); setSelectedIds([]); setEditingPayment(null); onPaymentClose?.();
  }
  const save = async () => {
    if (locked.current || !canSave || journalError) return;
    if (pendingRef.current) {
      locked.current = true; setSaving(true); setError('');
      try { await submitCommand(pendingRef.current); }
      catch (failure) { setError(failure instanceof Error ? failure.message : '付款结果未确认，请重试原请求'); }
      finally { locked.current = false; setSaving(false); }
      return;
    }
    if (!paymentDate) { setError("请选择付款日期"); return; }
    const amount = Number(paymentAmount);
    if (!Number.isFinite(amount) || amount <= 0 || Math.round(amount * 100) > Math.round(total * 100)) { setError("付款金额必须大于0且不能超过未付款金额"); return; }
    let funds: CostPaymentCommand['funds'];
    try {
      const amountMinor = fundsDecimalToMinor(paymentAmount);
      if (amountMinor <= 0) throw new Error('付款金额必须大于0');
      {
        if (!accounts || !availableAccounts.length) throw new Error(accountError || '没有可付款资金账户，请先配置账户及入账权限');
        if (!method) throw new Error('请选择付款方式');
        const account = availableAccounts.find(account => account.id === splits[0]?.accountId);
        if (!account) throw new Error('请选择可付款账户');
        funds = { version: accounts.version, method: accountPaymentMethod(account), splits: [{ accountId: account.id, amountMinor }] };
      }
    } catch (cause) { setError((cause as Error).message); return; }
    locked.current = true;
    setSaving(true); setError("");
    try {
      await submitCommand({ operationId: operationId.current, costIds: payIds || [], amount, paymentDate, attachments: savedAttachments, ...(funds ? { funds } : {}), ...(editingPayment ? { action: "edit" as const, paymentId: editingPayment.id, expectedUpdatedAt: editingPayment.updatedAt || editingPayment.createdAt, reviewVersion: editingPayment.paymentReview?.version || 0 } : {}) });
    } catch (failure) { setError(failure instanceof Error ? failure.message : "付款保存失败，请重试"); }
    finally { locked.current = false; setSaving(false); }
  };
  return <>{!modalOnly && <section className={`panel dashboard-panel unpaid-costs-panel ${collapsed ? "is-collapsed" : ""}`}>
    <div className="panel-head">
      <button className="panel-collapse-head" aria-label="客户零星付款管理" onClick={() => setCollapsed(value => !value)} aria-expanded={!collapsed}>
        <ChevronDown size={17} />
      </button>
      <h3 className="unpaid-costs-title">客户零星付款管理</h3>
      <FinancialToolbar standalone={false}>
        <div className="dashboard-filter-wrap" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFilterOpen(false); }}>
          <button type="button" className="secondary-btn small dashboard-filter-btn" aria-expanded={filterOpen} onClick={() => setFilterOpen(open => !open)}><Filter size={14} />筛选</button>
          {filterOpen && <div className="dashboard-filter-dropdown">
            <strong>筛选成本添加日期</strong><div className="form-grid">
              <input aria-label="开始日期" type="date" value={start} onChange={event => { setStart(event.target.value); resetSelection(); }} />
              <input aria-label="结束日期" type="date" value={end} onChange={event => { setEnd(event.target.value); resetSelection(); }} />
            </div><div className="modal-actions"><button type="button" className="primary-btn" onClick={() => setFilterOpen(false)}>确定</button></div>
          </div>}
        </div>
        <div className="search-wrap"><Search size={16} /><input type="search" aria-label="搜索成本付款" placeholder="搜索客户、上下游、单据或备注" value={search} onChange={event => { setSearch(event.target.value); resetSelection(); }} /></div>
        <select aria-label="筛选成本付款状态" value={status} onChange={event => { setStatus(event.target.value); setAmountFilter(''); setPage(1); setSelectedIds([]); }}>
          <option value="">全部状态</option><option value="paid">已付款</option><option value="unpaid">未付款</option><option value="unknown">未设置</option>
        </select>
        <ToolbarClear filtered={!!(search.trim() || status || start || end || amountFilter)} onClear={() => { setSearch(""); setStatus(""); setAmountFilter(''); setStart(""); setEnd(""); setFilterOpen(false); resetSelection(); }} />
        <ToolbarExport className="secondary-btn small" onExport={exportCostPayments} disabled={!rows.length} />
      </FinancialToolbar>
    </div>
      {amountFilter && <p role="status">当前仅显示有{amountFilter === 'paid' ? '已付款' : '未付款'}金额的成本词条（含分批付款）。</p>}
      <div className="unpaid-cost-totals" aria-label="客户成本付款统计">
        <span>总成本 <strong>{formatMoney(summary.total)}</strong></span>
        <span>已付款 <strong className="green">{formatMoney(summary.paid)}</strong></span>
        <span>未付款 <strong className="red">{formatMoney(summary.unpaid)}</strong></span>
        <span>未设置 <strong>{formatMoney(summary.unknown)}</strong></span>
      </div>
    {!collapsed && <div className="unpaid-cost-body">
      <div className="unpaid-cost-toolbar">
        {canPay && <button className="primary-btn small" disabled={!selected.length || !!pending || journalError} onClick={() => openPayment(selected.map(cost => cost.id))}><Plus size={15} />合并付款（{selected.length}）</button>}
      </div>
      <ScrollableRecords className="unpaid-cost-table">
        {error && !payIds && <div className="red" role="alert">{error}</div>}
        <table><thead><tr><th>选择</th><th>客户名称</th><th aria-sort={dateSort === 'desc' ? 'descending' : 'ascending'}><button type="button" className="table-sort-button" title="切换时间排序" onClick={() => { setDateSort(value => value === 'desc' ? 'asc' : 'desc'); setPage(1); }}>时间{dateSort === 'desc' ? <ArrowDown size={13} /> : <ArrowUp size={13} />}</button></th><th>费用单据</th><th>上下游</th><th>费用类型</th><th>成本费用</th><th>付款状态</th><th>备注</th><th>操作员</th><th>操作</th></tr></thead>
          <tbody>{visibleRows.map(cost => <tr key={cost.id}>
            <td><input type="checkbox" aria-label={`选择成本${cost.id}`} checked={selected.some(item => item.id === cost.id)} disabled={!payable(cost) || (!!selectedSupplier && cost.supplier?.trim() !== selectedSupplier)} onChange={event => setSelectedIds(event.target.checked ? [...selected.map(item => item.id), cost.id] : selectedIds.filter(id => id !== cost.id))} /></td>
            <td><button type="button" className="unpaid-cost-link" onClick={() => onOpenClient(cost.clientId)}>{company(cost.clientId)}</button></td><td style={{ whiteSpace: 'nowrap' }}>{Number.isFinite(Date.parse(cost.createdAt)) ? cost.createdAt.slice(0, 10) : '-'}</td><td><button type="button" className="unpaid-cost-link" onClick={() => onOpenClient(cost.clientId, cost.docId, cost.id)}>{cost.docId}</button></td><td>{cost.supplier || "未设置"}</td><td>{cost.costType || "未设置"}</td><td>{formatMoney(cost.amount)}</td>
            <td>{costPaymentStatus(cost) === "paid" ? "已付款" : costPaymentStatus(cost) === "unpaid" ? cost.paymentRecords?.length ? null : "未付款" : "未设置"}{!!cost.paymentRecords?.length && <small>已付 {formatMoney(paidAmount(cost))} · 未付 {formatMoney(remainingAmount(cost))}</small>}</td><td>{cost.note || "无备注"}</td>
            <td>{cost.operatorName || cost.operatorId || "未记录"}</td>
            <td>{payable(cost) ? <button className="icon-btn" title="登记付款" aria-label={`登记成本${cost.id}付款`} onClick={() => openPayment([cost.id])}><Plus size={16} /></button> : cost.paymentRecords?.length ? <button className="icon-btn" title="查看付款记录" aria-label={`查看成本${cost.id}付款记录`} onClick={() => openPayment([cost.id])}><Eye size={16} /></button> : cost.paymentStatus === 'paid' && !cost.sourceId && onEditCost && <button className="secondary-btn" onClick={() => onEditCost(cost)}>选择付款账户</button>}</td>
          </tr>)}</tbody></table>
        {!rows.length && <div className="empty">暂无匹配的成本词条</div>}
      </ScrollableRecords>
      <DashboardPagination total={rows.length} page={currentPage} pageSize={pageSize} pageCount={pageCount} onPageChange={setPage} onPageSizeChange={setPageSize} />
    </div>}
    </section>}
    {payIds && <Modal title={editingPayment ? "修改成本付款" : "登记成本付款"} onClose={closePayment} className="cost-payment-modal" backdropClassName="cost-payment-backdrop">
      <div className="form-grid">
        <div className="full cost-payment-summary">上下游：{paymentCosts[0]?.supplier} · {paymentCosts.length} 笔 · 未付款 {formatMoney(total)}</div>
        <div className="full record-attachments" aria-label="已有付款记录">
          <div className="record-attachments-head"><strong>付款记录</strong></div>
          {paymentHistory.length ? <ScrollableRecords className="cost-payment-history-wrap"><table className="cost-payment-history-table" aria-label="付款记录">
            <thead><tr><th scope="col">单据ID</th><th scope="col">付款日期</th><th scope="col">付款金额</th><th scope="col">付款方式</th><th scope="col">操作员</th><th scope="col">入账状态</th><th scope="col">附件</th>{(canEditPayment || canDeletePayment) && <th scope="col">操作</th>}</tr></thead>
            <tbody>{paymentHistory.map(record => <tr key={record.id}>
              <td>{(record.recordNumber || record.id).replace(/^FK-(\d{8})-0(\d{4})$/, 'FK$1$2')}</td>
              <td>{record.paymentDate || '-'}</td>
              <td>{formatMoney(record.totalAmount)}{record.costIds.length > 1 && <small>合并 {record.costIds.length} 笔</small>}</td>
              <td>{accounts?.accounts.find(account => account.id === (record.fundsAccountId || record.paymentReview?.accountId))?.name || ((record.fundsAccountId || record.paymentReview?.accountId) && !accounts ? '正在加载账户' : '—')}</td>
              <td>{record.operatorName || '-'}</td>
              <td>{isPostedReviewProjection(record.paymentReview) ? '已入账' : record.paymentReview?.status === 'verified' ? '已入账' : record.paymentReview?.status === 'rejected' ? `已驳回：${record.paymentReview.rejectionReason}` : record.paymentReview ? '待补录' : '未选择账户'}</td>
              <td>{record.attachments.length ? <div className="cost-payment-history-attachments">{record.attachments.map(file => <a className="icon-btn" key={file.id} href={file.url} title={`打开付款凭证 ${file.name}`} aria-label={`打开付款凭证 ${file.name}`} target="_blank" rel="noreferrer"><Paperclip size={15} /></a>)}</div> : '-'}</td>
              {(canEditPayment || canDeletePayment) && <td><div className="cost-payment-history-actions">{canEditPayment && <button type="button" className="icon-btn" disabled={formLocked} title="修改付款记录" aria-label="修改付款记录" onClick={() => editPayment(record)}><Edit3 size={15} /></button>}{canDeletePayment && <button type="button" className="icon-btn danger" disabled={formLocked} title="删除付款记录" aria-label="删除付款记录" onClick={() => void deletePayment(record)}><Trash2 size={15} /></button>}</div></td>}
            </tr>)}</tbody>
          </table></ScrollableRecords> : <span className="attachment-empty">暂无付款记录</span>}
        </div>
        {canSave && (total > 0 || pending) && <><div className="full cost-payment-main-fields"><label>本次付款金额<input type="number" min="0.01" max={total} step="0.01" value={paymentAmount} disabled={formLocked} onChange={event => { setPaymentAmount(event.target.value); if (splits.length === 1) setSplits(current => [{ ...current[0], amount: event.target.value }]); }} /></label>
        <label>付款日期<input type="date" value={paymentDate} disabled={formLocked} onChange={event => setPaymentDate(event.target.value)} /></label>
        <label>付款方式<PaymentAccountSelect value={method} accounts={accounts} accountId={splits[0]?.accountId} disabled={formLocked} onChange={(next, accountId) => { setMethod(next); setSplits([{ accountId, amount: paymentAmount }]); }} /></label>
        </div>
        {!pending && accountError && <p className="full red" role="alert">{accountError}</p>}
        <div className="full record-attachments">
          <div className="record-attachments-head"><strong>付款凭证</strong><button type="button" className="secondary-btn" disabled={formLocked} onClick={() => fileInput.current?.click()}><Upload size={15} />{uploading ? '处理中…' : '添加附件'}</button></div>
          <input ref={fileInput} aria-label="付款凭证" type="file" hidden multiple disabled={formLocked} accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt" onChange={event => {
          const files = Array.from(event.target.files || []); event.target.value = ''; void uploadVouchers(files);
        }} />
          <div className="attachment-list" aria-live="polite">{savedAttachments.map(file => <div className="attachment-item" key={file.id}><a href={file.url} target="_blank" rel="noreferrer" title={`在线预览 ${file.name}`}>{file.name}</a><button type="button" className="icon-btn danger" disabled={formLocked} aria-label={`移除付款凭证${file.name}`} title={`移除付款凭证${file.name}`} onClick={() => void removeVoucher(file)}><Trash2 size={15} /></button></div>)}</div>
          {!savedAttachments.length && <span className="attachment-empty">{uploading ? '上传中…' : '暂无附件'}</span>}
        </div>
        </>}
        {pending && <p className="full" role="status">付款操作结果尚未确认，请重试原请求，勿重复登记。</p>}
        {error && <div className="full red" role="alert">{error}</div>}
      </div>
      <div className="modal-actions"><button className="secondary-btn" disabled={formLocked} onClick={closePayment}>取消</button>{canSave && (total > 0 || pending) && <button className="primary-btn" disabled={saving || uploading || journalError} onClick={() => void save()}><Check size={16} />{saving ? "正在保存" : pending ? '重试原付款请求' : "确认付款"}</button>}</div>
    </Modal>}
    {pendingDelete && <Modal title="删除付款记录" onClose={() => { if (!saving) setPendingDelete(null); }} className="confirm-modal" backdropClassName="confirm-backdrop">
      <p className="confirm-message">{pendingDelete.costIds.length > 1 ? "确定删除这笔合并付款记录？关联成本的付款记录将同步删除。" : "确定删除这笔付款记录？"}</p>
      <div className="modal-actions"><button type="button" className="secondary-btn" disabled={saving} onClick={() => setPendingDelete(null)}>取消</button><button type="button" className="primary-btn" disabled={saving} onClick={() => void confirmDeletePayment()}><Trash2 size={16} />确认删除</button></div>
    </Modal>}
  </>;
}
