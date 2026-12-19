/**
 * 供应商结算明细：展示采购应付或退货应退的结算行，支持筛选、搜索、分页、导出与金额统计。
 */
import React, { useContext, useEffect, useState } from 'react';
import { useNavigationSnapshot } from '../hooks/useNavigationHistory';
import { ChevronDown, ChevronRight, Filter, Plus, Search } from 'lucide-react';
import { DashboardPagination, ScrollableRecords } from './Common';
import { FinancialToolbar } from './FinancialToolbar';
import { boardHeaderToolbarContext } from './boardHeaderToolbar';
import { ToolbarClear, ToolbarExport } from './ui';
import './UnpaidCostsPanel.css';

export type SettlementJump = { kind: string; supplierId: string; unknown: boolean; offsetOnly?: boolean; amountFilter?: 'paid' | 'unpaid'; start: string; end: string };
export type SettlementRow = { id: string; date?: string; status?: string; cells: (string | number)[]; action?: React.ReactNode; settlementAmounts?: { total: number; paid?: number; offset: number; remaining?: number }; /** 行内可点开的单元格（下标 → 打开详情） */ cellLinks?: Partial<Record<number, () => void>>; /** 手工成本行的标记，采购结算列表据此把两类行放进同一张表 */ settlementSource?: 'supplierExpense' };

export function settlementColumns(kind: 'purchase' | 'supplierReturn'): string[] {
  return kind === 'purchase' ? ['供应商', '费用类型', '费用单据', '应付', '已付款', '退货冲抵', '未付款'] : ['供应商', '退货单据', '应退', '退款已到账', '已冲抵', '供应商待退款'];
}

export function settlementTotals(rows: SettlementRow[]) {
  return rows.reduce((totals, row) => {
    const amounts = row.settlementAmounts;
    if (!amounts) return totals;
    totals.total += Math.round(amounts.total * 100);
    totals.paid += Math.round((amounts.paid ?? 0) * 100);
    totals.offset += Math.round(amounts.offset * 100);
    totals.remaining += Math.round((amounts.remaining ?? 0) * 100);
    if (amounts.paid === undefined || amounts.remaining === undefined) totals.unknown++;
    return totals;
  }, { total: 0, paid: 0, offset: 0, remaining: 0, unknown: 0 });
}

export function SupplierSettlementDetails({ kind, rows, suppliers, supplierOptions = [], jump, canExport, standalone = false, onAddExpense }: {
  kind: 'purchase' | 'supplierReturn'; rows: SettlementRow[]; suppliers: Map<string, string>; supplierOptions?: { id: string; name: string }[];
  jump: SettlementJump | null; onRefresh: () => void; canExport: boolean; standalone?: boolean; onAddExpense?: (supplier?: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [unknown, setUnknown] = useState(false);
  const [offsetOnly, setOffsetOnly] = useState(false);
  const [amountFilter, setAmountFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const navigation = useNavigationSnapshot(`supplier-settlement-${kind}`, {
    expanded: [expanded, setExpanded], search: [search, setSearch], status: [status, setStatus],
    start: [start, setStart], end: [end, setEnd], supplierId: [supplierId, setSupplierId], unknown: [unknown, setUnknown],
    offsetOnly: [offsetOnly, setOffsetOnly],
    amountFilter: [amountFilter, setAmountFilter],
    page: [page, setPage], pageSize: [pageSize, setPageSize],
  });
  const title = kind === 'purchase' ? '供应商采购结算' : '供应商退款管理';
  const contentId = `supplier-settlement-${kind}`;
  const columns = settlementColumns(kind);
  useEffect(() => {
    if (navigation.restoring || jump?.kind !== kind) return;
    setExpanded(true); setSupplierId(jump.supplierId); setUnknown(jump.unknown);
    setOffsetOnly(!!jump.offsetOnly);
    setAmountFilter(jump.amountFilter || '');
    setSearch(''); setStatus(''); setStart(jump.start); setEnd(jump.end); setPage(1);
  }, [jump, kind, navigation.restoring]);
  useEffect(() => { if (!navigation.restoring) setPage(1); }, [search, status, start, end, supplierId, unknown, offsetOnly, amountFilter, pageSize, navigation.restoring]);
  const filtered = rows.filter(row => (!supplierId || suppliers.get(row.id) === supplierId)
    && (!offsetOnly || (row.settlementAmounts?.offset ?? 0) > 0)
    && (!amountFilter || (amountFilter === 'paid' ? (row.settlementAmounts?.paid ?? 0) !== 0 : (row.settlementAmounts?.remaining ?? 0) > 0))
    && (!unknown || row.status === '待核实') && (!search || row.cells.join(' ').toLowerCase().includes(search.toLowerCase()))
    && (!status || row.status === status) && (!start || !row.date || row.date >= start) && (!end || !row.date || row.date <= end)).slice().reverse();
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pages);
  const totals = settlementTotals(filtered);
  const summaryLabels = kind === 'purchase' ? ['应付总额', '已付款', '退货冲抵', '未付款'] : ['应退总额', '退款已到账', '已冲抵', '供应商待退款'];
  function exportRows() {
    const csv = [columns, ...filtered.map(row => row.cells)].map(row => row.map(value => `"${String(value).replace(/^[=+@-]/, "'$&").replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = `inventory-${kind}-${new Date().toLocaleDateString('sv-SE')}.csv`; anchor.click(); URL.revokeObjectURL(url);
  }
  // 退款管理卡片头签行的工具条槽位：嵌入时工具条紧挨标题，不再保留一行只有标题的空 header。
  const boardHeaderToolbar = useContext(boardHeaderToolbarContext);
  const toolbarControls = (
    <>
      <div className="dashboard-filter-wrap" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFilterOpen(false); }}>
        <button type="button" className="secondary-btn small dashboard-filter-btn" aria-expanded={filterOpen} onClick={() => setFilterOpen(open => !open)}><Filter size={14} />筛选</button>
        {filterOpen && <div className="dashboard-filter-dropdown">
        <strong>筛选结算记录</strong><div className="form-grid">
      <input aria-label="开始日期" type="date" value={start} onChange={event => setStart(event.target.value)} /><input aria-label="结束日期" type="date" value={end} onChange={event => setEnd(event.target.value)} />
        </div><div className="modal-actions"><button type="button" className="primary-btn" onClick={() => setFilterOpen(false)}>确定</button></div>
        </div>}
      </div>
      <div className="search-wrap"><Search size={16} /><input type="search" aria-label="搜索进销存" placeholder="搜索供应商或单据" value={search} onChange={event => setSearch(event.target.value)} /></div>
      <select aria-label="结算供应商筛选" value={supplierId} onChange={event => setSupplierId(event.target.value)}><option value="">全部供应商</option>{supplierOptions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
      <select aria-label="状态筛选" value={status} onChange={event => setStatus(event.target.value)}><option value="">全部状态</option>{[...new Set(rows.map(row => row.status).filter(Boolean))].map(value => <option key={value}>{value}</option>)}</select>
      <ToolbarClear filtered={Boolean(search.trim() || status || start || end || supplierId || unknown || offsetOnly || amountFilter)} onClear={() => { setSearch(''); setStatus(''); setStart(''); setEnd(''); setSupplierId(''); setUnknown(false); setOffsetOnly(false); setAmountFilter(''); setFilterOpen(false); }} />
      {kind === 'purchase' && onAddExpense && <button type="button" className="primary-btn small" aria-label="添加费用" onClick={() => onAddExpense(supplierOptions.find(item => item.id === supplierId)?.name)}><Plus size={14} />添加费用</button>}
      <ToolbarExport onExport={exportRows} canExport={canExport} />
    </>
  );
  const toolbar = (slot: HTMLElement | null) => <FinancialToolbar standalone={false} slot={slot}>{toolbarControls}</FinancialToolbar>;
  return <section className="financial-record-panel" aria-label={title}>
    {!standalone && <div className="supplier-accounting-header"><h3>{title}</h3><button type="button" className="icon-btn" title={`${expanded ? '收起' : '展开'}${title}`} aria-label={`${expanded ? '收起' : '展开'}${title}`} aria-expanded={expanded} aria-controls={contentId} onClick={() => setExpanded(!expanded)}>{expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</button></div>}
    {(standalone || expanded) && <div id={contentId}>
      {boardHeaderToolbar.embedded ? (
        boardHeaderToolbar.slot ? toolbar(boardHeaderToolbar.slot) : null
      ) : (
        <div className="supplier-accounting-header">
          {standalone && <h3>{title}</h3>}
          {toolbar(null)}
        </div>
      )}
      <div className="unpaid-cost-totals" aria-label={`${title}金额统计`}>
        {[totals.total, totals.paid, totals.offset, totals.remaining].map((value, index) => <span key={summaryLabels[index]}>{summaryLabels[index]}<strong style={index === 1 ? { color: 'var(--ui-success, #188568)' } : index === 3 ? { color: 'var(--ui-danger, #c63939)' } : undefined}>¥{(value / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></span>)}
      </div>
      {offsetOnly && <p className="inventory-hint" role="status">当前仅显示有供应商退货冲抵的采购单据。</p>}
      {amountFilter && <p className="inventory-hint" role="status">当前仅显示有{amountFilter === 'paid' ? '已付款' : '未付款'}金额的单据（含部分付款）。</p>}
      {totals.unknown > 0 && <p className="inventory-hint">有 {totals.unknown} 笔采购单付款状态待核实，已计入应付总额，暂未计入已付款和未付款。</p>}
      <ScrollableRecords className="inventory-table-wrap"><table><thead><tr>{columns.map(column => <th key={column}>{column}</th>)}<th>操作</th></tr></thead><tbody>{filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(row => <tr key={row.id}>{row.cells.map((cell, index) => <td key={index}>{row.cellLinks?.[index] ? <button type="button" className="inventory-count-link" onClick={row.cellLinks[index]}>{cell}</button> : cell}</td>)}<td>{row.action}</td></tr>)}{!filtered.length && <tr><td colSpan={columns.length + 1} className="inventory-empty">暂无记录</td></tr>}</tbody></table></ScrollableRecords>
      <DashboardPagination total={filtered.length} page={currentPage} pageSize={pageSize} pageCount={pages} onPageChange={setPage} onPageSizeChange={setPageSize} />
    </div>}
  </section>;
}
