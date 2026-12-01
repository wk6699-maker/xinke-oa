/**
 * 内部转账记录：按日期筛选并导出资金账户间的转账记录，支持冲销与更正登记。
 */
import { downloadCsv } from '../services/csvExport';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Download, History } from 'lucide-react';
import RecordFilter from './RecordFilter';
import { DashboardPagination, Modal, ScrollableRecords } from './Common';
import { fundsDecimalToMinor, fundsMinorToDecimal as money } from '../services/fundsMoney';
import type { FundsAccount } from '../types/funds';

type Transfer = { id: string; version: number; fromAccountId: string; toAccountId: string; amountMinor: number; feeMinor: number; occurredOn: string; note: string; corrected: boolean; correctionReason: string; canCorrect: boolean };
type List = { version: number; transfers: Transfer[] };
type Replacement = { fromAccountId: string; toAccountId: string; amountMinor: number; feeMinor: number; occurredOn: string; note: string };
type Command = { type: 'funds.transfer.correct'; operationId: string; version: number; eventId: string; eventVersion: number; reason: string; replacement?: Replacement };
async function request(command?: Command): Promise<List> {
  const response = await fetch(command ? '/api/funds/commands' : '/api/funds/transfers', { credentials: 'include', method: command ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: command ? JSON.stringify(command) : undefined });
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('转账记录接口不可用');
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || '转账记录请求失败'), { status: response.status });
  return data;
}

export function FundsTransferHistory({ userId, accounts, onSaved, embedded = false, active = false, query = '', revision = 0, onLockedChange, filterSlot, exportSlot, clearSlot, onClearQuery }: { userId: string; accounts: FundsAccount[]; onSaved: () => void; embedded?: boolean; active?: boolean; query?: string; revision?: number; onLockedChange?: (locked: boolean) => void; filterSlot?: HTMLElement | null; exportSlot?: HTMLElement | null; clearSlot?: HTMLElement | null; onClearQuery?: () => void }) {
  const key = `yunqiao-funds-transfer-correction:${encodeURIComponent(userId)}`;
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<List | null>(null);
  const [selected, setSelected] = useState<Pick<Transfer, 'id' | 'version'> | null>(null);
  const [reason, setReason] = useState('');
  const [replace, setReplace] = useState(false);
  const [replacement, setReplacement] = useState<Replacement>({ fromAccountId: '', toAccountId: '', amountMinor: 0, feeMinor: 0, occurredOn: '', note: '' });
  const [amount, setAmount] = useState('');
  const [fee, setFee] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState('');
  const [invalidJournal, setInvalidJournal] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const pending = useRef<Command | null>(null);
  const lock = useRef(false);
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(key);
      if (!raw) return;
      const saved = JSON.parse(raw) as Command;
      if (saved?.type !== 'funds.transfer.correct' || typeof saved.operationId !== 'string' || !saved.operationId || typeof saved.eventId !== 'string' || !saved.eventId || !Number.isSafeInteger(saved.version) || !Number.isSafeInteger(saved.eventVersion) || typeof saved.reason !== 'string' || !saved.reason.trim()) throw new Error('未确认更正记录格式异常，请先核对，勿重复更正');
      const next = saved.replacement;
      if (next && (!Number.isSafeInteger(next.amountMinor) || next.amountMinor <= 0 || !Number.isSafeInteger(next.feeMinor) || next.feeMinor < 0 || ['fromAccountId', 'toAccountId', 'occurredOn', 'note'].some(field => typeof next[field as keyof Replacement] !== 'string'))) throw new Error('未确认更正记录格式异常，请先核对，勿重复更正');
      pending.current = saved; setOpen(true); setSelected({ id: saved.eventId, version: saved.eventVersion }); setReason(saved.reason); setReplace(Boolean(next)); setUncertain(true);
      if (next) { setReplacement(next); setAmount(money(next.amountMinor)); setFee(money(next.feeMinor)); }
    } catch (cause) { setInvalidJournal(true); setError((cause as Error).message); }
  }, [key]);
  useEffect(() => { onLockedChange?.(busy || uncertain || invalidJournal); }, [busy, uncertain, invalidJournal, onLockedChange]);
  useEffect(() => { setPage(1); }, [query, from, to]);
  useEffect(() => {
    if (!open && !(embedded && active)) return;
    let current = true;
    void request().then(value => { if (current) setData(value); }).catch(cause => { if (current) setError((cause as Error).message); });
    return () => { current = false; };
  }, [open, embedded, active, revision]);
  function choose(item: Transfer) { setSelected(item); setReason(''); setReplace(false); setReplacement({ fromAccountId: item.fromAccountId, toAccountId: item.toAccountId, amountMinor: item.amountMinor, feeMinor: item.feeMinor, occurredOn: item.occurredOn, note: item.note }); setAmount(money(item.amountMinor)); setFee(money(item.feeMinor)); setError(''); }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!selected || !data || lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      if (!pending.current) {
        const command: Command = { type: 'funds.transfer.correct', operationId: crypto.randomUUID(), version: data.version, eventId: selected.id, eventVersion: selected.version, reason: reason.trim(), ...(replace ? { replacement: { ...replacement, amountMinor: Number(fundsDecimalToMinor(amount)), feeMinor: Number(fundsDecimalToMinor(fee)) } } : {}) };
        sessionStorage.setItem(key, JSON.stringify(command)); pending.current = command;
      }
      await request(pending.current);
      sessionStorage.removeItem(key); pending.current = null; setUncertain(false); setSelected(null); onSaved(); setData(await request());
    } catch (cause) {
      const failure = cause as Error & { status?: number };
      if (failure.status === 400 || failure.status === 409) {
        sessionStorage.removeItem(key); pending.current = null; setUncertain(false);
        try { setData(await request()); } catch { /* Preserve the rejected correction for review. */ }
      } else setUncertain(Boolean(pending.current));
      setError(failure.message);
    } finally { lock.current = false; setBusy(false); }
  }
  const available = accounts.filter(account => account.enabled && account.effectiveRights?.includes('transfer') && account.effectiveRights?.includes('correct'));
  const search = query.trim().toLowerCase();
  const filtered = (data?.transfers || []).filter(item => (!from || item.occurredOn >= from) && (!to || item.occurredOn <= to) && (!search || [item.occurredOn, item.note, item.correctionReason, item.id, money(item.amountMinor), money(item.feeMinor), item.corrected ? '已冲销' : '已入账', accounts.find(account => account.id === item.fromAccountId)?.name, accounts.find(account => account.id === item.toAccountId)?.name].some(value => value?.toLowerCase().includes(search))));
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, pages);
  const download = () => {
    const rows = [['日期', '转出账户', '转入账户', '金额（元）', '手续费（元）', '备注', '状态'], ...filtered.map(item => [item.occurredOn, accounts.find(account => account.id === item.fromAccountId)?.name || '', accounts.find(account => account.id === item.toAccountId)?.name || '', money(item.amountMinor), money(item.feeMinor), item.note || item.correctionReason || '', item.corrected ? '已冲销' : '已入账'])];
    downloadCsv(rows, 'funds-transfers.csv');
  };
  const exportButton = <button type="button" className="secondary-btn" disabled={!data || !filtered.length} onClick={download}><Download size={15} />导出</button>;
  const filterButton = <RecordFilter centered title="筛选转账记录" open={filterOpen} active={Boolean(from || to)} onOpenChange={setFilterOpen}><label>开始日期<input type="date" value={from} max={to || undefined} onChange={event => setFrom(event.target.value)} /></label><label>结束日期<input type="date" value={to} min={from || undefined} onChange={event => setTo(event.target.value)} /></label></RecordFilter>;
  const content = <>
      {filterSlot && (!embedded || active) && createPortal(filterButton, filterSlot)}
{clearSlot && (!embedded || active) && createPortal((from || to || query) && <button type="button" className="secondary-btn" onClick={() => { setFrom(''); setTo(''); onClearQuery?.(); setFilterOpen(false); }}>清除筛选</button>, clearSlot)}
      {exportSlot && (!embedded || active) && createPortal(exportButton, exportSlot)}

      {!data && !error && <p role="status">正在读取转账记录…</p>}
      {error && <p role="alert" className="red">{error}</p>}
      {selected ? <form onSubmit={event => { void submit(event); }}><fieldset className="funds-account-fields" disabled={busy || uncertain}>
        <label className="funds-full">更正原因<input required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
        <label className="funds-enabled funds-full"><input type="checkbox" checked={replace} onChange={event => setReplace(event.target.checked)} />冲销后同时登记正确转账</label>
        {replace && <>
          <label>更正转出账户<select aria-label="更正转出账户" required value={replacement.fromAccountId} onChange={event => setReplacement({ ...replacement, fromAccountId: event.target.value })}><option value="">请选择账户</option>{available.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
          <label>更正转入账户<select aria-label="更正转入账户" required value={replacement.toAccountId} onChange={event => setReplacement({ ...replacement, toAccountId: event.target.value })}><option value="">请选择账户</option>{available.filter(account => account.id !== replacement.fromAccountId).map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
          <label>更正转账金额（元）<input required inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} /></label>
          <label>更正手续费（元）<input required inputMode="decimal" value={fee} onChange={event => setFee(event.target.value)} /></label>
          <label>更正实际日期<input type="date" required max={new Date().toLocaleDateString('sv-SE')} value={replacement.occurredOn} onChange={event => setReplacement({ ...replacement, occurredOn: event.target.value })} /></label>
          <label className="funds-full">更正备注<input maxLength={500} value={replacement.note} onChange={event => setReplacement({ ...replacement, note: event.target.value })} /></label>
        </>}
      </fieldset>{uncertain && <p role="status">更正结果尚未确认，请重试原请求，勿重复操作。</p>}<div className="form-actions"><button type="button" className="secondary-btn" disabled={busy || uncertain} onClick={() => setSelected(null)}>返回记录</button><button type="submit" className="primary-btn" disabled={busy || !data}>{busy ? '正在提交' : uncertain ? '重试原更正请求' : '确认冲销更正'}</button></div></form> : <>
        <ScrollableRecords><table><thead><tr><th>日期</th><th>转出账户</th><th>转入账户</th><th>金额（元）</th><th>手续费（元）</th><th>备注 / 更正原因</th><th>状态</th><th>操作</th></tr></thead><tbody>{filtered.slice((current - 1) * pageSize, current * pageSize).map(item => <tr key={item.id}><td>{item.occurredOn}</td><td>{accounts.find(account => account.id === item.fromAccountId)?.name}</td><td>{accounts.find(account => account.id === item.toAccountId)?.name}</td><td>{money(item.amountMinor)}</td><td>{money(item.feeMinor)}</td><td>{item.note}{item.correctionReason && <p>{item.correctionReason}</p>}</td><td>{item.corrected ? '已冲销' : '已入账'}</td><td>{item.canCorrect && <button type="button" className="secondary-btn" onClick={() => choose(item)}>冲销更正</button>}</td></tr>)}</tbody></table>{data && !filtered.length && <p className="empty">暂无转账记录</p>}</ScrollableRecords>
        {data && <DashboardPagination page={current} pageCount={pages} pageSize={pageSize} total={filtered.length} onPageChange={setPage} onPageSizeChange={setPageSize} />}
      </>}
  </>;
  if (embedded) return <section className="funds-page-content" aria-label="内部转账">{content}</section>;
  return <>
    <button type="button" className="secondary-btn" disabled={invalidJournal || busy || uncertain} onClick={() => { setError(''); setOpen(true); }}><History size={15} />内部转账</button>
    {invalidJournal && <p role="alert" className="red">{error}</p>}
    {open && <Modal title="内部转账" className="funds-history-modal" onClose={() => { if (!lock.current && !pending.current) { setOpen(false); setSelected(null); } }}>
      {content}
    </Modal>}
  </>;
}
