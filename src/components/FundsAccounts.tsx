/**
 * 资金账户管理页：列出并筛选资金账户，支持新增、修改账户与查看账户流水，并展示各资金板块入口。
 */
import { downloadCsv } from '../services/csvExport';
import { createPortal } from 'react-dom';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Edit3, History, Plus, Search } from 'lucide-react';
import { DashboardPagination, Modal, ScrollableRecords } from './Common';
import { InputNumber, ToolbarClear, ToolbarExport } from './ui';
import { useNavigationSnapshot } from '../hooks/useNavigationHistory';
import { fundsRights, type FundsAccount, type FundsAccountsData, type FundsSource } from '../types/funds';
import type { User } from '../types/domain';
import { fundsDecimalToMinor, fundsMinorToDecimal } from '../services/fundsMoney';
import './FundsAccounts.css';
import { FundsAudit } from './FundsAudit';
import { FundsHistory } from './FundsHistory';
import { FundsLedger } from './FundsLedger';
import { FundsTransfer } from './FundsTransfer';
import { FundsTransferHistory } from './FundsTransferHistory';
import { fundsSections, hasFundsPermission } from '../../shared/funds-permissions.mjs';
import type { PermissionKey } from '../types/domain';

const kinds = { bank: '银行', cash: '现金', wechat: '微信', alipay: '支付宝' };
type Form = Omit<FundsAccount, 'createdBy' | 'createdAt' | 'updatedBy' | 'updatedAt' | 'openingBalanceMinor' | 'id' | 'version'> & {
  id?: string; version?: number; openingBalance: string; reason: string;
};
type Command = { type: 'funds.account.save'; operationId: string; version: number; data: Omit<Form, 'openingBalance'> & { openingBalanceMinor: number } };
const blank = (): Form => ({ name: '', kind: 'bank', ownership: 'corporate', custodian: '', institution: '', last4: '', currency: 'CNY', openingDate: new Date().toLocaleDateString('sv-SE'), openingBalance: '', enabled: true, grants: [], reason: '' });
const money = (minor: number) => {
  const [whole, fraction] = fundsMinorToDecimal(Math.abs(minor)).split('.');
  return `${minor < 0 ? '-' : ''}${BigInt(whole).toLocaleString('zh-CN')}.${fraction}`;
};
function accountForm(account: FundsAccount): Form {
  return { id: account.id, version: account.version, name: account.name, kind: account.kind, ownership: account.ownership, custodian: account.custodian, institution: account.institution, last4: account.last4, currency: account.currency, openingDate: account.openingDate, enabled: account.enabled, grants: account.grants || [], openingBalance: fundsMinorToDecimal(account.openingBalanceMinor), reason: '' };
}
function fromCommand(command: Command): Form {
  const { openingBalanceMinor, ...data } = command.data;
  return { ...data, openingBalance: fundsMinorToDecimal(openingBalanceMinor) };
}
async function request<T>(url: string, command?: Command): Promise<T> {
  const response = await fetch(url, { credentials: 'include', method: command ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: command ? JSON.stringify(command) : undefined });
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('资金账户接口不可用，请检查本地后端服务。');
  const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.error || '资金账户请求失败'), { status: response.status });
  return body;
}

export function FundsAccounts({ session, users, permissions = [], onOpenSource }: { session: User; users: User[]; permissions?: PermissionKey[]; onOpenSource?: (source: FundsSource, record: FundsSource['records'][number]) => void }) {
  const admin = session.role === '管理员';
  const canManageAccounts = admin || hasFundsPermission(permissions, 'fundsAccountsView');
  const sections = fundsSections.filter(section => admin || hasFundsPermission(permissions, section.key));
  const journalKey = `yunqiao-funds-account:${encodeURIComponent(session.id)}`;
  const [toolsTarget, setToolsTarget] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setToolsTarget(document.getElementById('financial-page-tools'));
  }, []);
  const [data, setData] = useState<FundsAccountsData | null>(null);
  const [error, setError] = useState('');
  const [ledgerFilterSlot, setLedgerFilterSlot] = useState<HTMLSpanElement | null>(null);
  const [ledgerClearSlot, setLedgerClearSlot] = useState<HTMLSpanElement | null>(null);
  const [ledgerExportSlot, setLedgerExportSlot] = useState<HTMLSpanElement | null>(null);
  const [pageExportSlot, setPageExportSlot] = useState<HTMLSpanElement | null>(null);
  const [pageFilterSlot, setPageFilterSlot] = useState<HTMLSpanElement | null>(null);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [journalError, setJournalError] = useState(false);
  const [historyAccount, setHistoryAccount] = useState<FundsAccount | null>(null);
  const [selectedView, setView] = useState('history');
  const view = sections.some(section => section.view === selectedView) ? selectedView : sections[0]?.view;
  const [historyLocked, setHistoryLocked] = useState(false);
  const [historySummary, setHistorySummary] = useState<{ pending: number; excluded: number } | null>(null);
  const [statisticsSlot, setStatisticsSlot] = useState<HTMLDivElement | null>(null);
  const [transferLocked, setTransferLocked] = useState(false);
  const [transferRevision, setTransferRevision] = useState(0);
  const [ledgerAccountId, setLedgerAccountId] = useState('');
  const ledgerAccount = data?.accounts.find(account => account.id === ledgerAccountId);
  const pending = useRef<Command | null>(null);
  const locked = useRef(false);
  const navigation = useNavigationSnapshot('funds-accounts', { view: [selectedView, setView], query: [query, setQuery], status: [status, setStatus], page: [page, setPage], pageSize: [pageSize, setPageSize], ledgerAccountId: [ledgerAccountId, setLedgerAccountId] });
  useEffect(() => { if (!navigation.restoring) setPage(1); }, [query, status, pageSize]);
  useEffect(() => {
    let active = true;
    void request<FundsAccountsData>('/api/funds/accounts').then(value => { if (active) setData(value); }).catch(cause => { if (active) setError((cause as Error).message); });
    if (canManageAccounts) {
      try {
        const raw = sessionStorage.getItem(journalKey);
        if (raw) {
          const saved = JSON.parse(raw) as Command;
          if (saved?.type !== 'funds.account.save' || typeof saved.operationId !== 'string' || !saved.operationId || !Number.isSafeInteger(saved.version) || !saved.data || !Number.isSafeInteger(saved.data.openingBalanceMinor)) throw new Error('未确认账户记录格式异常，请先核对，勿重复新增。');
          const values = saved.data;
          if (['name', 'custodian', 'institution', 'last4', 'openingDate', 'reason'].some(key => typeof values[key as keyof typeof values] !== 'string') || !Object.hasOwn(kinds, values.kind) || !['corporate', 'private'].includes(values.ownership) || values.currency !== 'CNY' || typeof values.enabled !== 'boolean' || !Array.isArray(values.grants) || values.grants.some(grant => !grant || typeof grant.userId !== 'string' || !Array.isArray(grant.rights) || grant.rights.some(right => !fundsRights.some(item => item.key === right)))) throw new Error('未确认账户记录格式异常，请先核对，勿重复新增。');
          pending.current = saved; setUnconfirmed(true); setForm(fromCommand(saved));
        }
      } catch (cause) { setJournalError(true); setError((cause as Error).message); }
    }
    return () => { active = false; };
  }, [journalKey, canManageAccounts]);
  useEffect(() => { if (transferLocked) setView('transfers'); }, [transferLocked]);
  function close() { if (!busy && !pending.current) setForm(null); }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form || !data || locked.current) return;
    locked.current = true; setBusy(true); setError('');
    try {
      if (!pending.current) {
        const minor = fundsDecimalToMinor(form.openingBalance);
        const { openingBalance, ...values } = form;
        const command: Command = { type: 'funds.account.save', operationId: crypto.randomUUID(), version: data.version, data: { ...values, openingBalanceMinor: Number(minor) } };
        sessionStorage.setItem(journalKey, JSON.stringify(command));
        pending.current = command;
      }
      await request('/api/funds/commands', pending.current);
      sessionStorage.removeItem(journalKey);
      pending.current = null; setUnconfirmed(false); setForm(null);
      setData(await request<FundsAccountsData>('/api/funds/accounts'));
    } catch (cause) {
      const failure = cause as Error & { status?: number };
      if (failure.status === 400 || failure.status === 409) {
        sessionStorage.removeItem(journalKey); pending.current = null; setUnconfirmed(false);
        try { setData(await request<FundsAccountsData>('/api/funds/accounts')); } catch { /* Keep the rejected form available. */ }
      } else setUnconfirmed(Boolean(pending.current));
      setError(failure.message);
    } finally { locked.current = false; setBusy(false); }
  }
  const filtered = (data?.accounts || []).filter(account => (!status || String(account.enabled) === status) && (!query.trim() || [account.name, account.custodian, account.institution, account.last4].some(value => value.toLowerCase().includes(query.trim().toLowerCase()))));
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const update = <K extends keyof Form>(key: K, value: Form[K]) => setForm(current => current ? { ...current, [key]: value } : null);
  const exportAccounts = () => {
    const issues = filtered.flatMap(account => [
      !account.name.trim() && `${account.name || account.id}：账户名称为空`,
      account.last4 && !/^\d{4}$/.test(account.last4) && `${account.name}：末四位不是 4 位数字`,
      !/^\d{4}-\d{2}-\d{2}$/.test(account.openingDate) && `${account.name}：期初日期格式异常`,
    ].filter(Boolean) as string[]);
    if (issues.length) { setError(`导出效验未通过：${issues.slice(0, 3).join('；')}`); return; }
    const rows = [['账户名称', '类别', '归属', '开户人或保管人', '银行或平台', '末四位', '期初日期', '期初余额（元）', '状态', '效验'], ...filtered.map(account => [account.name, kinds[account.kind], account.ownership === 'corporate' ? '对公' : '对私', account.custodian, account.institution || '', account.last4 || '', account.openingDate, money(account.openingBalanceMinor), account.enabled ? '启用' : '停用', account.effectiveRights?.includes('post') ? '可登记收支' : '仅查看'])];
    downloadCsv(rows, 'funds-accounts.csv');
  };
  const toolbar = <div key={view} className="inventory-toolbar funds-page-toolbar">{view === 'ledger' && <span key="ledger-filter" ref={setLedgerFilterSlot} />}{(view === 'transfers' || view === 'history') && <span key="page-filter" ref={setPageFilterSlot} />}<div className="search-wrap"><Search size={16} /><input aria-label="搜索资金账户" placeholder="搜索账户、来源编号、日期、收付方式" value={query} onChange={event => setQuery(event.target.value)} /></div>{view === 'ledger' && data && <select className="funds-ledger-account-select" aria-label="查看账户流水" value={ledgerAccountId} onChange={event => setLedgerAccountId(event.target.value)}><option value="">请选择账户</option>{data.accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select>}{(view === 'ledger' || view === 'transfers') && <span key="clear" ref={setLedgerClearSlot} />}{view === 'ledger' && <span key="ledger-export" ref={setLedgerExportSlot} />}{view !== 'ledger' && <span key="page-export" ref={setPageExportSlot} />}{view === 'accounts' && <select aria-label="资金账户状态" value={status} onChange={event => setStatus(event.target.value)}><option value="">全部状态</option><option value="true">启用</option><option value="false">停用</option></select>}{view === 'accounts' && <ToolbarExport onExport={exportAccounts} disabled={!filtered.length} canExport={admin || hasFundsPermission(permissions, 'fundsExport')} />}{view === 'accounts' && canManageAccounts && <button type="button" className="primary-btn" disabled={!data || journalError || busy || unconfirmed} onClick={() => { setError(''); setForm(blank()); }}><Plus size={15} />新增账户</button>}</div>;
  return <section className="inventory-page funds-accounts" aria-label="资金账户管理">
    {toolsTarget ? createPortal(toolbar, toolsTarget) : toolbar}
    <div className="funds-tabs-row"><div role="tablist" aria-label="资金账户页面" className="funds-page-tabs">{sections.map(section => ({ key: section.view, label: section.label })).map(tab => <button key={tab.key} id={`funds-tab-${tab.key}`} type="button" role="tab" aria-selected={view === tab.key} aria-controls={`funds-panel-${tab.key}`} disabled={busy || unconfirmed || historyLocked || transferLocked} onClick={() => setView(tab.key)}>{tab.label}</button>)}</div><div className="funds-page-actions">{data && view === 'transfers' && <FundsTransfer showTrigger key={session.id} userId={session.id} accounts={data} onSaved={() => { setTransferRevision(value => value + 1); void request<FundsAccountsData>('/api/funds/accounts').then(setData).catch(cause => setError((cause as Error).message)); }} />}</div></div>
    <div className="funds-statistics-slot" ref={setStatisticsSlot}>{view === 'history' && historySummary && <dl className="funds-ledger-summary funds-history-summary"><div><dt>待核实记录</dt><dd>{historySummary.pending} 笔</dd></div></dl>}</div>
    {view === 'transfers' && <div role="tabpanel" id="funds-panel-transfers" aria-labelledby="funds-tab-transfers" hidden={view !== 'transfers'}>{data && <FundsTransferHistory clearSlot={ledgerClearSlot} onClearQuery={() => setQuery('')} embedded active={view === 'transfers'} query={query} filterSlot={pageFilterSlot} exportSlot={pageExportSlot} revision={transferRevision} onLockedChange={setTransferLocked} key={session.id} userId={session.id} accounts={data.accounts} onSaved={() => { void request<FundsAccountsData>('/api/funds/accounts').then(setData).catch(cause => setError((cause as Error).message)); }} />}</div>}
    {!view && <p role="status">暂无可访问的资金账户板块</p>}
    {error && <p role="alert" className="red">{error}</p>}
    {!data && !error && <p role="status">正在读取账户…</p>}
    {view === 'history' && <div role="tabpanel" id="funds-panel-history" aria-labelledby="funds-tab-history">{data && <FundsHistory onOpenSource={onOpenSource} onClearQuery={() => setQuery('')} embedded filterSlot={pageFilterSlot} exportSlot={pageExportSlot} onSummaryChange={setHistorySummary} query={query} userId={session.id} accounts={data.accounts} onLockedChange={setHistoryLocked} onClose={() => setView(sections[0]?.view || '')} onSaved={() => { void request<FundsAccountsData>('/api/funds/accounts').then(setData).catch(cause => setError((cause as Error).message)); }} />}</div>}
    {view === 'ledger' && <div role="tabpanel" id="funds-panel-ledger" aria-labelledby="funds-tab-ledger">
      {data && <FundsLedger embedded statisticsSlot={statisticsSlot} filterSlot={ledgerFilterSlot} clearSlot={ledgerClearSlot} onClearQuery={() => { setQuery(''); setLedgerAccountId(''); }} exportSlot={ledgerExportSlot} query={query} userId={session.id} account={ledgerAccount} accounts={data.accounts} onSaved={() => { void request<FundsAccountsData>('/api/funds/accounts').then(setData).catch(cause => setError((cause as Error).message)); }} onOpenSource={onOpenSource} onClose={() => setLedgerAccountId('')} />}
    </div>}
    {view === 'audit' && <div role="tabpanel" id="funds-panel-audit" aria-labelledby="funds-tab-audit">{data && <FundsAudit accounts={data.accounts} canExport={admin || hasFundsPermission(permissions, 'fundsExport')} userId={session.id} />}</div>}
    {view === 'accounts' && <div role="tabpanel" id="funds-panel-accounts" aria-labelledby="funds-tab-accounts" hidden={view !== 'accounts'}>
    {data && <><ScrollableRecords className="funds-accounts-scroll"><table><thead><tr><th>账户名称</th><th>类别 / 归属</th><th>开户人或保管人</th><th>银行或平台</th><th>末四位</th><th>期初日期</th><th>期初余额（元）</th><th>状态</th>{canManageAccounts && <th>操作</th>}</tr></thead><tbody>{filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(account => <tr key={account.id}><td>{account.name}</td><td>{kinds[account.kind]} / {account.ownership === 'corporate' ? '对公' : '对私'}</td><td>{account.custodian}</td><td>{account.institution || '—'}</td><td>{account.last4 || '—'}</td><td>{account.openingDate}</td><td className={account.openingBalanceMinor < 0 ? 'red' : ''}>{money(account.openingBalanceMinor)}{account.openingBalanceMinor < 0 && <small>负余额待核实</small>}</td><td>{account.enabled ? '启用' : '停用'}</td>{canManageAccounts && <td><button type="button" className="icon-btn" title="编辑账户" aria-label={`编辑账户 ${account.name}`} disabled={busy || unconfirmed || journalError} onClick={() => { setError(''); setForm(accountForm(account)); }}><Edit3 size={15} /></button>{admin && <button type="button" className="icon-btn" title="账户变更历史" aria-label={`账户变更历史 ${account.name}`} onClick={() => setHistoryAccount(account)}><History size={15} /></button>}</td>}</tr>)}</tbody></table>{!filtered.length && <p className="empty">暂无资金账户</p>}</ScrollableRecords><DashboardPagination page={currentPage} pageCount={pageCount} pageSize={pageSize} total={filtered.length} onPageChange={setPage} onPageSizeChange={setPageSize} /></>}
    </div>}
    {view === 'accounts' && historyAccount && admin && <Modal title={`账户变更历史 · ${historyAccount.name}`} onClose={() => setHistoryAccount(null)} className="funds-account-modal">
      <div className="funds-audit-list">{(data?.audit || []).filter(item => item.accountId === historyAccount.id).slice().reverse().map(item => <article key={item.id}>
        <strong>{item.before ? '修改账户' : '新增账户'} · 第{item.after.version}版</strong>
        <p>{new Date(item.at).toLocaleString('zh-CN')} · {users.find(user => user.id === item.actorId)?.name || users.find(user => user.id === item.actorId)?.username || item.actorId}</p>
        <p>原因：{item.reason || '首次建立账户'}</p>
        <dl>{(['name', 'kind', 'ownership', 'custodian', 'institution', 'last4', 'openingDate', 'openingBalanceMinor', 'enabled', 'grants'] as const).filter(key => !item.before || JSON.stringify(item.before[key]) !== JSON.stringify(item.after[key])).map(key => {
          const labels = { name: '账户名称', kind: '类别', ownership: '归属', custodian: '开户人或保管人', institution: '银行或平台', last4: '末四位', openingDate: '期初日期', openingBalanceMinor: '期初余额', enabled: '状态', grants: '人员授权' };
          const display = (account: FundsAccount | null): string => {
            if (!account) return '—';
            if (key === 'openingBalanceMinor') return money(account.openingBalanceMinor);
            if (key === 'kind') return kinds[account.kind];
            if (key === 'ownership') return account.ownership === 'corporate' ? '对公' : '对私';
            if (key === 'enabled') return account.enabled ? '启用' : '停用';
            if (key === 'grants') return (account.grants || []).map(grant => `${users.find(user => user.id === grant.userId)?.name || grant.userId}：${grant.rights.map(right => fundsRights.find(value => value.key === right)?.label || right).join('、')}`).join('；') || '无';
            return String(account[key] || '—');
          };
          return <div key={key}><dt>{labels[key]}</dt><dd>{display(item.before)} → {display(item.after)}</dd></div>;
        })}</dl>
      </article>)}{!data?.audit?.some(item => item.accountId === historyAccount.id) && <p className="empty">暂无账户变更记录</p>}</div>
    </Modal>}
    {view === 'accounts' && form && canManageAccounts && <Modal title={form.id ? '编辑资金账户' : '新增资金账户'} onClose={close} className="funds-account-modal"><form onSubmit={event => { void save(event); }}>
      <fieldset disabled={busy || unconfirmed} className="funds-account-fields">
        <label>账户名称<input required maxLength={100} value={form.name} onChange={event => update('name', event.target.value)} /></label>
        <label>账户类别<select aria-label="账户类别" value={form.kind} onChange={event => update('kind', event.target.value as Form['kind'])}>{Object.entries(kinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label>账户归属<select aria-label="账户归属" value={form.ownership} onChange={event => update('ownership', event.target.value as Form['ownership'])}><option value="corporate">对公</option><option value="private">对私</option></select></label>
        <label>开户人或保管人<input required maxLength={100} value={form.custodian} onChange={event => update('custodian', event.target.value)} /></label>
        <label>银行或平台<input maxLength={100} value={form.institution} onChange={event => update('institution', event.target.value)} /></label>
        <label>账号末四位<input maxLength={4} pattern="[0-9]{4}|" inputMode="numeric" value={form.last4} onChange={event => update('last4', event.target.value)} /></label>
        <label>期初日期<input required type="date" value={form.openingDate} onChange={event => update('openingDate', event.target.value)} /></label>
        <label>期初余额（元）<InputNumber required value={form.openingBalance} onChange={value => update('openingBalance', value)} /></label>
        <label className="funds-enabled"><input type="checkbox" checked={form.enabled} onChange={event => update('enabled', event.target.checked)} />启用账户</label>
        {form.id && <label className="funds-full">变更原因<input required maxLength={500} value={form.reason} onChange={event => update('reason', event.target.value)} /></label>}
      </fieldset>
      {unconfirmed && <p role="status">上次保存尚未确认，请重试原请求，勿重复新增账户。</p>}
      {error && <p role="alert" className="red">{error}</p>}
      {error && form.id && !unconfirmed && !busy && <button type="button" className="secondary-btn" onClick={() => { const latest = data?.accounts.find(account => account.id === form.id); if (latest) { setForm(accountForm(latest)); setError('已重新读取账户，请重新填写变更原因。'); } }}>放弃未保存修改并读取最新账户</button>}
      <div className="form-actions"><button type="button" className="secondary-btn" disabled={busy || unconfirmed} onClick={close}>取消</button><button type="submit" className="primary-btn" disabled={busy || !data}>{busy ? '正在保存' : unconfirmed ? '重试保存' : '保存账户'}</button></div>
    </form></Modal>}
  </section>;
}
