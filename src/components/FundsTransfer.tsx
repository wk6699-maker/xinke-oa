/**
 * 内部转账弹窗：登记资金账户之间的转账金额、手续费、实际日期与备注。
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { randomUUID } from '../services/uuid';
import { ArrowLeftRight } from 'lucide-react';
import { Modal } from './Common';
import { InputNumber } from './ui';
import type { FundsAccountsData } from '../types/funds';
import { fundsDecimalToMinor, fundsMinorToDecimal } from '../services/fundsMoney';

type Values = { fromAccountId: string; toAccountId: string; amount: string; fee: string; occurredOn: string; note: string };
type Command = { type: 'funds.transfer'; operationId: string; version: number; data: Omit<Values, 'amount' | 'fee'> & { amountMinor: number; feeMinor: number } };
const blank = (): Values => ({ fromAccountId: '', toAccountId: '', amount: '', fee: '0', occurredOn: new Date().toLocaleDateString('sv-SE'), note: '' });

export function FundsTransfer({ userId, accounts, onSaved, showTrigger = true }: { userId: string; accounts: FundsAccountsData; onSaved: () => void; showTrigger?: boolean }) {
  const key = `yunqiao-funds-transfer:${encodeURIComponent(userId)}`;
  const [form, setForm] = useState<Values | null>(null);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState('');
  const [invalidJournal, setInvalidJournal] = useState(false);
  const pending = useRef<Command | null>(null);
  const locked = useRef(false);
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(key);
      if (!raw) return;
      const saved = JSON.parse(raw) as Command;
      const data = saved?.data;
      if (saved?.type !== 'funds.transfer' || typeof saved.operationId !== 'string' || !saved.operationId || !Number.isSafeInteger(saved.version) || !data || !Number.isSafeInteger(data.amountMinor) || data.amountMinor <= 0 || !Number.isSafeInteger(data.feeMinor) || data.feeMinor < 0 || ['fromAccountId', 'toAccountId', 'occurredOn', 'note'].some(field => typeof data[field as keyof typeof data] !== 'string')) throw new Error('未确认资金划转格式异常，请先核对，勿重复转账');
      pending.current = saved;
      setUncertain(true);
      setForm({ fromAccountId: data.fromAccountId, toAccountId: data.toAccountId, occurredOn: data.occurredOn, note: data.note, amount: fundsMinorToDecimal(data.amountMinor), fee: fundsMinorToDecimal(data.feeMinor) });
    } catch (cause) { setError((cause as Error).message); setInvalidJournal(true); }
  }, [key]);
  const available = accounts.accounts.filter(account => account.enabled && account.effectiveRights?.includes('transfer'));
  const update = (field: keyof Values, value: string) => setForm(current => current ? { ...current, [field]: value } : null);
  const close = () => { if (!locked.current && !pending.current) setForm(null); };
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!form || locked.current) return;
    locked.current = true; setBusy(true); setError('');
    try {
      if (!pending.current) {
        const { amount, fee, ...data } = form;
        const command: Command = { type: 'funds.transfer', operationId: randomUUID(), version: accounts.version, data: { ...data, amountMinor: Number(fundsDecimalToMinor(amount)), feeMinor: Number(fundsDecimalToMinor(fee)) } };
        sessionStorage.setItem(key, JSON.stringify(command));
        pending.current = command;
      }
      const response = await fetch('/api/funds/commands', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(pending.current) });
      if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('转账接口不可用，请检查后端服务');
      const result = await response.json();
      if (!response.ok) throw Object.assign(new Error(result.error || '转账失败'), { status: response.status });
      sessionStorage.removeItem(key); pending.current = null; setUncertain(false); setForm(null); onSaved();
    } catch (cause) {
      const failure = cause as Error & { status?: number };
      if (failure.status === 400 || failure.status === 409) {
        sessionStorage.removeItem(key); pending.current = null; setUncertain(false); onSaved();
      } else setUncertain(Boolean(pending.current));
      setError(failure.message);
    } finally { locked.current = false; setBusy(false); }
  }
  return <>
    {showTrigger && (available.length >= 2 || uncertain || invalidJournal) && <button type="button" className="secondary-btn" disabled={busy || uncertain || invalidJournal} onClick={() => { setError(''); setForm(blank()); }}><ArrowLeftRight size={15} />内部转账</button>}
    {invalidJournal && <p role="alert" className="red">{error}</p>}
    {form && <Modal title="内部转账" className="funds-account-modal" onClose={close}><form onSubmit={event => { void submit(event); }}>
      <fieldset className="funds-account-fields" disabled={busy || uncertain}>
        <label>转出账户<select aria-label="转出账户" required value={form.fromAccountId} onChange={event => update('fromAccountId', event.target.value)}><option value="">请选择账户</option>{available.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
        <label>转入账户<select aria-label="转入账户" required value={form.toAccountId} onChange={event => update('toAccountId', event.target.value)}><option value="">请选择账户</option>{available.filter(account => account.id !== form.fromAccountId).map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
        <label>转账金额（元）<InputNumber required value={form.amount} onChange={value => update('amount', value)} /></label>
        <label>手续费（元）<InputNumber required value={form.fee} onChange={value => update('fee', value)} /></label>
        <label>实际日期<input required type="date" max={new Date().toLocaleDateString('sv-SE')} value={form.occurredOn} onChange={event => update('occurredOn', event.target.value)} /></label>
        <label className="funds-full">备注<input maxLength={500} value={form.note} onChange={event => update('note', event.target.value)} /></label>
      </fieldset>
      {uncertain && <p role="status">转账结果尚未确认，请重试原请求，勿重复转账。</p>}
      {error && <p role="alert" className="red">{error}</p>}
      <div className="form-actions"><button type="button" className="secondary-btn" disabled={busy || uncertain} onClick={close}>取消</button><button className="primary-btn" type="submit" disabled={busy}>{busy ? '正在提交' : uncertain ? '重试原转账请求' : '确认转账'}</button></div>
    </form></Modal>}
  </>;
}
