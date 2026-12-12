/**
 * 资金核实历史：列出待核实与已核实的收付记录，支持补充凭证、按账户分配金额、核实、撤回与驳回。
 */
import { downloadCsv } from '../services/csvExport';
import { randomUUID } from '../services/uuid';
import { PaymentAccountSelect } from './PaymentAccountSelect';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Trash2, Upload } from 'lucide-react';
import RecordFilter from './RecordFilter';
import { DashboardPagination, Modal, ScrollableRecords } from './Common';
import { InputNumber, ToolbarClear, ToolbarExport } from './ui';
import type { FundsAccount, FundsSource } from '../types/funds';
import type { Attachment, ReceiptReview } from '../types/domain';
import { fundsDecimalToMinor, fundsMinorToDecimal } from '../services/fundsMoney';
import { displaySourceNumber, sourceTypeLabel, historyAccountLabel, fundsIssueLabels as issues, sourceTypeOptions, filterBySourceType } from '../services/fundsHistoryPresentation';
import { evidenceStatusText } from '../services/fundEntity';

type Evidence = { counterpartyName?: string; note?: string; source?: FundsSource; accountIds?: string[]; status?: 'pending' | 'verified'; eventId?: string; eventVersion?: number; canRevoke?: boolean; canDeleteRejected?: boolean; receiptReview?: ReceiptReview; key: string; sourceType: string; sourceId: string; documentNumber?: string; recordNumber?: string | null; fingerprint: string; amountMinor: number | null; occurredOn: string | null; method: string | null; issues: string[]; attachments?: Attachment[] };
type Preview = { version: number; pending: Evidence[]; verified?: Evidence[]; excluded: unknown[] };

type Command = { type: 'funds.reconcile' | 'funds.reconcile.revoke' | 'funds.receipt.reject' | 'funds.cost.reject' | 'funds.payment.reject' | 'funds.receipt.delete' | 'funds.payment.delete'; eventId?: string; eventVersion?: number; paymentId?: string; sourceType?: string; sourceId?: string; reviewVersion?: number; verificationAttachments?: Attachment[]; operationId: string; version: number; sourceVersion: number; key: string; fingerprint: string; reason: string; supplement?: { occurredOn?: string; method?: string }; splits: { accountId: string; amountMinor: number }[] };
const deletePrompts: Record<string, string> = {
  customerReceipt: '确定删除这条已驳回回款吗？对应回款将删除，费用单欠款将重新计算。若它曾入账后撤销核实，账户流水里的实际收入与冲销记录也一并移除。',
  costPayment: '确定删除这条已驳回的零星付款吗？该付款记录将删除，成本费用的未付金额将重新计算。若它曾入账后撤销核实，账户流水里的实际支出与冲销记录也一并移除。',
  payrollPayment: '确定删除这条已驳回的工资付款吗？只删除这一笔付款，工资记录本身保留。若它曾入账后撤销核实，账户流水里的实际支出与冲销记录也一并移除。',
  dailyExpensePayment: '确定删除这条已驳回的日常费用付款吗？该付款记录将删除。若它曾入账后撤销核实，账户流水里的实际支出与冲销记录也一并移除。',
  borrowing: '确定删除这条已驳回的借款记录吗？该记录将从借款还款记录中移除。若它曾入账后撤销核实，账户流水里的实际收付与冲销记录也一并移除。',
};
const deletePrompt = (item: { sourceType: string }) => deletePrompts[item.sourceType] || '确定删除这条已驳回付款吗？';
const commandTypes = ['funds.reconcile', 'funds.reconcile.revoke', 'funds.receipt.reject', 'funds.cost.reject', 'funds.payment.reject', 'funds.receipt.delete', 'funds.payment.delete'];
const supplementable = new Set(['dateEvidenceMissing', 'baseReceiptDateUnverified', 'methodEvidenceMissing']);
type SortKey = 'counterpartyName' | 'note' | 'sourceType' | 'documentNumber' | 'amountMinor' | 'occurredOn' | 'method' | 'issues';
async function request<T>(command?: Command): Promise<T> {
  const response = await fetch(command ? '/api/funds/commands' : '/api/funds/history', { credentials: 'include', method: command ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: command ? JSON.stringify(command) : undefined });
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('历史核实接口不可用');
  const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.error || '历史核实失败'), { status: response.status });
  return body;
}

export function FundsHistory({ onOpenSource, onClearQuery, userId, accounts, onClose, onSaved, embedded = false, query = '', onLockedChange, onSummaryChange, filterSlot, exportSlot }: { onOpenSource?: (source: FundsSource, record: FundsSource['records'][number]) => void; onClearQuery?: () => void; userId: string; accounts: FundsAccount[]; onClose: () => void; onSaved: () => void; embedded?: boolean; query?: string; onLockedChange?: (locked: boolean) => void; onSummaryChange?: (summary: { pending: number; excluded: number } | null) => void; filterSlot?: HTMLElement | null; exportSlot?: HTMLElement | null }) {
  const key = `yunqiao-funds-history:${encodeURIComponent(userId)}`;
  const [preview, setPreview] = useState<Preview | null>(null);
  const [sourceChoice, setSourceChoice] = useState<Evidence | null>(null);
  const [openingSource, setOpeningSource] = useState(false);
  async function openSource(item: Evidence, target?: FundsSource['records'][number]) {
    if (!onOpenSource || openingSource) return;
    setOpeningSource(true); setError('');
    try {
      const latest = await request<Preview>();
      setPreview(latest);
      const current = [...latest.pending, ...(latest.verified || [])].find(value => value.key === item.key);
      const source = current?.source;
      if (!source?.records.length) throw new Error('来源记录不存在或无业务查看权限');
      const record = target ? source.records.find(value => value.id === target.id && value.paymentId === target.paymentId && value.documentId === target.documentId) : source.records.length === 1 ? source.records[0] : null;
      if (target && !record) throw new Error('来源记录已变化，请重新选择');
      if (record) { onOpenSource(source, record); setSourceChoice(null); }
      else setSourceChoice(current!);
    } catch (cause) { setError((cause as Error).message); }
    finally { setOpeningSource(false); }
  }
  useEffect(() => { onSummaryChange?.(preview ? { pending: preview.pending.length, excluded: preview.excluded.length } : null); }, [preview, onSummaryChange]);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Evidence | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<Evidence | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const singleAccount = Boolean(selected?.receiptReview || selected?.sourceType === 'supplierPayment' || selected?.sourceType === 'customerRefund' || selected?.sourceType === 'supplierRefund' || selected?.sourceType === 'payrollPayment' || selected?.sourceType === 'dailyExpensePayment');
  const needsProof = singleAccount;
  const [accountId, setAccountId] = useState('');
  const [reason, setReason] = useState('');
  const [proof, setProof] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const proofInput = useRef<HTMLInputElement>(null);
  const [actualDate, setActualDate] = useState('');
  const [actualMethod, setActualMethod] = useState('');
  const [splitAmount, setSplitAmount] = useState('');
  const [splits, setSplits] = useState<Command['splits']>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [sortKey, setSortKey] = useState<SortKey>('occurredOn');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const [filterOpen, setFilterOpen] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Command | null>(null);
  const [journalError, setJournalError] = useState(false);
  const locked = useRef(false);
  function selectEvidence(item: Evidence) {
    const id = item.receiptReview?.accountId || (item.accountIds?.length === 1 ? item.accountIds[0] : '');
    setSelected(item); setReason(''); setProof([]);
    setSplits(id && item.amountMinor !== null ? [{ accountId: id, amountMinor: item.amountMinor }] : []);
    setAccountId(id);
    setSplitAmount(item.amountMinor === null ? '' : fundsMinorToDecimal(item.amountMinor));
    setActualDate(''); setActualMethod('');
  }
  useEffect(() => { onLockedChange?.(busy || uploading || Boolean(pending)); }, [busy, uploading, pending, onLockedChange]);
  useEffect(() => {
    let active = true;
    void request<Preview>().then(value => { if (active) setPreview(value); }).catch(cause => { if (active) setError((cause as Error).message); });
    try {
      const raw = sessionStorage.getItem(key);
      if (raw) {
        const saved = JSON.parse(raw) as Command;
if (!commandTypes.includes(saved?.type) || typeof saved.operationId !== 'string' || !saved.operationId || typeof saved.key !== 'string' || typeof saved.fingerprint !== 'string' || typeof saved.reason !== 'string' || !Number.isSafeInteger(saved.version) || saved.sourceVersion !== 1 || !Array.isArray(saved.splits) || saved.type === 'funds.reconcile' && !saved.splits.length || saved.splits.some(split => !split || typeof split.accountId !== 'string' || !Number.isSafeInteger(split.amountMinor) || split.amountMinor <= 0)) throw new Error('未确认核实请求格式异常，请先核对，勿重复登记');
        if (saved.supplement && (typeof saved.supplement !== 'object' || Object.keys(saved.supplement).some(field => !['occurredOn', 'method'].includes(field)) || Object.values(saved.supplement).some(value => typeof value !== 'string' || !value.trim()))) throw new Error('未确认补充证据格式异常，请先核对，勿重复登记');
        setPending(saved);
      }
    } catch (cause) { setJournalError(true); setError((cause as Error).message); }
    return () => { active = false; };
  }, [key]);
  async function uploadProof(files: FileList | null) {
    if (!files?.length || uploading) return;
    setUploading(true); setError('');
    try {
      for (const file of Array.from(files)) {
        const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('附件读取失败')); reader.readAsDataURL(file); });
        const response = await fetch('/api/uploads', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: file.name, mime: file.type, dataUrl }) });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || '附件上传失败');
        setProof(current => [...current, body.attachment]);
      }
    } catch (cause) { setError((cause as Error).message); }
    finally { setUploading(false); }
  }
  async function removeRejected(item: Evidence) {
    if (locked.current || pending || !preview || !item.canDeleteRejected || !window.confirm(deletePrompt(item))) return;
    locked.current = true; setBusy(true); setError('');
    const command: Command = item.sourceType === 'customerReceipt'
      ? { type: 'funds.receipt.delete', operationId: randomUUID(), version: preview.version, sourceVersion: 1, key: item.key, fingerprint: item.fingerprint, paymentId: item.sourceId.slice('payment:'.length), reviewVersion: item.receiptReview!.version, reason: '', splits: [] }
      : { type: 'funds.payment.delete', operationId: randomUUID(), version: preview.version, sourceVersion: 1, key: item.key, fingerprint: item.fingerprint, sourceType: item.sourceType, sourceId: item.sourceId, reviewVersion: item.receiptReview!.version, reason: '', splits: [] };
    try {
      sessionStorage.setItem(key, JSON.stringify(command)); setPending(command);
      await request(command);
      sessionStorage.removeItem(key); setPending(null);
      onSaved(); setPreview(await request<Preview>());
    } catch (cause) {
      const failure = cause as Error & { status?: number };
      if ([400, 403, 409].includes(failure.status || 0)) { sessionStorage.removeItem(key); setPending(null); }
      setError(failure.message);
    } finally { locked.current = false; setBusy(false); }
  }
  function revokeVerified(item: Evidence) {
    setError(''); setRevokeReason('撤回后重新核实'); setRevokeTarget(item);
  }
  async function submitRevoke(item: Evidence) {
    if (locked.current || pending || !preview) return;
    const reasonText = revokeReason.trim();
    if (!reasonText || reasonText.length > 500) { setError('请填写撤销原因（最多500字）'); return; }
    locked.current = true; setBusy(true); setError('');
    try {
      const latest = await request<Preview>();
      setPreview(latest);
      const current = latest.verified?.find(value => value.key === item.key);
      if (!current) throw new Error('该单据已不在已核实列表，请关闭弹窗后查看最新状态');
      if (!current.eventId || !Number.isSafeInteger(current.eventVersion)) throw new Error('接口未返回完整核实记录编号和版本，请检查本地后端是否已更新并重启');
      if (item.eventId && item.eventId !== current.eventId) throw new Error('该单据已重新核实，请关闭弹窗后重新选择');
      const command: Command = { type: 'funds.reconcile.revoke', operationId: randomUUID(), version: latest.version, sourceVersion: 1, key: current.key, fingerprint: current.fingerprint, reason: reasonText, eventId: current.eventId, eventVersion: current.eventVersion, splits: [] };
      sessionStorage.setItem(key, JSON.stringify(command)); setPending(command);
      await request(command);
      sessionStorage.removeItem(key); setPending(null); setRevokeTarget(null);
      onSaved(); setPreview(await request<Preview>());
    }
    catch (cause) {
      const failure = cause as Error & { status?: number };
      if ([400, 403, 409].includes(failure.status || 0)) { sessionStorage.removeItem(key); setPending(null); }
      setError(failure.message);
    }
    finally { locked.current = false; setBusy(false); }
  }
  async function confirm(reject = false) {
    if (locked.current || !pending && (!preview || !selected)) return;
    locked.current = true; setBusy(true); setError('');
    try {
      let command = pending;
      if (!command && selected) {
        if (!reason.trim()) throw new Error(reject ? '请填写驳回原因' : '请填写核实依据');
        if (!reject && !splits.length) throw new Error('请选择资金账户并分配实际收付金额');
        if (!reject && needsProof && !proof.length) throw new Error('请上传核实凭证');
        if (!reject && splits.reduce((sum, split) => sum + BigInt(split.amountMinor), 0n) !== BigInt(selected.amountMinor!)) throw new Error('账户分配总额须等于实际收付金额');
        command = { type: reject ? ['payrollPayment', 'dailyExpensePayment', 'borrowing'].includes(selected.sourceType) ? 'funds.payment.reject' : selected.sourceType === 'costPayment' ? 'funds.cost.reject' : 'funds.receipt.reject' : 'funds.reconcile', operationId: randomUUID(), version: preview!.version, sourceVersion: 1, key: selected.key, fingerprint: selected.fingerprint, reason: reason.trim(), splits: reject ? [] : splits, ...(!reject && needsProof ? { verificationAttachments: proof } : {}), ...(selected.receiptReview ? { ...(selected.sourceType === 'customerReceipt' ? { paymentId: selected.sourceId.slice('payment:'.length) } : selected.sourceType === 'costPayment' ? { paymentId: selected.sourceId.slice('cost:'.length) } : {}), reviewVersion: selected.receiptReview.version } : {}) };
        if (!reject && proof.length) command.verificationAttachments = proof;
        const supplement: NonNullable<Command['supplement']> = {};
        if (selected.issues.some(issue => ['dateEvidenceMissing', 'baseReceiptDateUnverified'].includes(issue))) {
          if (!actualDate) throw new Error('请填写核实后的实际日期');
          supplement.occurredOn = actualDate;
        }
        if (selected.issues.includes('methodEvidenceMissing')) {
          if (!actualMethod.trim()) throw new Error('请填写核实后的收付方式');
          supplement.method = actualMethod.trim();
        }
        if (Object.keys(supplement).length) command.supplement = supplement;
        sessionStorage.setItem(key, JSON.stringify(command)); setPending(command);
      }
      await request(command!);
      sessionStorage.removeItem(key); setPending(null); setSelected(null); setSplits([]);
      setRevokeTarget(null);
      onSaved();
      setPreview(await request<Preview>());
    } catch (cause) {
      const failure = cause as Error & { status?: number };
      if (failure.status === 400 || failure.status === 409) {
        sessionStorage.removeItem(key); setPending(null);
        try { setPreview(await request<Preview>()); } catch { /* Retain the rejected evidence for review. */ }
        setSelected(null); setSplits([]);
      }
      setError(failure.message);
    } finally { locked.current = false; setBusy(false); }
  }
  useEffect(() => { setPage(1); }, [query, sortKey, sortDirection, from, to, typeFilter]);
  const search = query.trim().toLowerCase();
  const filtered = filterBySourceType([...(preview?.pending || []), ...(preview?.verified || [])], typeFilter).filter(item => (!from || (item.occurredOn || '') >= from) && (!to || (item.occurredOn || '') <= to) && (!search || [evidenceStatusText(item), sourceTypeLabel(item), item.counterpartyName, item.note, item.documentNumber, item.recordNumber, item.sourceId, item.occurredOn, historyAccountLabel(item, accounts), item.method, item.amountMinor === null ? '' : fundsMinorToDecimal(item.amountMinor), ...item.issues.map(issue => issues[issue] || issue)].some(value => value?.toLowerCase().includes(search))));
  const sorted = useMemo(() => {
    const getValue = (item: Evidence) => {
      if (sortKey === 'counterpartyName') return item.counterpartyName;
      if (sortKey === 'note') return item.note;
      if (sortKey === 'sourceType') return sourceTypeLabel(item);
      if (sortKey === 'documentNumber') return displaySourceNumber(item);
      if (sortKey === 'amountMinor') return item.amountMinor;
      if (sortKey === 'occurredOn') return item.occurredOn;
      if (sortKey === 'method') return historyAccountLabel(item, accounts);
      return evidenceStatusText(item);
    };
    return filtered.map((item, index) => ({ item, index })).sort((left, right) => {
      const a = getValue(left.item);
      const b = getValue(right.item);
      const aMissing = a === null || a === undefined || a === '';
      const bMissing = b === null || b === undefined || b === '';
      if (aMissing || bMissing) {
        if (aMissing && bMissing) return left.index - right.index;
        return aMissing ? 1 : -1;
      }
      let comparison: number;
      if (typeof a === 'number' && typeof b === 'number') comparison = a - b;
      else comparison = String(a).localeCompare(String(b), 'zh-CN', { numeric: true, sensitivity: 'base' });
      return (sortDirection === 'asc' ? comparison : -comparison) || (left.index - right.index);
    }).map(entry => entry.item);
  }, [filtered, sortDirection, sortKey, accounts]);
  const count = Math.max(1, Math.ceil(sorted.length / pageSize));
  const currentPage = Math.min(page, count);
  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDirection(value => value === 'asc' ? 'desc' : 'asc');
    else { setSortKey(key); setSortDirection('asc'); }
  }
  const sortLabel = (key: SortKey) => sortKey === key ? (sortDirection === 'asc' ? '升序' : '降序') : '未排序';
  const sortButton = (key: SortKey, label: string) => <button type="button" className="table-sort-button" onClick={() => toggleSort(key)} aria-label={`${label}，当前${sortLabel(key)}，点击切换排序`}>{label}<span aria-hidden="true">{sortKey === key ? (sortDirection === 'asc' ? ' ↑' : ' ↓') : ' ↕'}</span></button>;
  const download = () => {
    if (!sorted.length) return;
    const rows = [['来往单位', '实际日期', '类型', '来源编号', '实际金额（元）', '方式', '备注', '核实状态'], ...sorted.map(item => [item.counterpartyName || '-', item.occurredOn || '', sourceTypeLabel(item), displaySourceNumber(item), item.amountMinor == null ? '' : fundsMinorToDecimal(item.amountMinor), historyAccountLabel(item, accounts), item.note || '-', evidenceStatusText(item)])];
    downloadCsv(rows, 'funds-history.csv');
  };
  const exportButton = <ToolbarExport onExport={download} disabled={!preview || !sorted.length} />;
  const filterButton = <RecordFilter centered title="筛选资金核实" open={filterOpen} active={Boolean(from || to)} onOpenChange={setFilterOpen}><label>开始日期<input type="date" value={from} max={to || undefined} onChange={event => setFrom(event.target.value)} /></label><label>结束日期<input type="date" value={to} min={from || undefined} onChange={event => setTo(event.target.value)} /></label></RecordFilter>;
  const typeControls = <><select aria-label="类型" value={typeFilter} onChange={event => setTypeFilter(event.target.value)}><option value="">全部类型</option>{sourceTypeOptions().map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>{(query || from || to || typeFilter) && <ToolbarClear filtered onClear={() => { setFrom(''); setTo(''); setTypeFilter(''); onClearQuery?.(); setFilterOpen(false); }} />}</>;
  const content = <>
    {revokeTarget && <Modal title="撤销核实" onClose={() => { if (!busy && !pending) { setRevokeTarget(null); setError(''); } }}>
      <p>{sourceTypeLabel(revokeTarget)}{displaySourceNumber(revokeTarget) !== '-' ? ` · ${displaySourceNumber(revokeTarget)}` : ''} · {revokeTarget.amountMinor === null ? '-' : fundsMinorToDecimal(revokeTarget.amountMinor)} 元</p>
      <p>撤销后退回待核实，撤回对应资金入账，保留来源业务记录。</p>
      {error && <p role="alert" className="red">{error}</p>}
      <label>撤销原因<input aria-label="撤销原因" autoFocus maxLength={500} value={revokeReason} disabled={busy || Boolean(pending)} onChange={event => { setRevokeReason(event.target.value); setError(''); }} /></label>
      <div className="modal-actions">
        <button type="button" className="secondary-btn" disabled={busy || Boolean(pending)} onClick={() => { setRevokeTarget(null); setError(''); }}>取消</button>
        <button type="button" className="primary-btn" disabled={busy || !revokeReason.trim()} onClick={() => { void (pending ? confirm() : submitRevoke(revokeTarget)); }}>{busy ? '正在撤销…' : pending ? '重试撤销请求' : '确认撤销'}</button>
      </div>
    </Modal>}
    {sourceChoice?.source && <Modal title="选择来源业务" onClose={() => setSourceChoice(null)}>{sourceChoice.source.records.map(record => <button key={`${record.id}:${record.paymentId}`} type="button" className="secondary-btn" disabled={openingSource} onClick={() => { void openSource(sourceChoice, record); }}>{record.documentId} · {record.id}</button>)}</Modal>}
    {filterSlot && createPortal(filterButton, filterSlot)}
    {exportSlot && createPortal(<>{typeControls}{exportButton}</>, exportSlot)}

    {!preview && !error && <p role="status">正在读取历史资金…</p>}
    {error && !revokeTarget && !selected && <p role="alert" className="red">{error}</p>}
    {pending && !selected && <div role="status"><p>上次核实尚未确认：{pending.key}</p><button className="primary-btn" disabled={busy} onClick={() => { void confirm(); }}>{busy ? '正在确认' : '重试原核实请求'}</button></div>}
{preview && <>{!embedded && <p>待核实 {preview.pending.length} 笔</p>}<ScrollableRecords><table className="funds-history-table"><thead><tr><th scope="col">{sortButton('counterpartyName', '来往单位')}</th><th scope="col">{sortButton('occurredOn', '实际日期')}</th><th scope="col">{sortButton('sourceType', '类型')}</th><th scope="col">{sortButton('documentNumber', '来源编号')}</th><th scope="col">{sortButton('amountMinor', '实际金额（元）')}</th><th scope="col">{sortButton('method', '方式')}</th><th scope="col">{sortButton('note', '备注')}</th><th scope="col">{sortButton('issues', '核实状态')}</th><th scope="col">操作</th></tr></thead><tbody>{sorted.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(item => <tr key={item.key}><td>{item.counterpartyName || '-'}</td><td>{item.occurredOn || '待核实'}</td><td>{sourceTypeLabel(item)}</td><td className={item.receiptReview?.status === 'rejected' ? 'funds-rejected-status' : ''}>{onOpenSource && item.source?.records.length ? <button type="button" className="text-btn funds-history-source-link" disabled={openingSource || busy || Boolean(pending)} onClick={() => { void openSource(item); }}>{displaySourceNumber(item)}</button> : displaySourceNumber(item)}{!['customerReceipt', 'customerRefund'].includes(item.sourceType) && item.recordNumber && item.documentNumber && item.recordNumber !== item.documentNumber && <small className="funds-source-record-number">记录编号：{item.recordNumber}</small>}</td><td>{item.amountMinor === null ? '待核实' : fundsMinorToDecimal(item.amountMinor)}</td><td>{historyAccountLabel(item, accounts)}</td><td className="funds-history-note">{item.note || '-'}</td><td className={item.receiptReview?.status === 'rejected' ? 'funds-rejected-status' : ''}>{evidenceStatusText(item)}</td><td>{item.status === 'verified' ? (item.canRevoke === false ? <button type="button" className="secondary-btn" disabled title="该笔没有对应的资金入账记录，无需撤销">无需撤销</button> : <button type="button" className="secondary-btn danger" disabled={busy || Boolean(pending) || journalError} onClick={() => { void revokeVerified(item); }}>撤销核实</button>) : <button type="button" className="secondary-btn" disabled={item.receiptReview?.status === 'rejected' || busy || Boolean(pending) || journalError || item.issues.some(issue => !supplementable.has(issue))} onClick={() => { selectEvidence(item); }}>核实归属</button>}{item.canDeleteRejected && <button type="button" className="icon-btn danger" title="删除已驳回付款" aria-label="删除已驳回付款" disabled={busy || Boolean(pending) || journalError} onClick={() => { void removeRejected(item); }}><Trash2 size={15} /></button>}</td></tr>)}</tbody></table></ScrollableRecords><DashboardPagination page={currentPage} pageCount={count} pageSize={pageSize} total={sorted.length} onPageChange={value => { setPage(value); }} onPageSizeChange={value => { setPageSize(value); setPage(1); }} /></>}
    {selected && <Modal title="核实归属" className="funds-history-modal" onClose={() => { if (!busy && !uploading && !pending) { setSelected(null); setError(''); } }}>{error && <p role="alert" className="red">{error}</p>}{pending && <button type="button" className="primary-btn" disabled={busy} onClick={() => { void confirm(); }}>重试原核实请求</button>}<fieldset disabled={busy || uploading || Boolean(pending)} className="funds-account-fields"><legend>{displaySourceNumber(selected) === '-' ? sourceTypeLabel(selected) : `${sourceTypeLabel(selected)} · ${displaySourceNumber(selected)}`}</legend>
      {selected.issues.some(issue => ['dateEvidenceMissing', 'baseReceiptDateUnverified'].includes(issue)) && <label>核实实际日期<input aria-label="核实实际日期" type="date" required value={actualDate} onChange={event => setActualDate(event.target.value)} /></label>}
      {selected.issues.includes('methodEvidenceMissing') && <label>核实收付方式<PaymentAccountSelect label="核实收付方式" right="reconcile" accounts={{ version: 0, accounts, audit: [] }} accountId={accountId} value={actualMethod} onChange={(next, id) => { setActualMethod(next); setAccountId(id); }} /></label>}
      <label>资金账户<select aria-label="资金账户" disabled={Boolean(selected.receiptReview || singleAccount && selected.accountIds?.length === 1)} value={accountId} onChange={event => { const id = event.target.value; setAccountId(id); if (singleAccount) setSplits(id && selected.amountMinor !== null ? [{ accountId: id, amountMinor: selected.amountMinor }] : []); }}><option value="">请选择账户</option>{accounts.map(account => <option key={account.id} value={account.id}>{account.name}{!account.enabled ? '（已停用）' : ''}</option>)}</select></label>
      <label>分配金额（元）<InputNumber readOnly={singleAccount} value={splitAmount} onChange={setSplitAmount} /></label>
      {!singleAccount && <button type="button" className="secondary-btn" onClick={() => { try { const amountMinor = Number(fundsDecimalToMinor(splitAmount)); if (!accountId || amountMinor <= 0 || splits.some(split => split.accountId === accountId)) throw new Error('请选择未分配的账户并填写正数金额'); setSplits(current => [...current, { accountId, amountMinor }]); setError(''); } catch (cause) { setError((cause as Error).message); } }}>添加分配</button>}
      <div className="funds-full">{splits.map(split => <p key={split.accountId}>{accounts.find(account => account.id === split.accountId)?.name || split.accountId}：{fundsMinorToDecimal(split.amountMinor)} 元 · {!(actualDate || selected.occurredOn) ? '实际日期待核实' : (actualDate || selected.occurredOn!) < (accounts.find(account => account.id === split.accountId)?.openingDate || '') ? '期初之前，仅补归属' : '计入账户余额'} {!singleAccount && <button className="secondary-btn" onClick={() => setSplits(current => current.filter(value => value !== split))}>移除</button>}</p>)}</div>
      <label className="funds-full">核实依据 / 驳回原因<input required placeholder="请填写核实依据；驳回时填写原因" maxLength={500} value={reason} onChange={event => { setReason(event.target.value); setError(''); }} /></label>
      {needsProof && <div className="funds-full record-attachments" aria-label="核实凭证">
        <div className="record-attachments-head"><strong>核实凭证（必填）</strong><button type="button" className="secondary-btn" disabled={uploading || busy || Boolean(pending)} onClick={() => proofInput.current?.click()}><Upload size={15} />{uploading ? '上传中…' : '添加附件'}</button></div>
        <input ref={proofInput} aria-label="上传核实凭证" type="file" hidden multiple disabled={uploading || busy || Boolean(pending)} onChange={event => { void uploadProof(event.target.files); event.target.value = ''; }} />
        {selected.attachments?.length ? (
          <div className="attachment-list" aria-label="记录已上传凭证">
            <span className="attachment-empty">记录已上传：</span>
            {selected.attachments.map(file => <div className="attachment-item" key={file.id}><a href={file.url} target="_blank" rel="noreferrer">{file.name}</a></div>)}
            <button type="button" className="text-btn" disabled={busy} onClick={() => setProof(current => [...current, ...(selected.attachments || []).filter(file => !current.some(item => item.id === file.id))])}>使用记录凭证</button>
          </div>
        ) : null}
        <div className="attachment-list">{proof.map(file => <div className="attachment-item" key={file.id}><a href={file.url} target="_blank" rel="noreferrer">{file.name}</a></div>)}</div>
        {!proof.length && <span className="attachment-empty">{uploading ? '上传中…' : '暂无附件'}</span>}
      </div>}
      {needsProof && !proof.length && <p className="funds-full">请上传核实凭证后确认核实。</p>}
      <button type="button" className="primary-btn" disabled={uploading || needsProof && !proof.length} onClick={() => { void confirm(); }}>确认核实</button>
      {selected.receiptReview && <button type="button" className="secondary-btn danger" disabled={uploading} onClick={() => { void confirm(true); }}>驳回并退回更正</button>}
      <button type="button" className="secondary-btn" disabled={uploading} onClick={() => { setSelected(null); setError(''); }}>取消</button>
    </fieldset></Modal>}
  </>;
  return embedded ? <section className="funds-page-content" aria-label="资金核实">{content}</section> : <Modal title="资金核实" className="funds-history-modal" onClose={() => { if (!busy && !uploading && !pending) onClose(); }}>{content}</Modal>;
}
