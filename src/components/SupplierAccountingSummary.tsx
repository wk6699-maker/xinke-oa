/**
 * 供应商往来统计：按供应商汇总采购应付、已付款、退货冲抵与待退款，支持时间筛选与分页。
 */
import { useEffect, useState } from 'react';
import { useNavigationSnapshot } from '../hooks/useNavigationHistory';
import { ChevronDown, ChevronRight, Filter, Search } from 'lucide-react';
import { DashboardPagination, ScrollableRecords } from './Common';
import { supplierAccounting } from '../services/supplierAccounting';
import { matchSupplierExpense, unmatchedSupplierLabel } from '../services/supplierExpenseSettlement';
import { FinancialToolbar } from './FinancialToolbar';
import { ToolbarClear } from './ui';
import type { InventoryData, SupplierExpense } from '../types/inventory';

const money = (amount: number) => amount.toFixed(2);

export function SupplierAccountingSummary({ data, onDocuments, standalone = false }: { data: InventoryData; onRefresh: () => void; onDocuments: (supplierId: string, kind: 'purchase' | 'supplierReturn', unknownPayments: boolean, start: string, end: string) => void; standalone?: boolean }) {
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const navigation = useNavigationSnapshot('supplier-accounting', {
    search: [search, setSearch], expanded: [expanded, setExpanded], start: [start, setStart], end: [end, setEnd],
    page: [page, setPage], pageSize: [pageSize, setPageSize],
  });
  useEffect(() => { if (!navigation.restoring) setPage(1); }, [search, start, end, pageSize, navigation.restoring]);
  const suppliers = data.suppliers.filter(item => item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const supplierIds = new Set(suppliers.map(item => item.id));
  const inRange = (date: string) => (!start || date >= start) && (!end || date <= end);
  const documents = data.documents.filter(item => (!search.trim() || (item.supplierId && supplierIds.has(item.supplierId))) && inRange(item.date));
  // 手工成本（供应商费用单据）并入供应商往来统计：按文本匹配档案归到对应供应商，匹配不上的单列「未匹配供应商」行。
  const keyword = search.trim().toLocaleLowerCase();
  const matchedExpenses = (data.supplierExpenses || []).filter(expense => inRange(expense.createdAt.slice(0, 10))).map(expense => ({ expense, match: matchSupplierExpense(expense, data.suppliers) }))
    .filter(item => !keyword || item.match.label.toLocaleLowerCase().includes(keyword));
  const expenseTotal = (items: typeof matchedExpenses) => supplierAccounting([], items.map(item => item.expense));
  const totals = supplierAccounting(documents, matchedExpenses.map(item => item.expense));
  const rows = suppliers.map(supplier => ({
    ...supplier,
    totals: supplierAccounting(documents.filter(item => item.supplierId === supplier.id), matchedExpenses.filter(item => item.match.supplierId === supplier.id).map(item => item.expense)),
  })).filter(item => item.totals.purchases || item.totals.returns || item.totals.expenses);
  const unmatchedExpenses = matchedExpenses.filter(item => !item.match.supplierId).map(item => item.expense);
  if (unmatchedExpenses.length) rows.push({ id: 'unmatched-suppliers', name: unmatchedSupplierLabel, contact: '', phone: '', totals: expenseTotal(matchedExpenses.filter(item => !item.match.supplierId)) });
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  useEffect(() => { if (!navigation.restoring) setPage(current => Math.min(current, pageCount)); }, [pageCount, navigation.restoring]);
  const visibleRows = rows.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const countLink = (supplier: typeof rows[number], kind: 'purchase' | 'supplierReturn', count: number) => count > 0
    ? <button type="button" className="inventory-count-link" aria-label={`${supplier.name}的${kind === 'purchase' ? '采购单' : '退货单'}，${count}笔`} onClick={() => onDocuments(supplier.id, kind, false, start, end)}>{count}</button>
    : count;
  return <section className="financial-record-panel" aria-label="供应商往来统计">
    <div className="supplier-accounting-header">
    <h3>供应商往来统计</h3>
    {!standalone && <>
    <button type="button" className="icon-btn" aria-label={expanded ? '收起供应商往来统计' : '展开供应商往来统计'} title={expanded ? '收起供应商往来统计' : '展开供应商往来统计'} aria-expanded={expanded} aria-controls="supplier-accounting-details" onClick={() => setExpanded(value => !value)}>{expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</button></>}
    {(standalone || expanded) &&
    <FinancialToolbar standalone={false}>
      <div className="dashboard-filter-wrap" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFilterOpen(false); }}>
        <button type="button" className="secondary-btn small dashboard-filter-btn" aria-expanded={filterOpen} onClick={() => setFilterOpen(open => !open)}><Filter size={14} />筛选</button>
        {filterOpen && <div className="dashboard-filter-dropdown">
          <strong>筛选统计时间</strong>
          <div className="form-grid">
            <label>开始时间<input type="date" aria-label="统计开始日期" value={start} onChange={event => setStart(event.target.value)} /></label>
            <label>结束时间<input type="date" aria-label="统计结束日期" value={end} min={start || undefined} onChange={event => setEnd(event.target.value)} /></label>
          </div>
          <div className="modal-actions">
            <button type="button" className="primary-btn" onClick={() => setFilterOpen(false)}>确定</button>
          </div>
        </div>}
      </div>
      <div className="search-wrap"><Search size={16} /><input type="search" aria-label="搜索统计供应商" placeholder="搜索供应商名称" value={search} onChange={event => setSearch(event.target.value)} /></div>
      <ToolbarClear filtered={Boolean(search.trim() || start || end)} onClear={() => { setStart(''); setEnd(''); setSearch(''); setFilterOpen(false); }} />
    </FinancialToolbar>}
    </div>
    {(standalone || expanded) && <div id="supplier-accounting-details">
    <dl className="inventory-statistics">{[
      ['采购应付', totals.payable], ['已付款', totals.paid], ['退货冲抵', totals.purchaseOffsets], ['未付款', totals.unpaid],
      ['退货应退', totals.refundable], ['退款已到账', totals.received], ['已冲抵', totals.returnOffsets], ['供应商待退款', totals.unreceived],
    ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{money(Number(value))}</dd></div>)}</dl>
    {totals.unknownPayments > 0 && <p role="status">有 {totals.unknownPayments} 笔采购单付款状态待核实，已计入采购应付，暂未计入已付款和未付款。</p>}
    <ScrollableRecords className="inventory-table-wrap"><table>
      <thead><tr>{['供应商', '采购单数', '采购应付', '已付款', '退货冲抵', '未付款', '退货单数', '退货应退', '退款已到账', '已冲抵', '供应商待退款', '待核实采购单'].map(label => <th key={label}>{label}</th>)}</tr></thead>
      <tbody>{visibleRows.map(item => <tr key={item.id}><td>{item.name}</td><td>{countLink(item, 'purchase', item.totals.purchases)}</td><td>{money(item.totals.payable)}</td><td>{money(item.totals.paid)}</td><td>{money(item.totals.purchaseOffsets)}</td><td>{money(item.totals.unpaid)}</td><td>{countLink(item, 'supplierReturn', item.totals.returns)}</td><td>{money(item.totals.refundable)}</td><td>{money(item.totals.received)}</td><td>{money(item.totals.returnOffsets)}</td><td>{money(item.totals.unreceived)}</td><td>{item.totals.unknownPayments > 0 ? <button type="button" className="inventory-count-link" aria-label={`${item.name}的待核实采购单，${item.totals.unknownPayments}笔`} onClick={() => onDocuments(item.id, 'purchase', true, start, end)}>{item.totals.unknownPayments}</button> : 0}</td></tr>)}
        {!rows.length && <tr><td colSpan={12} className="inventory-empty">暂无供应商账务记录</td></tr>}
      </tbody>
    </table></ScrollableRecords>
    <DashboardPagination total={rows.length} page={currentPage} pageSize={pageSize} pageCount={pageCount} onPageChange={setPage} onPageSizeChange={setPageSize} />
    </div>}
  </section>;
}
