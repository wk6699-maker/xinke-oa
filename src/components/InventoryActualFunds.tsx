/**
 * 实际资金收付弹窗：为采购、费用等单据选择资金账户并分配收付金额，确认后登记资金流水。
 */
import { useEffect, useRef, useState } from 'react';
import { randomUUID } from '../services/uuid';
import { Check, Plus, Trash2, X } from 'lucide-react';
import type { FundsAccountsData } from '../types/funds';
import { clearActualRecovery, readActualRecovery, writeActualRecovery, type ActualFundsCommand, type ActualFundsTarget } from '../services/inventoryActualRecovery';
import { fundsDecimalToMinor } from '../services/fundsMoney';
import './SupplierPaymentFunds.css';
import { accountPaymentMethod } from './PaymentAccountSelect';

async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, { credentials: 'include', method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || '请求失败'), { status: response.status });
  return result;
}

export function InventoryActualFunds({ scope, target, onClose, onSaved }: { scope: ActualFundsTarget['type']; target: ActualFundsTarget | null; onClose: () => void; onSaved: () => void }) {
  const [userId, setUserId] = useState('');
  const [pending, setPending] = useState<ActualFundsCommand>();
  const original = useRef<ActualFundsCommand | undefined>(undefined);
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [journalError, setJournalError] = useState('');
  const [accounts, setAccounts] = useState<FundsAccountsData>();
  const [revision, setRevision] = useState(0);
  const [splits, setSplits] = useState([{ accountId: '', amount: '' }]);
  const active = Boolean(target || pending);
  useEffect(() => {
    let live = true;
    void request<{ user: { id: string } }>('/api/auth/me').then(({ user }) => {
      if (!live) return;
      setUserId(user.id);
      try { original.current = readActualRecovery(sessionStorage, user.id, scope); setPending(original.current); }
      catch (cause) { setJournalError((cause as Error).message); }
    }).catch(cause => { if (live) setJournalError((cause as Error).message); });
    return () => { live = false; };
  }, [scope]);
  useEffect(() => {
    if (!original.current) { setSplits([{ accountId: target?.accountId || '', amount: target ? (target.amountMinor / 100).toFixed(2) : '' }]); setError(''); }
  }, [target]);
  useEffect(() => {
    if (!active) return;
    let live = true;
    setAccounts(undefined);
    void request<FundsAccountsData>('/api/funds/accounts').then(value => { if (live) setAccounts(value); }).catch(cause => { if (live) setError((cause as Error).message); });
    return () => { live = false; };
  }, [active, revision]);
  const available = accounts?.accounts.filter(a => a.enabled && a.effectiveRights?.includes('post')) || [];
  async function submit() {
    if (locked.current || journalError || !userId) return;
    locked.current = true; setBusy(true); setError('');
    let sending = false, confirmed = false;
    try {
      if (!original.current) {
        if (!target || target.type !== scope || !accounts) throw new Error('请等待资金账户加载完成');
        const allocations = splits.map(s => {
          if (!available.some(a => a.id === s.accountId)) throw new Error('请选择有登记权限的启用账户');
          return { accountId: s.accountId, amountMinor: fundsDecimalToMinor(s.amount) };
        });
        if (!Number.isSafeInteger(target.amountMinor) || target.amountMinor <= 0 || allocations.reduce((sum, s) => sum + BigInt(s.amountMinor), 0n) !== BigInt(target.amountMinor)) throw new Error('账户分配合计必须等于本次收付金额');
        const method = accountPaymentMethod(available.find(account => account.id === allocations[0]?.accountId)!);
        const command: ActualFundsCommand = { type: scope, data: { ...target.data, method }, operationId: randomUUID(), funds: { version: accounts.version, splits: allocations } };
        writeActualRecovery(sessionStorage, userId, command);
        original.current = command; setPending(command);
      }
      sending = true;
      const saved = original.current!;
      await request(scope === 'payroll.pay' ? '/api/payroll/commands' : '/api/inventory/commands', scope === 'payroll.pay'
        ? { type: 'pay', id: saved.data.id, version: saved.data.version, paymentDate: saved.data.date, method: saved.data.method, operationId: saved.operationId, funds: saved.funds }
        : saved);
      confirmed = true;
      clearActualRecovery(sessionStorage, userId, scope, original.current!.operationId);
      original.current = undefined; setPending(undefined); onClose(); onSaved();
    } catch (cause) {
      const failure = cause as Error & { status?: number };
      if (sending && !confirmed && [400, 409].includes(failure.status || 0)) {
        try { clearActualRecovery(sessionStorage, userId, scope, original.current!.operationId); original.current = undefined; setPending(undefined); setRevision(v => v + 1); }
        catch (storageError) { setJournalError((storageError as Error).message); }
      }
      setError(failure.message);
    } finally { locked.current = false; setBusy(false); }
  }
  if (!active) return journalError ? <p role="alert">{journalError}</p> : null;
  const disabled = busy || !!pending || !!journalError;
  const amountMinor = pending ? pending.funds.splits.reduce((sum, s) => sum + s.amountMinor, 0) : target?.amountMinor || 0;
  return <div className="inventory-overlay"><form className="inventory-dialog supplier-payment-funds" role="dialog" aria-modal="true" aria-label="确认资金收付" onSubmit={e => { e.preventDefault(); void submit(); }}>
    <header><h3>{scope === 'supplierRefund.save' ? '确认供应商退款收款' : '确认资金付款'}</h3><button type="button" title="关闭" aria-label="关闭资金收付" disabled={disabled} onClick={() => { if (!locked.current && !original.current) onClose(); }}><X size={18} /></button></header>
    <p className="supplier-payment-context">单据：{(pending?.data || target?.data)?.id || (pending?.data || target?.data)?.sourceId}</p>
    <p>本次金额：{(amountMinor / 100).toFixed(2)}</p>
    {(journalError || error) && <p role="alert" className="inventory-error">{journalError || error}</p>}
    {pending && <p role="status">收付结果待确认，请重试原请求。</p>}
    <fieldset disabled={disabled} className="supplier-payment-fields">
      {(pending ? pending.funds.splits.map(s => ({ accountId: s.accountId, amount: (s.amountMinor / 100).toFixed(2) })) : splits).map((s, index) => <div className="supplier-payment-split" key={index}>
        <select required aria-label={`收付账户${index + 1}`} value={s.accountId} onChange={e => setSplits(list => list.map((v, i) => i === index ? { ...v, accountId: e.target.value } : v))}><option value="">请选择资金账户</option>{pending && !available.some(a => a.id === s.accountId) && <option value={s.accountId}>{s.accountId}</option>}{available.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
        <input required aria-label={`账户收付金额${index + 1}`} type="number" min="0.01" step="0.01" value={s.amount} onChange={e => setSplits(list => list.map((v, i) => i === index ? { ...v, amount: e.target.value } : v))} />
        <button type="button" title="移除分配" aria-label={`移除收付分配${index + 1}`} disabled={splits.length === 1 || disabled} onClick={() => setSplits(list => list.filter((_, i) => i !== index))}><Trash2 size={16} /></button>
      </div>)}
      <button type="button" onClick={() => setSplits(list => [...list, { accountId: '', amount: '' }])}><Plus size={16} />添加账户分配</button>
      {!pending && accounts && !available.length && <p role="alert">没有可登记收支的启用账户，请先配置资金账户及授权。</p>}
    </fieldset>
    <footer><button disabled={busy || !!journalError || !userId || (!pending && (!accounts || !available.length))}><Check size={16} />{busy ? '正在确认…' : pending ? '重试原收付' : '确认收付'}</button></footer>
  </form></div>;
}
