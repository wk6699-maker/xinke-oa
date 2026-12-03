/**
 * 资金流水：按资金账户与日期区间展示期初、收支、内部转账与期末余额及流水明细，并支持导出和查看来源单据。
 */
import { downloadCsv } from '../services/csvExport';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowLeft, ArrowUp } from 'lucide-react';
import RecordFilter from './RecordFilter';
import { DashboardPagination, Modal, ScrollableRecords } from './Common';
import { ToolbarClear, ToolbarExport } from './ui';
import { fundsMinorToDecimal } from '../services/fundsMoney';
import { fundsLedgerKinds as kinds, queryFundsLedger } from '../services/fundsLedgerQuery';
import type { FundsAccount, FundsSource } from '../types/funds';
import { useNavigationSnapshot } from '../hooks/useNavigationHistory';
import { FundsReallocation, type FundsCorrection } from './FundsReallocation';
import { SupplierPaymentCorrection } from './SupplierPaymentCorrection';

type Report = {
  version: number;
  from: string; to: string | null; openingMinor: number; incomeMinor: number; expenseMinor: number;
  transferInMinor: number; transferOutMinor: number; reversalMinor: number; netMinor: number; closingMinor: number; negativeBalance: boolean;
  entries: { id: string; accountId?: string; accountName?: string; counterpartyName?: string; note?: string; eventId: string; occurredOn: string; amountMinor: number; kind: string; category: string | null; source?: FundsSource; correction?: FundsCorrection; corrected?: boolean; canRequestAmountCorrection?: boolean; salaryAmounts?: import('../types/payroll').SalaryAmounts }[];
};
const summaries = { openingMinor: '期初余额', incomeMinor: '本期实际收入', expenseMinor: '本期实际支出', transferInMinor: '内部转入', transferOutMinor: '内部转出', reversalMinor: '冲销净额', netMinor: '本期净变动', closingMinor: '期末余额' } as const;
async function load(accountId: string, from: string, to: string, exporting = false, signal?: AbortSignal): Promise<Report> {
  const query = new URLSearchParams({ accountId, from, to, export: String(exporting) });
  const response = await fetch(`/api/funds/ledger?${query}`, { credentials: 'include', signal });
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('资金流水接口不可用');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '资金流水读取失败');
  return data;
}
export function FundsLedger({ account, accounts, onClose, onOpenSource, embedded = false, userId, statisticsSlot, filterSlot, exportSlot, clearSlot, onClearQuery, query = '' }: { account?: FundsAccount; userId: string; accounts: FundsAccount[]; onSaved: () => void; onClose: () => void; onOpenSource?: (source: FundsSource, record: FundsSource['records'][number]) => void; embedded?: boolean; statisticsSlot?: HTMLElement | null; filterSlot?: HTMLElement | null; exportSlot?: HTMLElement | null; clearSlot?: HTMLElement | null; onClearQuery?: () => void; query?: string }) {
  const accountId = account?.id || '';
  const accountName = account?.name || '全部账户';
  const canExport = account ? account.effectiveRights?.includes('export') : accounts.length > 0 && accounts.every(item => item.effectiveRights?.includes('export'));
  const [filterOpen, setFilterOpen] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [dateOrder, setDateOrder] = useState<'asc' | 'desc'>('desc');
  const [source, setSource] = useState<FundsSource | null>(null);
  const [correction, setCorrection] = useState<Report['entries'][number] | null>(null);
  const [amountCorrection, setAmountCorrection] = useState<Report['entries'][number] | null>(null);
  const [sourceEntry, setSourceEntry] = useState<Report['entries'][number] | null>(null);
  const [openingSource, setOpeningSource] = useState(false);
  const navigation = useNavigationSnapshot(`funds-ledger:${accountId || 'all'}`, { from: [from, setFrom], to: [to, setTo], page: [page, setPage], pageSize: [pageSize, setPageSize], dateOrder: [dateOrder, setDateOrder] });
  useEffect(() => {
    const controller = new AbortController();
    setReport(null); setError(''); if (!navigation.restoring) setPage(1);
    void load(accountId, from, to, false, controller.signal).then(setReport).catch(cause => { if (!controller.signal.aborted) setError((cause as Error).message); });
    return () => controller.abort();
  }, [accountId, from, to]);
  async function openSource(entryId: string) {
    setOpeningSource(true); setError(''); setSource(null);
    try {
      // Recheck both account and business rights at click time, not just report load.
      const latest = await load(accountId, from, to);
      setReport(latest);
      const selected = latest.entries.find(entry => entry.id === entryId);
      if (!selected?.source) throw new Error('来源记录不存在或无业务查看权限');
      if (onOpenSource && selected.source.records.length === 1) {
        onOpenSource(selected.source, selected.source.records[0]);
        return;
      }
      setSource(selected.source); setSourceEntry(selected);
    } catch (cause) { setError((cause as Error).message); }
    finally { setOpeningSource(false); }
  }
  async function navigateSource(record: FundsSource['records'][number]) {
    if (!source || !onOpenSource) return;
    setOpeningSource(true); setError('');
    try {
      const latest = await load(accountId, from, to);
      const current = latest.entries.find(entry => entry.source?.type === source.type && entry.source.id === source.id)?.source;
      const target = current?.records.find(item => item.id === record.id && item.paymentId === record.paymentId && item.documentId === record.documentId);
      if (!current || !target) throw new Error('来源记录不存在或无业务查看权限');
      onOpenSource(current, target);
    } catch (cause) { setError((cause as Error).message); }
    finally { setOpeningSource(false); }
  }
  async function download() {
    setExporting(true); setError('');
    try {
      const latest = await load(accountId, from, to, true);
      const rows = [['往来单位', '实际日期', '资金账户', '类别', '金额（元）', '备注'], ...queryFundsLedger(latest.entries, { query, accountName, dateOrder }).map(entry => [entry.counterpartyName || '-', entry.occurredOn, entry.accountName || accountName, entry.category === 'transferFee' ? '转账手续费' : kinds[entry.kind] || entry.kind, fundsMinorToDecimal(entry.amountMinor), entry.note || '-'])];
      downloadCsv(rows, 'funds-ledger.csv');
    } catch (cause) { setError((cause as Error).message); }
    finally { setExporting(false); }
  }
  useEffect(() => { setPage(1); }, [query]);
  const filtered = queryFundsLedger(report?.entries || [], { query, accountName, dateOrder });
  const count = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, count);
  if (source) return <Modal title={`来源详情 · ${source.label}`} className="funds-history-modal funds-source-modal" onClose={() => setSource(null)}>
    <button type="button" className="secondary-btn" onClick={() => setSource(null)}><ArrowLeft size={15} />返回资金流水</button>
    {error && <p role="alert" className="red">{error}</p>}
    <dl className="funds-source-facts">
      <div><dt>实际收付金额（元）</dt><dd>{sourceEntry ? fundsMinorToDecimal(sourceEntry.amountMinor) : '-'}</dd></div>
      <div><dt>实际日期</dt><dd>{sourceEntry?.occurredOn || '-'}</dd></div>
      <div><dt>资金账户</dt><dd>{sourceEntry?.accountName || account?.name || accounts.find(item => item.id === sourceEntry?.accountId)?.name || '-'}</dd></div>
    </dl>
    {source.records.map((record, index) => <section className="funds-source-record" aria-label={`来源单据 ${index + 1}`} key={`${record.id}:${index}`}>
      <dl className="funds-source-facts">
        <div><dt>来源单号</dt><dd>{record.sourceNumber || '暂无业务单号'}</dd></div>
        <div><dt>往来单位</dt><dd>{record.counterpartyName || '-'}</dd></div>
        <div className="funds-source-note"><dt>备注</dt><dd>{record.note || '-'}</dd></div>
      </dl>
      {onOpenSource && <button type="button" className="secondary-btn" disabled={openingSource} onClick={() => { void navigateSource(record); }}>查看来源单据</button>}
    </section>)}
  </Modal>;
  const filterButton = <RecordFilter centered title="筛选账户流水" open={filterOpen} active={Boolean(from || to)} onOpenChange={setFilterOpen}><label>开始日期<input type="date" value={from} onChange={event => setFrom(event.target.value)} /></label><label>结束日期<input type="date" value={to} onChange={event => setTo(event.target.value)} /></label></RecordFilter>;
  const clearButton = <ToolbarClear filtered={Boolean(from || to || query || accountId)} onClear={() => { setFrom(''); setTo(''); onClearQuery?.(); setFilterOpen(false); }} />;
  const exportButton = <ToolbarExport onExport={() => { void download(); }} disabled={!report} loading={exporting} canExport={canExport} />;
  const content = <>
    {filterSlot && createPortal(filterButton, filterSlot)}
    {exportSlot && createPortal(exportButton, exportSlot)}
    {clearSlot && createPortal(clearButton, clearSlot)}

    {!embedded && <div className="funds-ledger-toolbar">{filterButton}{clearButton}{exportButton}</div>}
    {!report && !error && <p role="status">正在读取账户流水…</p>}
    {error && <p role="alert" className="red">{error}</p>}
    {report && <>{embedded && statisticsSlot ? createPortal(<dl className="funds-ledger-summary">{Object.entries(summaries).map(([key, label]) => <div key={key}><dt>{label}</dt><dd className={report[key as keyof typeof summaries] < 0 ? 'red' : ''}>{fundsMinorToDecimal(report[key as keyof typeof summaries])}</dd></div>)}</dl>, statisticsSlot) : <dl className="funds-ledger-summary">{Object.entries(summaries).map(([key, label]) => <div key={key}><dt>{label}</dt><dd className={report[key as keyof typeof summaries] < 0 ? 'red' : ''}>{fundsMinorToDecimal(report[key as keyof typeof summaries])}</dd></div>)}</dl>}{report.negativeBalance && <p role="status" className="red">历史负余额待核实</p>}<ScrollableRecords><table><thead><tr><th>往来单位</th><th scope="col" aria-sort={dateOrder === 'asc' ? 'ascending' : 'descending'}><button type="button" className="table-sort-button" aria-label={`实际日期，当前${dateOrder === 'asc' ? '升序' : '降序'}，点击切换排序`} onClick={() => { setDateOrder(current => current === 'asc' ? 'desc' : 'asc'); setPage(1); }}>实际日期{dateOrder === 'asc' ? <ArrowUp size={14} aria-hidden="true" /> : <ArrowDown size={14} aria-hidden="true" />}</button></th><th>资金账户</th><th>类别</th><th>金额（元）</th><th>备注</th><th>业务来源</th><th>操作</th></tr></thead><tbody>{filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(entry => <tr key={entry.id}><td>{entry.counterpartyName || '-'}</td><td>{entry.occurredOn}</td><td>{entry.accountName || account?.name || '-'}</td><td>{entry.category === 'transferFee' ? '转账手续费' : kinds[entry.kind] || entry.kind}</td><td className={entry.amountMinor < 0 ? 'red' : ''}>{fundsMinorToDecimal(entry.amountMinor)}</td><td>{entry.note || '-'}</td><td>{entry.source ? <button type="button" className="text-btn" disabled={openingSource} onClick={() => { void openSource(entry.id); }}>{entry.source.label}</button> : '-'}</td><td>{entry.canRequestAmountCorrection && <button type="button" className="text-btn" onClick={() => { setError(''); setAmountCorrection(entry); }}>申请更正收付金额</button>}{entry.correction && <button type="button" className="text-btn" onClick={() => { setError(''); setCorrection(entry); }}>更正收付账户</button>}</td></tr>)}</tbody></table>{!filtered.length && <p className="empty">暂无资金流水</p>}</ScrollableRecords><DashboardPagination page={currentPage} pageCount={count} pageSize={pageSize} total={filtered.length} onPageChange={setPage} onPageSizeChange={setPageSize} /></>}
  </>;
  const correctionModal = report ? <FundsReallocation userId={userId} accountId={accountId} accounts={accounts} selected={correction ? { eventId: correction.eventId, version: report.version, correction: correction.correction! } : null} onClose={() => setCorrection(null)} onSaved={() => { setCorrection(null); void load(accountId, from, to).then(setReport); }} /> : null;
  const amountCorrectionModal = report ? <SupplierPaymentCorrection userId={userId} mode="request" target={amountCorrection ? { eventId: amountCorrection.eventId, eventVersion: amountCorrection.correction?.eventVersion ?? report.version, amountMinor: amountCorrection.amountMinor, ...(amountCorrection.salaryAmounts ? { salaryAmounts: amountCorrection.salaryAmounts } : {}) } : null} onClose={() => setAmountCorrection(null)} onSaved={() => { setAmountCorrection(null); void load(accountId, from, to).then(setReport); }} /> : null;
  return embedded ? <section className="funds-page-content" aria-label={`资金流水 · ${accountName}`}><h3>账户流水 · {accountName}</h3>{content}{correctionModal}{amountCorrectionModal}</section> : <Modal title={`资金流水 · ${accountName}`} className="funds-history-modal" onClose={onClose}>{content}{correctionModal}{amountCorrectionModal}</Modal>;
}
