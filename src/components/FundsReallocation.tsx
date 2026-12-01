/**
 * 资金账户更正弹窗：按原因调整某笔收付记录在各资金账户的分配金额。
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Modal } from './Common';
import { InputNumber } from './ui';
import { fundsDecimalToMinor, fundsMinorToDecimal } from '../services/fundsMoney';
import type { FundsAccount } from '../types/funds';

export type FundsCorrection = { eventVersion: number; amountMinor: number; splits: { accountId: string; amountMinor: number }[] };
type Command = { type: 'funds.event.reallocate'; operationId: string; version: number; eventId: string; eventVersion: number; reason: string; splits: { accountId: string; amountMinor: number }[] };
export function FundsReallocation({ userId, accountId, accounts, selected, onClose, onSaved }: {
  userId: string; accountId: string; accounts: FundsAccount[];
  selected: { eventId: string; version: number; correction: FundsCorrection } | null;
  onClose: () => void; onSaved: () => void;
}) {
  const key = `yunqiao-funds-reallocation:${encodeURIComponent(userId)}:${encodeURIComponent(accountId)}`;
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [splits, setSplits] = useState<{ accountId: string; amount: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<Command | null>(null);
  const lock = useRef(false);
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(key);
      if (!raw) return;
      const saved = JSON.parse(raw) as Command;
      if (saved?.type !== 'funds.event.reallocate' || !saved.operationId || typeof saved.operationId !== 'string' || !saved.eventId || typeof saved.eventId !== 'string' || !Number.isSafeInteger(saved.version) || !Number.isSafeInteger(saved.eventVersion) || typeof saved.reason !== 'string' || !saved.reason.trim() || !Array.isArray(saved.splits) || !saved.splits.length || saved.splits.some(split => !split || typeof split.accountId !== 'string' || !split.accountId || !Number.isSafeInteger(split.amountMinor) || split.amountMinor <= 0)) throw new Error('未确认账户更正记录异常，请先核对，勿重复更正');
      pending.current = saved; setReason(saved.reason); setSplits(saved.splits.map(split => ({ accountId: split.accountId, amount: fundsMinorToDecimal(split.amountMinor) }))); setOpen(true); setUncertain(true);
    } catch (cause) { setInvalid(true); setError((cause as Error).message); }
  }, [key]);
  useEffect(() => {
    if (!selected || pending.current || invalid) return;
    setReason(''); setError(''); setSplits(selected.correction.splits.map(split => ({ accountId: split.accountId, amount: fundsMinorToDecimal(split.amountMinor) }))); setOpen(true);
  }, [selected, invalid]);
  function close() { if (!lock.current && !pending.current) { setOpen(false); onClose(); } }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || invalid || !selected && !pending.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      if (!pending.current && selected) {
        const command: Command = { type: 'funds.event.reallocate', operationId: crypto.randomUUID(), version: selected.version, eventId: selected.eventId, eventVersion: selected.correction.eventVersion, reason: reason.trim(), splits: splits.map(split => ({ accountId: split.accountId, amountMinor: Number(fundsDecimalToMinor(split.amount)) })) };
        if (!command.reason || command.splits.some(split => !split.accountId || split.amountMinor <= 0) || command.splits.reduce((sum, split) => sum + BigInt(split.amountMinor), 0n) !== BigInt(selected.correction.amountMinor)) throw new Error('请填写原因，账户分配合计必须等于原收付金额');
        sessionStorage.setItem(key, JSON.stringify(command)); pending.current = command;
      }
      const response = await fetch('/api/funds/commands', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(pending.current) });
      if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('账户更正结果尚未确认');
      const result = await response.json();
      if (!response.ok) throw Object.assign(new Error(result.error || '账户更正失败'), { status: response.status });
      sessionStorage.removeItem(key); pending.current = null; setUncertain(false); setOpen(false); onClose(); onSaved();
    } catch (cause) {
      const failure = cause as Error & { status?: number };
      if (failure.status === 400 || failure.status === 409) { sessionStorage.removeItem(key); pending.current = null; setUncertain(false); onSaved(); }
      else setUncertain(Boolean(pending.current));
      setError(failure.message);
    } finally { lock.current = false; setBusy(false); }
  }
  const available = accounts.filter(account => account.effectiveRights?.includes('correct') && account.effectiveRights?.includes('view') && (account.effectiveRights?.includes('reconcile') || account.enabled && account.effectiveRights?.includes('post')));
  if (invalid) return <p role="alert" className="red">{error}</p>;
  if (!open) return null;
  return <Modal title="更正收付账户" className="funds-account-modal" onClose={close}>
    {error && <p role="alert" className="red">{error}</p>}
    <form onSubmit={event => { void submit(event); }}>
      <fieldset className="funds-account-fields" disabled={busy || uncertain}>
        <label className="funds-full">账户更正原因<input required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
        {splits.map((split, index) => <div className="funds-full funds-reallocation-split" key={index}>
          <label>更正账户{index + 1}<select aria-label={`更正账户${index + 1}`} required value={split.accountId} onChange={event => setSplits(splits.map((item, i) => i === index ? { ...item, accountId: event.target.value } : item))}><option value="">请选择账户</option>{available.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
          <label>更正分配金额{index + 1}<InputNumber aria-label={`更正分配金额${index + 1}`} required value={split.amount} onChange={value => setSplits(splits.map((item, i) => i === index ? { ...item, amount: value } : item))} /></label>
          {splits.length > 1 && <button type="button" className="icon-btn" aria-label={`删除更正分配${index + 1}`} title="删除分配" onClick={() => setSplits(splits.filter((_, i) => i !== index))}><Trash2 size={16} /></button>}
        </div>)}
        <button type="button" className="secondary-btn" onClick={() => setSplits([...splits, { accountId: '', amount: '' }])}><Plus size={15} />增加账户分配</button>
      </fieldset>
      {uncertain && <p role="status">更正结果尚未确认，请重试原请求。</p>}
      <div className="form-actions"><button type="button" className="secondary-btn" disabled={busy || uncertain} onClick={close}>取消</button><button type="submit" className="primary-btn" disabled={busy}>{busy ? '正在更正' : uncertain ? '重试原账户更正' : '确认账户更正'}</button></div>
    </form>
  </Modal>;
}
