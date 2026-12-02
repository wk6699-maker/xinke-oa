/**
 * 账目审计：按资金账户与日期区间展示期初、收支、内部转账与期末余额，并汇总分类与异常清单，支持导出与打印。
 */
import { useEffect, useState } from 'react';
import { Printer } from 'lucide-react';
import { downloadCsv } from '../services/csvExport';
import { fundsMinorToDecimal } from '../services/fundsMoney';
import { ToolbarClear, ToolbarExport } from './ui';
import type { FundsAccount } from '../types/funds';
import './FundsAudit.css';

type AuditEntry = {
  id: string; accountId?: string; accountName?: string; eventId: string; occurredOn: string;
  amountMinor: number; kind: string; category: string | null; counterpartyName?: string; note?: string;
};
type AuditCategory = { category: string; incomeMinor: number; expenseMinor: number; count: number };
type AuditAnomaly = { type: string; label: string; detail: string; entryId?: string };
type AuditReport = {
  version: number; account?: { id: string; name: string; openingDate: string };
  from: string; to: string | null; openingMinor: number; incomeMinor: number; expenseMinor: number;
  transferInMinor: number; transferOutMinor: number; reversalMinor: number; netMinor: number; closingMinor: number; negativeBalance: boolean;
  entries: AuditEntry[]; categories: AuditCategory[]; anomalies: AuditAnomaly[];
  counts: { entries: number; categories: number; anomalies: number };
};

const money = (minor: number) => `¥${fundsMinorToDecimal(minor)}`;
const summaries = { openingMinor: '期初余额', incomeMinor: '本期实际收入', expenseMinor: '本期实际支出', transferInMinor: '内部转入', transferOutMinor: '内部转出', reversalMinor: '冲销净额', netMinor: '本期净变动', closingMinor: '期末余额' } as const;

async function loadAudit(accountId: string, from: string, to: string, signal?: AbortSignal): Promise<AuditReport> {
  const query = new URLSearchParams({ accountId, from, to });
  const response = await fetch(`/api/funds/audit?${query}`, { credentials: 'include', signal });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '账目审计读取失败');
  return data as AuditReport;
}

export function FundsAudit({ accounts, canExport, userId }: { accounts: FundsAccount[]; canExport: boolean; userId: string }) {
  const [accountId, setAccountId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [report, setReport] = useState<AuditReport | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setReport(null);
    void loadAudit(accountId, from, to, controller.signal).then(setReport).catch(cause => { if (!controller.signal.aborted) setError((cause as Error).message); });
    return () => controller.abort();
  }, [accountId, from, to, userId]);
  const accountName = accountId ? accounts.find(account => account.id === accountId)?.name || '账户' : '全部账户';
  const filtered = Boolean(accountId || from || to);
  function exportCsv() {
    if (!report) return;
    const rows: string[][] = [
      ['账目审计', accountName, `${report.from} 至 ${report.to || '今天'}`],
      ['项目', '金额'],
      ...(Object.keys(summaries) as (keyof typeof summaries)[]).map(key => [summaries[key], fundsMinorToDecimal(report[key])]),
      [],
      ['分类', '笔数', '收入', '支出'],
      ...report.categories.map(item => [item.category, String(item.count), fundsMinorToDecimal(item.incomeMinor), fundsMinorToDecimal(item.expenseMinor)]),
      [],
      ['异常类型', '说明', '分录'],
      ...(report.anomalies.length ? report.anomalies.map(item => [item.label, item.detail, item.entryId || '']) : [['无异常', '', '']]),
      [],
      ['发生日期', '账户', '类别', '对方', '备注', '金额'],
      ...report.entries.map(entry => [entry.occurredOn, entry.accountName || '', entry.category || entry.kind, entry.counterpartyName || '', entry.note || '', fundsMinorToDecimal(entry.amountMinor)]),
    ];
    downloadCsv(rows, `账目审计-${accountName}-${report.from}-${report.to || '今天'}.csv`);
  }
  return <div className="funds-audit" aria-label="账目审计">
    <div className="funds-audit-toolbar">
      <select aria-label="审计账户" value={accountId} onChange={event => setAccountId(event.target.value)}>
        <option value="">全部账户</option>
        {accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
      </select>
      <input type="date" aria-label="开始日期" value={from} onChange={event => setFrom(event.target.value)} />
      <input type="date" aria-label="结束日期" value={to} onChange={event => setTo(event.target.value)} />
      <ToolbarClear filtered={filtered} onClear={() => { setAccountId(''); setFrom(''); setTo(''); }} />
      <ToolbarExport onExport={exportCsv} disabled={!report} canExport={canExport} />
      <button type="button" className="secondary-btn" disabled={!report} onClick={() => window.print()}><Printer size={15} />打印 / PDF</button>
    </div>
    {error && <p role="status" className="form-error">{error}</p>}
    {report && <>
      <dl className="funds-ledger-summary funds-audit-summary" aria-label="账目审计汇总">
        {(Object.keys(summaries) as (keyof typeof summaries)[]).map(key => <div key={key}><dt>{summaries[key]}</dt><dd>{money(report[key])}</dd></div>)}
        <div><dt>审计条目</dt><dd>{report.counts.entries} 条</dd></div>
        <div><dt>异常条目</dt><dd>{report.counts.anomalies} 条</dd></div>
      </dl>
      {report.negativeBalance && <p role="status" className="form-error">期末余额为负，请核实漏记收入或期初余额。</p>}
      <table className="funds-audit-table" aria-label="分类汇总">
        <thead><tr><th>分类</th><th>笔数</th><th>收入</th><th>支出</th></tr></thead>
        <tbody>{report.categories.map(item => <tr key={item.category}><td>{item.category}</td><td>{item.count}</td><td>{money(item.incomeMinor)}</td><td>{money(item.expenseMinor)}</td></tr>)}</tbody>
      </table>
      <table className="funds-audit-table" aria-label="异常清单">
        <thead><tr><th>异常类型</th><th>说明</th><th>分录</th></tr></thead>
        <tbody>{report.anomalies.length ? report.anomalies.map(item => <tr key={`${item.type}:${item.entryId || ''}`}><td>{item.label}</td><td>{item.detail}</td><td>{item.entryId || '—'}</td></tr>) : <tr><td colSpan={3}>本期无异常</td></tr>}</tbody>
      </table>
      <table className="funds-audit-table" aria-label="审计明细">
        <thead><tr><th>发生日期</th><th>账户</th><th>类别</th><th>对方</th><th>备注</th><th>金额</th></tr></thead>
        <tbody>{report.entries.map(entry => <tr key={entry.id}><td>{entry.occurredOn}</td><td>{entry.accountName || '—'}</td><td>{entry.category || entry.kind}</td><td>{entry.counterpartyName || '—'}</td><td>{entry.note || '—'}</td><td>{money(entry.amountMinor)}</td></tr>)}</tbody>
      </table>
    </>}
  </div>;
}
