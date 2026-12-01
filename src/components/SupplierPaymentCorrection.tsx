/**
 * 收付金额更正：以申请或执行模式修改已登记的收付款金额、工资项目与账户分配，并提交更正审批。
 */
import { useEffect, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Modal } from './Common';
import type { FundsAccount } from '../types/funds';
import { fundsDecimalToMinor, fundsMinorToDecimal } from '../services/fundsMoney';
import { salaryLabels, type SalaryAmounts } from '../types/payroll';

export type PaymentCorrectionTarget = { eventId: string; eventVersion: number; amountMinor: number; salaryAmounts?: SalaryAmounts } | { id: string; version: number; amountMinor: number };
type Command = { type: string; operationId: string; data: Record<string, unknown>; funds?: { version: number; splits: { accountId: string; amountMinor: number }[] } };
export function SupplierPaymentCorrection({ userId, mode, target, onClose, onSaved }: { userId: string; mode: 'request' | 'execute'; target: PaymentCorrectionTarget | null; onClose: () => void; onSaved: () => void }) {
  const key = `yunqiao-payment-correction:${userId}:${mode}`;
  const pending = useRef<Command | null>(null);
  const locked = useRef(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [salary, setSalary] = useState<Record<string, string> | null>(null);
  const [error, setError] = useState('');
  const [accounts, setAccounts] = useState<FundsAccount[]>([]);
  const [version, setVersion] = useState(0);
  const [accountRevision, setAccountRevision] = useState(0);
  const [splits, setSplits] = useState([{ accountId: '', amount: '' }]);
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(key);
      if (!raw) return;
      const saved = JSON.parse(raw) as Command;
      if (saved.type !== `correction.${mode}` || typeof saved.operationId !== 'string' || !saved.operationId || !saved.data || (mode === 'request' ? typeof saved.data.eventId !== 'string' || !Number.isSafeInteger(saved.data.eventVersion) || !Number.isSafeInteger(saved.data.amountMinor) || Number(saved.data.amountMinor) <= 0 || typeof saved.data.reason !== 'string' || !saved.data.reason.trim() : typeof saved.data.id !== 'string' || !Number.isSafeInteger(saved.data.version) || !saved.funds || !Number.isSafeInteger(saved.funds.version) || !Array.isArray(saved.funds.splits) || !saved.funds.splits.length || saved.funds.splits.some(split => !split.accountId || !Number.isSafeInteger(split.amountMinor) || split.amountMinor <= 0))) throw new Error('未确认更正请求异常，请先核对，勿重复提交');
      pending.current = saved;
      if (mode === 'request') { setAmount(fundsMinorToDecimal(Number(saved.data.amountMinor))); setReason(String(saved.data.reason));
        if (saved.data.salaryAmounts) setSalary(Object.fromEntries(Object.entries(saved.data.salaryAmounts as SalaryAmounts).map(([field, value]) => [field, String(value)])));
      }
      else if (saved.funds) {
        setAmount(fundsMinorToDecimal(saved.funds.splits.reduce((sum, split) => sum + split.amountMinor, 0)));
        setSplits(saved.funds.splits.map(split => ({ accountId: split.accountId, amount: fundsMinorToDecimal(split.amountMinor) })));
      }
      setOpen(true); setUncertain(true);
    } catch (cause) { setInvalid(true); setError((cause as Error).message); }
  }, [key, mode]);
  useEffect(() => {
    if (!target || pending.current || invalid) return;
    setOpen(true); setError(''); setAmount(fundsMinorToDecimal(target.amountMinor)); setReason(''); setSplits([{ accountId: '', amount: fundsMinorToDecimal(target.amountMinor) }]);
    setSalary('eventId' in target && target.salaryAmounts ? Object.fromEntries(Object.entries(target.salaryAmounts).map(([field, value]) => [field, String(value)])) : null);
  }, [target, invalid]);
  useEffect(() => {
    if (!open || mode !== 'execute' || pending.current) return;
    const controller = new AbortController();
    void fetch('/api/funds/accounts', { credentials: 'include', signal: controller.signal }).then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '账户读取失败');
      if (!controller.signal.aborted) { setAccounts(result.accounts); setVersion(result.version); }
    }).catch(cause => { if (!controller.signal.aborted) setError((cause as Error).message); });
    return () => controller.abort();
  }, [open, mode, accountRevision]);
  function close() { if (!pending.current && !locked.current) { setOpen(false); onClose(); } }
  function changeSalary(field: string, value: string) {
    const next = { ...salary, [field]: value };
    setSalary(next);
    const net = Object.entries(next).reduce((sum, [key, item]) => sum + (['absence', 'insurance', 'housingFund', 'tax'].includes(key) ? -1 : 1) * Math.round(Number(item) * 100), 0);
    setAmount(Number.isFinite(net) ? (net / 100).toFixed(2) : '');
  }
  async function submit() {
    if (locked.current || invalid || !target && !pending.current) return;
    locked.current = true; setBusy(true); setError('');
    try {
      if (!pending.current && target) {
        let command: Command;
        if (mode === 'request' && 'eventId' in target) {
          const salaryAmounts = salary ? Object.fromEntries(Object.keys(salaryLabels).map(field => {
            const minor = fundsDecimalToMinor(salary[field]);
            if (minor < 0n) throw new Error('工资项目不能为负数');
            return [field, Number(minor) / 100];
          })) : undefined;
          const amountMinor = salaryAmounts ? Object.entries(salaryAmounts).reduce((sum, [field, value]) => sum + (['absence', 'insurance', 'housingFund', 'tax'].includes(field) ? -1 : 1) * Math.round(value * 100), 0) : Number(fundsDecimalToMinor(amount));
          if (amountMinor <= 0 || amountMinor === target.amountMinor || !reason.trim()) throw new Error('请填写变化后的正数金额和更正原因');
          command = { type: 'correction.request', operationId: crypto.randomUUID(), data: { eventId: target.eventId, eventVersion: target.eventVersion, amountMinor, reason: reason.trim(), ...(salaryAmounts ? { salaryAmounts } : {}) } };
        } else if (mode === 'execute' && 'id' in target) {
          const allocation = splits.map(split => ({ accountId: split.accountId, amountMinor: Number(fundsDecimalToMinor(split.amount)) }));
          if (!version || allocation.some(split => !split.accountId || split.amountMinor <= 0) || allocation.reduce((sum, split) => sum + BigInt(split.amountMinor), 0n) !== BigInt(target.amountMinor)) throw new Error('账户分配须等于批准后的收付金额');
          command = { type: 'correction.execute', operationId: crypto.randomUUID(), data: { id: target.id, version: target.version }, funds: { version, splits: allocation } };
        } else throw new Error('更正目标不正确');
        sessionStorage.setItem(key, JSON.stringify(command)); pending.current = command;
      }
      const response = await fetch('/api/funds/commands', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(pending.current) });
      if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('付款更正结果尚未确认');
      const result = await response.json();
      if (!response.ok) throw Object.assign(new Error(result.error || '付款更正失败'), { status: response.status });
      sessionStorage.removeItem(key); pending.current = null; setUncertain(false); setOpen(false); onClose(); onSaved(); window.dispatchEvent(new Event('finance-approval-changed'));
    } catch (cause) {
      const failure = cause as Error & { status?: number };
      if ([400, 409].includes(failure.status || 0)) { sessionStorage.removeItem(key); pending.current = null; setUncertain(false); setAccountRevision(value => value + 1); onSaved(); }
      else setUncertain(Boolean(pending.current));
      setError(failure.message);
    } finally { locked.current = false; setBusy(false); }
  }
  if (invalid) return <p role="alert" className="red">{error}</p>;
  if (!open) return null;
  const available = accounts.filter(account => account.enabled && (['view', 'correct', 'post'] as const).every(right => account.effectiveRights?.includes(right)));
  return <Modal title={mode === 'request' ? '申请更正收付金额' : '执行收付金额更正'} className="funds-account-modal" onClose={close}>
    {error && <p role="alert" className="red">{error}</p>}
    <form onSubmit={event => { event.preventDefault(); void submit(); }}><fieldset className="funds-account-fields" disabled={busy || uncertain}>
      {mode === 'request' && salary && Object.entries(salaryLabels).map(([field, label]) => <label key={field}>{label}<input required inputMode="decimal" value={salary[field] ?? ''} onChange={event => changeSalary(field, event.target.value)} /></label>)}
      {mode === 'request' ? <><label>更正后收付金额<input required inputMode="decimal" readOnly={Boolean(salary)} value={amount} onChange={event => setAmount(event.target.value)} /></label><label className="funds-full">更正原因<input required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label></> : <><p className="funds-full">批准后收付金额：{amount}</p>{splits.map((split, index) => <div className="funds-full funds-reallocation-split" key={index}><label>更正账户{index + 1}<select required aria-label={`更正账户${index + 1}`} value={split.accountId} onChange={event => setSplits(splits.map((item, i) => i === index ? { ...item, accountId: event.target.value } : item))}><option value="">请选择账户</option>{available.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label><label>更正分配金额{index + 1}<input required aria-label={`更正分配金额${index + 1}`} inputMode="decimal" value={split.amount} onChange={event => setSplits(splits.map((item, i) => i === index ? { ...item, amount: event.target.value } : item))} /></label>{splits.length > 1 && <button type="button" className="icon-btn" title="删除分配" aria-label={`删除更正分配${index + 1}`} onClick={() => setSplits(splits.filter((_, i) => i !== index))}><Trash2 size={16} /></button>}</div>)}<button type="button" className="secondary-btn" onClick={() => setSplits([...splits, { accountId: '', amount: '' }])}><Plus size={15} />增加账户分配</button></>}
    </fieldset>{uncertain && <p role="status">更正结果尚未确认，请重试原请求。</p>}<div className="form-actions"><button type="button" className="secondary-btn" disabled={busy || uncertain} onClick={close}>取消</button><button type="submit" className="primary-btn" disabled={busy}>{busy ? '正在处理' : uncertain ? '重试原收付更正' : mode === 'request' ? '提交更正审批' : '确认执行更正'}</button></div></form>
  </Modal>;
}
