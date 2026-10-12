import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Download, Eye, Pencil, Plus, RefreshCw, Search, Trash2, Undo2, X } from 'lucide-react';
import type { InventoryData, InventoryDocument, InventoryLine, Product } from '../types/inventory';
import './InventoryPanel.css';

const kinds: Record<string, string> = { opening: '期初库存', purchase: '采购入库', dispatch: '客户出库', customerReturn: '客户退货', supplierReturn: '供应商退货', repair: '维修', scrap: '报废', count: '盘点', reverse: '撤销' };
const statuses: Record<string, string> = { draft: '草稿', confirmed: '已确认', reversed: '已撤销', cancelled: '已取消', sellable: '可售', pending: '待处理', delivered: '已出库', scrapped: '已报废', supplierReturned: '已退供应商' };
const tabs = [['products', '商品'], ['suppliers', '供应商'], ['purchase', '采购入库'], ['dispatch', '客户出库'], ['returns', '退货'], ['stock', '库存'], ['movements', '流水'], ['devices', '设备'], ['manage', '期初与盘点'], ['refunds', '结算'], ['profitLoss', '损益']];
const today = () => new Date().toLocaleDateString('sv-SE');
const money = (value?: number) => value === undefined ? '' : value.toFixed(2);
const blankLine = (): InventoryLine => ({ productId: '', quantity: '1', unitPrice: '0', deviceIds: [], serials: [], sellable: '0', pending: '0' });
const permissionFor = (kind: string) => ({ opening: 'inventoryOpening', count: 'inventoryCount', repair: 'inventoryDisposition', scrap: 'inventoryDisposition' }[kind] || 'inventoryDrafts');
const confirmPermission = (kind: string) => ({ dispatch: 'inventoryDispatch', purchase: 'inventoryReceive', customerReturn: 'inventoryReturns', supplierReturn: 'inventoryReturns' }[kind] || permissionFor(kind));
type ProductDraft = Omit<Partial<Product>, 'purchasePrice' | 'salePrice' | 'warning'> & { purchasePrice?: number | string; salePrice?: number | string; warning?: number | string };
async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, { credentials: 'include', method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '请求失败');
  return result;
}

export function InventoryPanel({ onChanged, onClient, sourceId }: { sourceId?: string; onChanged: () => void; onClient: (clientId: string, docId: string) => void }) {
  const [data, setData] = useState<InventoryData | null>(null);
  const [view, setView] = useState('products');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [product, setProduct] = useState<ProductDraft | null>(null);
  const [supplier, setSupplier] = useState<{ id?: string; name: string; contact: string; phone: string } | null>(null);
  const [draft, setDraft] = useState<Partial<InventoryDocument> | null>(null);
  const [detail, setDetail] = useState<InventoryDocument | null>(null);
  const [refund, setRefund] = useState<{ id?: string; docId?: string; amount: string; date: string; method: string; note: string } | null>(null);
  const [decision, setDecision] = useState<{ document: InventoryDocument; action: 'confirm' | 'reverse' | 'cancel' } | null>(null);
  const [pendingCommand, setPendingCommand] = useState<{ fingerprint: string; operationId: string } | null>(null);
  const pointerStartedOnOverlay = useRef(false);
  const can = (permission: string) => Boolean(data?.permissions.includes(permission));
  const load = useCallback(async () => { try { setData(await request<InventoryData>('/api/inventory')); } catch (cause) { setError((cause as Error).message); } }, []);
  useEffect(() => { void load(); const interval = window.setInterval(() => { void load(); }, 15000); return () => clearInterval(interval); }, [load]);
  useEffect(() => { setPage(1); }, [view, search, status, start, end]);
  useEffect(() => { if (sourceId && data) setDetail(data.documents.find(item => item.id === sourceId) || null); }, [sourceId, Boolean(data)]);
  async function command(type: string, payload: unknown) {
    const fingerprint = JSON.stringify({ type, data: payload });
    const operationId = pendingCommand?.fingerprint === fingerprint ? pendingCommand.operationId : crypto.randomUUID();
    setPendingCommand({ fingerprint, operationId }); setBusy(true); setError('');
    try { const result = await request<{ result: InventoryDocument }>('/api/inventory/commands', { type, data: payload, operationId }); setPendingCommand(null); await load(); onChanged(); return result.result; }
    catch (cause) { setError((cause as Error).message); return null; } finally { setBusy(false); }
  }
  function newDocument(kind: string) { setError(''); setDraft({ kind, date: today(), lines: [blankLine()], mode: 'linked', bucket: kind === 'customerReturn' ? 'pending' : 'sellable', employee: '', note: '', freight: 0, attachments: [] }); }
  function changeLine(index: number, patch: Partial<InventoryLine>) { setDraft(current => current ? { ...current, lines: current.lines?.map((line, i) => i === index ? { ...line, ...patch } : line) } : null); }
  function selectProduct(index: number, id: string) { const item = data?.products.find(row => row.id === id); changeLine(index, { productId: id, unitPrice: String(draft?.kind === 'dispatch' ? item?.salePrice || 0 : item?.purchasePrice || 0), deviceIds: [], serials: [] }); }
  function sourceSelected(id: string) { const source = data?.documents.find(item => item.id === id); setDraft(current => current && source ? { ...current, sourceId: id, clientId: source.clientId, lines: source.lines.map(line => ({ ...blankLine(), productId: line.productId, quantity: String(line.quantity) })) } : current); }
  async function upload(file: File) {
    setBusy(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file); });
      const uploaded = await request<{ attachment: { id: string; name: string; url: string } }>('/api/uploads', { name: file.name, mime: file.type, dataUrl });
      setDraft(current => current ? { ...current, attachments: [...(current.attachments || []), uploaded.attachment] } : current);
    } catch (cause) { setError((cause as Error).message); } finally { setBusy(false); }
  }
  if (!data) return <section className="inventory-page"><p role="status">{error || '正在读取进销存…'}</p><button onClick={() => { void load(); }}><RefreshCw size={16} />重新加载</button></section>;
  const name = (id: string) => data.products.find(item => item.id === id)?.name || id;
  const client = (id?: string) => data.clients.find(item => item.id === id)?.name || id || '';
  const documents = data.documents.filter(item => view === 'returns' ? ['customerReturn', 'supplierReturn'].includes(item.kind) : view === 'manage' ? ['opening', 'count', 'repair', 'scrap'].includes(item.kind) : item.kind === view);
  let columns: string[] = [];
  let rows: { id: string; date?: string; status?: string; cells: (string | number)[]; action?: React.ReactNode }[] = [];
  const icon = (label: string, callback: () => void, graphic: React.ReactNode) => <button type="button" title={label} aria-label={label} disabled={busy} onClick={callback}>{graphic}</button>;
  const docActions = (item: InventoryDocument) => <div className="inventory-actions">
    {icon('详情', () => setDetail(item), <Eye size={16} />)}
    {['draft', 'reversed'].includes(item.status) && can(permissionFor(item.kind)) && icon('编辑', () => setDraft({ ...item, freight: (item.freight || 0) / 100, lines: item.lines.map(line => ({ ...line, sellable: String((line.countedSellable || 0) / 1000), pending: String((line.countedPending || 0) / 1000) })) }), <Pencil size={16} />)}
    {item.status === 'draft' && can(confirmPermission(item.kind)) && icon('确认单据', () => setDecision({ document: item, action: 'confirm' }), <Check size={16} />)}
    {item.status === 'draft' && can(permissionFor(item.kind)) && icon('取消草稿', () => setDecision({ document: item, action: 'cancel' }), <X size={16} />)}
    {item.status === 'confirmed' && ['purchase', 'dispatch'].includes(item.kind) && can('inventoryReverse') && icon('撤销', () => setDecision({ document: item, action: 'reverse' }), <Undo2 size={16} />)}
  </div>;
  if (view === 'products') {
    columns = ['编号', '商品', '规格 / 分类', '单位', '可售', '待处理', '状态', ...(can('inventoryCost') ? ['采购价'] : []), ...(can('inventorySalePrice') ? ['销售价'] : [])];
    rows = data.products.map(item => ({ id: item.id, status: item.enabled ? 'enabled' : 'disabled', cells: [item.code, item.name, `${item.specification} / ${item.category}`, item.unit, data.balances.find(row => row.productId === item.id)?.sellable || 0, data.balances.find(row => row.productId === item.id)?.pending || 0, item.enabled ? '启用' : '停用', ...(can('inventoryCost') ? [money(item.purchasePrice)] : []), ...(can('inventorySalePrice') ? [money(item.salePrice)] : [])], action: can('inventoryProducts') ? icon('编辑商品', () => setProduct(item), <Pencil size={16} />) : undefined }));
  } else if (view === 'suppliers') {
    columns = ['供应商', '联系人', '电话']; rows = data.suppliers.map(item => ({ id: item.id, cells: [item.name, item.contact, item.phone], action: <div className="inventory-actions">{icon('关联采购', () => { setView('purchase'); setSearch(item.name); }, <Eye size={16} />)}{can('costSuppliers') && icon('编辑供应商', () => setSupplier(item), <Pencil size={16} />)}</div> }));
  } else if (view === 'stock') {
    columns = ['商品', '总量', '可售', '待处理', '预警', ...(can('inventoryCost') ? ['平均成本', '库存价值'] : [])];
    rows = data.products.map(item => { const b = data.balances.find(row => row.productId === item.id); return { id: item.id, cells: [item.name, b?.quantity || 0, b?.sellable || 0, b?.pending || 0, (b?.sellable || 0) <= item.warning ? '需补货' : '', ...(can('inventoryCost') ? [money(b?.averageCost || 0), money(b?.value || 0)] : [])] }; });
  } else if (view === 'movements') {
    columns = ['确认时间', '商品', '业务', '单据', '数量变动', '结存', ...(can('inventoryCost') ? ['价值变动'] : [])];
    rows = data.movements.map(item => ({ id: item.id, date: item.createdAt.slice(0, 10), cells: [new Date(item.createdAt).toLocaleString('zh-CN'), name(item.productId), kinds[item.kind] || item.kind, item.documentId.slice(0, 8), item.quantity, item.balance, ...(can('inventoryCost') ? [money(item.value)] : [])], action: icon('来源单据', () => setDetail(data.documents.find(row => row.id === item.documentId) || null), <Eye size={16} />) }));
  } else if (view === 'devices') {
    columns = ['商品', '序列号', 'MAC', '状态']; rows = data.devices.map(item => ({ id: item.id, status: item.state, cells: [name(item.productId), item.serial, item.mac, statuses[item.state] || item.state] }));
  } else if (view === 'profitLoss') {
    columns = ['日期', '业务', '来源单据', '损益']; rows = (data.profitLoss || []).map(item => ({ id: item.id, date: item.date, cells: [item.date, kinds[item.kind] || item.kind, item.documentId.slice(0, 8), money(item.amount)], action: icon('来源单据', () => setDetail(data.documents.find(row => row.id === item.documentId) || null), <Eye size={16} />) }));
  } else if (view === 'refunds') {
    columns = ['客户 / 供应商', '费用 / 退货单据', '净收入 / 应收', '净收款 / 已到账', '欠款', '应退 / 未到账'];
    rows = data.settlements.filter(item => data.documents.some(doc => doc.feeDocId === item.docId)).map(item => ({ id: item.docId, cells: [client(item.clientId), item.docId.slice(0, 18), money(item.revenue), money(item.received), money(item.debt), money(item.refundable)], action: <div className="inventory-actions">{icon('客户费用单', () => onClient(item.clientId, item.docId), <Eye size={16} />)}{item.refundable > 0 && can('inventoryRefund') && icon('登记退款', () => setRefund({ docId: item.docId, amount: String(item.refundable), date: today(), method: '转账', note: '' }), <Plus size={16} />)}</div> }));
    if (can('inventoryCost')) for (const doc of data.documents.filter(item => item.kind === 'supplierReturn' && item.status === 'confirmed')) rows.push({ id: doc.id, cells: [doc.supplierName || '', doc.id.slice(0, 8), money(doc.receivable), money(doc.received), '', money((doc.receivable || 0) - (doc.received || 0))], action: can('inventoryRefund') && (doc.receivable || 0) > (doc.received || 0) ? icon('登记到账', () => setRefund({ id: doc.id, amount: String((doc.receivable || 0) - (doc.received || 0)), date: today(), method: '转账', note: '' }), <Plus size={16} />) : undefined });
  } else {
    columns = ['单号', '业务', '日期', '客户 / 供应商', '商品数量', '状态', ...(can('inventoryCost') ? ['成本'] : [])];
    rows = documents.map(item => ({ id: item.id, date: item.date, status: item.status, cells: [item.id.slice(0, 8), kinds[item.kind], item.date, item.supplierName || client(item.clientId), item.lines.reduce((sum, line) => sum + Number(line.quantity), 0), statuses[item.status], ...(can('inventoryCost') ? [money(item.status === 'confirmed' ? item.lines.reduce((sum, line) => sum + (line.cost || 0), 0) / 100 : undefined)] : [])], action: docActions(item) }));
  }
  const filtered = rows.filter(row => (!search || row.cells.join(' ').toLowerCase().includes(search.toLowerCase()) || row.id.includes(search)) && (!status || row.status === status) && (!start || !row.date || row.date >= start) && (!end || !row.date || row.date <= end)).reverse();
  const pages = Math.max(1, Math.ceil(filtered.length / 20)), currentPage = Math.min(page, pages);
  function exportRows() { const csv = [columns, ...filtered.map(row => row.cells)].map(row => row.map(value => `"${String(value).replace(/^[=+@-]/, "'$&").replaceAll('"', '""')}"`).join(',')).join('\r\n'); const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' })); const anchor = document.createElement('a'); anchor.href = url; anchor.download = `inventory-${view}-${today()}.csv`; anchor.click(); URL.revokeObjectURL(url); }
  const modal = (title: string, close: () => void, content: React.ReactNode) => <div
    className="inventory-overlay"
    onPointerDown={event => { pointerStartedOnOverlay.current = event.target === event.currentTarget; }}
    onPointerCancel={() => { pointerStartedOnOverlay.current = false; }}
    onClick={event => {
      const closeFromOverlay = pointerStartedOnOverlay.current && event.target === event.currentTarget;
      pointerStartedOnOverlay.current = false;
      if (closeFromOverlay && !busy) close();
    }}
  ><section role="dialog" aria-modal="true" aria-label={title} className="inventory-dialog"><header><h3>{title}</h3>{icon('关闭', close, <X size={18} />)}</header>{error && <p className="inventory-error" role="alert">{error}</p>}{content}</section></div>;
  const field = (label: string, content: React.ReactNode) => <label>{label}{React.isValidElement(content) ? React.cloneElement(content as React.ReactElement<{ 'aria-label'?: string }>, { 'aria-label': label }) : content}</label>;
  const options = (values: { id: string; name: string }[]) => <><option value="">请选择</option>{values.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</>;
  return <section className="inventory-page">
    <div className="record-tabs inventory-tabs" role="tablist" aria-label="进销存页面">{tabs.filter(([key]) => key !== 'profitLoss' || can('inventoryCost')).map(([key, label]) => <button key={key} role="tab" aria-selected={view === key} className={view === key ? 'active' : ''} onClick={() => { setView(key); setSearch(''); setStatus(''); }}>{label}</button>)}</div>
    {error && !product && !supplier && !draft && !detail && !refund && !decision && <p className="inventory-error" role="alert">{error}</p>}
    <div className="inventory-toolbar"><label className="search-wrap"><Search size={16} /><input placeholder="搜索" aria-label="搜索进销存" value={search} onChange={e => setSearch(e.target.value)} /></label><select aria-label="状态筛选" value={status} onChange={e => setStatus(e.target.value)}><option value="">全部状态</option>{[...new Set(rows.flatMap(item => item.status ? [item.status] : []))].map(key => <option key={key} value={key}>{statuses[key] || (key === 'enabled' ? '启用' : '停用')}</option>)}</select><input aria-label="开始日期" type="date" value={start} onChange={e => setStart(e.target.value)} /><input aria-label="结束日期" type="date" value={end} onChange={e => setEnd(e.target.value)} />{icon('刷新', () => { void load(); }, <RefreshCw size={16} />)}{can('inventoryExport') && icon('导出', exportRows, <Download size={16} />)}</div>
    <div className="inventory-commands">
      {view === 'products' && can('inventoryProducts') && <button onClick={() => setProduct({ code: '', name: '', unit: '台', precision: 0, enabled: true, serialized: false, purchasePrice: 0, salePrice: 0, warning: 0, category: '', specification: '' })}><Plus size={16} />新增商品</button>}
      {view === 'suppliers' && can('costSuppliers') && <button onClick={() => setSupplier({ name: '', contact: '', phone: '' })}><Plus size={16} />新增供应商</button>}
      {['purchase', 'dispatch'].includes(view) && can('inventoryDrafts') && <button onClick={() => newDocument(view)}><Plus size={16} />{kinds[view]}</button>}
      {view === 'returns' && can('inventoryDrafts') && ['customerReturn', 'supplierReturn'].map(kind => <button key={kind} onClick={() => newDocument(kind)}><Plus size={16} />{kinds[kind]}</button>)}
      {view === 'manage' && ['opening', 'count', 'repair', 'scrap'].filter(kind => can(permissionFor(kind))).map(kind => <button key={kind} onClick={() => newDocument(kind)}><Plus size={16} />{kinds[kind]}</button>)}
    </div>
    <div className="inventory-table-wrap"><table><thead><tr>{columns.map(column => <th key={column}>{column}</th>)}<th>操作</th></tr></thead><tbody>{filtered.slice((currentPage - 1) * 20, currentPage * 20).map(row => <tr key={row.id}>{row.cells.map((cell, i) => <td key={i}>{cell}</td>)}<td>{row.action}</td></tr>)}{!filtered.length && <tr><td colSpan={columns.length + 1} className="inventory-empty">暂无记录</td></tr>}</tbody></table></div>
    <div className="inventory-pagination"><span>共 {filtered.length} 条</span><button aria-label="上一页" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}><ArrowLeft size={16} /></button><span>{currentPage} / {pages}</span><button aria-label="下一页" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}><ArrowRight size={16} /></button></div>
    {product && modal(product.id ? '编辑商品' : '新增商品', () => setProduct(null), <form
      onKeyDown={event => {
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement && !event.nativeEvent.isComposing) event.preventDefault();
      }}
      onSubmit={async event => {
        event.preventDefault();
        if (await command('product.save', product)) setProduct(null);
      }}
    >
      <div className="inventory-fields">
        {[['code', '商品编号'], ['name', '商品名称'], ['specification', '规格'], ['category', '分类'], ['unit', '单位']].map(([key, label]) => <label key={key}>{label}<input required={['code', 'name', 'unit'].includes(key)} value={String(product[key as keyof Product] || '')} onChange={event => setProduct({ ...product, [key]: event.target.value })} /></label>)}
        {field('数量精度', <select value={product.precision} onChange={event => setProduct({ ...product, precision: Number(event.target.value) })}>{[0, 1, 2, 3].map(value => <option key={value} value={value}>{value}</option>)}</select>)}
        {[['purchasePrice', '采购价', 'inventoryCost'], ['salePrice', '销售价', 'inventorySaleEdit'], ['warning', '预警值', 'inventoryProducts']].filter(([, , permission]) => can(permission)).map(([key, label]) => <label key={key}>{label}<input type="number" min="0" step={key === 'warning' ? '0.001' : '0.01'} value={String(product[key as keyof Product] ?? '')} onChange={event => setProduct({ ...product, [key]: event.target.value })} /></label>)}
        <label className="inventory-check"><input type="checkbox" checked={product.serialized || false} onChange={event => setProduct({ ...product, serialized: event.target.checked })} />序列号管理</label>
        <label className="inventory-check"><input type="checkbox" checked={product.enabled !== false} onChange={event => setProduct({ ...product, enabled: event.target.checked })} />启用</label>
      </div>
      <footer><button type="submit" disabled={busy}><Check size={16} />保存</button></footer>
    </form>)}
    {supplier && modal('供应商', () => setSupplier(null), <form onSubmit={async e => { e.preventDefault(); if (await command('supplier.save', supplier)) setSupplier(null); }}><div className="inventory-fields">{[['name', '名称'], ['contact', '联系人'], ['phone', '电话']].map(([key, label]) => <label key={key}>{label}<input required={key === 'name'} value={supplier[key as 'name' | 'contact' | 'phone']} onChange={e => setSupplier({ ...supplier, [key]: e.target.value })} /></label>)}</div><footer><button disabled={busy}><Check size={16} />保存</button></footer></form>)}
    {draft && modal(kinds[draft.kind || ''] || '单据', () => setDraft(null), <form onSubmit={async e => { e.preventDefault(); if (await command('document.save', draft)) setDraft(null); }}><div className="inventory-fields">
      {field('日期', <input required type="date" value={draft.date} onChange={e => setDraft({ ...draft, date: e.target.value })} />)}
      {['purchase', 'supplierReturn'].includes(draft.kind || '') && field('供应商', <select required value={draft.supplierId || ''} onChange={e => setDraft({ ...draft, supplierId: e.target.value })}>{options(data.suppliers)}</select>)}
      {draft.kind === 'dispatch' && <>{field('客户', <select required value={draft.clientId || ''} onChange={e => setDraft({ ...draft, clientId: e.target.value, feeDocId: '' })}>{options(data.clients)}</select>)}{field('出库模式', <select value={draft.mode} onChange={e => setDraft({ ...draft, mode: e.target.value })}><option value="linked">关联费用单据</option>{can('inventorySaleEdit') && can('inventorySalePrice') && <option value="sale">独立商品销售</option>}</select>)}{draft.mode === 'linked' ? field('费用单据', <select required value={draft.feeDocId || ''} onChange={e => setDraft({ ...draft, feeDocId: e.target.value })}>{options(data.fees.filter(item => item.clientId === draft.clientId).map(item => ({ id: item.docId, name: `${item.feeType || '费用'} · ${money(item.fee)} · ${item.docId.slice(0, 8)}` })))}</select>) : field('业务员', <input required value={draft.employee} onChange={e => setDraft({ ...draft, employee: e.target.value })} />)}</>}
      {draft.kind === 'customerReturn' && field('原出库单', <select required value={draft.sourceId || ''} onChange={e => sourceSelected(e.target.value)}>{options(data.documents.filter(item => item.kind === 'dispatch' && item.status === 'confirmed').map(item => ({ id: item.id, name: `${item.date} · ${client(item.clientId)} · ${item.id.slice(0, 8)}` })))}</select>)}
      {['customerReturn', 'scrap'].includes(draft.kind || '') && field('库存状态', <select value={draft.bucket} onChange={e => setDraft({ ...draft, bucket: e.target.value })}><option value="sellable">可售</option><option value="pending">待处理</option></select>)}
      {draft.kind === 'purchase' && can('inventoryCost') && field('运费', <input type="number" min="0" step="0.01" value={draft.freight || 0} onChange={e => setDraft({ ...draft, freight: Number(e.target.value) })} />)}
      {field('备注 / 原因', <input required={['count', 'repair', 'scrap'].includes(draft.kind || '')} value={draft.note} onChange={e => setDraft({ ...draft, note: e.target.value })} />)}
    </div><div className="inventory-lines">{draft.lines?.map((line, index) => {
      const item = data.products.find(row => row.id === line.productId), intake = ['purchase', 'opening'].includes(draft.kind || '');
      const source = data.documents.find(doc => doc.id === draft.sourceId);
      const availableDevices = data.devices.filter(device => device.productId === line.productId && (draft.kind === 'customerReturn' ? device.state === 'delivered' && device.dispatchId === source?.id : device.state === (draft.kind === 'repair' || draft.kind === 'scrap' && draft.bucket === 'pending' ? 'pending' : 'sellable')));
      return <div className="inventory-line" key={index}><div className="inventory-line-fields">{field('商品', <select required value={line.productId} onChange={e => selectProduct(index, e.target.value)}>{options(data.products.filter(row => draft.kind !== 'purchase' || row.enabled).map(row => ({ id: row.id, name: `${row.code} · ${row.name}` })))}</select>)}{draft.kind === 'count' ? <>{field('可售实数', <input required type="number" min="0" step={item?.precision === 0 ? '1' : '0.001'} value={line.sellable} onChange={e => changeLine(index, { sellable: e.target.value })} />)}{field('待处理实数', <input required type="number" min="0" step={item?.precision === 0 ? '1' : '0.001'} value={line.pending} onChange={e => changeLine(index, { pending: e.target.value })} />)}</> : field('数量', <input required type="number" min={item?.precision === 0 ? '1' : '0.001'} step={item?.precision === 0 ? '1' : '0.001'} value={line.quantity} onChange={e => changeLine(index, { quantity: e.target.value })} />)}{(intake || draft.kind === 'supplierReturn' || draft.kind === 'dispatch' && draft.mode === 'sale') && (can('inventoryCost') || draft.mode === 'sale') && field(draft.kind === 'supplierReturn' ? '退货价' : '单价', <input type="number" min="0" step="0.01" value={line.unitPrice || 0} onChange={e => changeLine(index, { unitPrice: e.target.value })} />)}{icon('删除明细', () => setDraft({ ...draft, lines: draft.lines?.filter((_, i) => i !== index) }), <Trash2 size={16} />)}</div>
      {item?.serialized && draft.kind === 'count' && <><div className="inventory-device-options">{data.devices.filter(device => device.productId === line.productId && ['sellable', 'pending'].includes(device.state)).map(device => <label className="inventory-check" key={device.id}><input type="checkbox" checked={line.deviceIds.includes(device.id)} onChange={e => changeLine(index, { deviceIds: e.target.checked ? [...line.deviceIds, device.id] : line.deviceIds.filter(id => id !== device.id) })} />{device.serial} · {device.state === 'pending' ? '待处理' : '可售'}</label>)}</div>{field('盘盈序列号 / MAC', <textarea value={line.serials.map(serial => serial.serial + (serial.mac ? ',' + serial.mac : '')).join('\n')} onChange={e => changeLine(index, { serials: e.target.value.split('\n').filter(Boolean).map(text => { const [serial, mac = ''] = text.split(','); return { serial: serial.trim(), mac: mac.trim() }; }) })} />)}</>}
      {item?.serialized && draft.kind !== 'count' && (intake ? field('序列号 / MAC', <textarea aria-label="设备序列号" placeholder="每行一个序列号，MAC用逗号分隔" value={line.serials.map(serial => serial.serial + (serial.mac ? ',' + serial.mac : '')).join('\n')} onChange={e => changeLine(index, { serials: e.target.value.split('\n').filter(Boolean).map(text => { const [serial, mac = ''] = text.split(','); return { serial: serial.trim(), mac: mac.trim() }; }) })} />) : <div className="inventory-device-options">{availableDevices.map(device => <label className="inventory-check" key={device.id}><input type="checkbox" checked={line.deviceIds.includes(device.id)} onChange={e => changeLine(index, { deviceIds: e.target.checked ? [...line.deviceIds, device.id] : line.deviceIds.filter(id => id !== device.id) })} />{device.serial}</label>)}</div>)}
      </div>;
    })}</div><button type="button" onClick={() => setDraft({ ...draft, lines: [...(draft.lines || []), blankLine()] })}><Plus size={16} />增加明细</button><label className="inventory-upload">附件<input type="file" disabled={busy} onChange={e => { const file = e.target.files?.[0]; if (file) void upload(file); e.target.value = ''; }} /></label><div>{draft.attachments?.map(file => <span key={file.id}>{file.name}{icon('移除附件', () => setDraft({ ...draft, attachments: draft.attachments?.filter(row => row.id !== file.id) }), <X size={14} />)}</span>)}</div><footer><button disabled={busy || !draft.lines?.length}><Check size={16} />保存草稿</button></footer></form>)}
    {detail && modal('单据详情', () => setDetail(null), <><div className="inventory-fields"><p>{kinds[detail.kind]} · {statuses[detail.status]}</p><p>{detail.date} · {detail.supplierName || client(detail.clientId)}</p><p>单号：{detail.id}</p><p>{detail.note}</p></div><div className="inventory-table-wrap"><table><thead><tr><th>商品</th><th>数量</th>{can('inventoryCost') && <th>成本</th>}</tr></thead><tbody>{detail.lines.map((line, i) => <tr key={i}><td>{name(line.productId)}</td><td>{detail.kind === 'count' ? `可售 ${(line.countedSellable || 0) / 1000} / 待处理 ${(line.countedPending || 0) / 1000}` : line.quantity}</td>{can('inventoryCost') && <td>{money(line.cost === undefined ? undefined : line.cost / 100)}</td>}</tr>)}</tbody></table></div>{detail.attachments?.map(file => <p key={file.id}><a href={file.url} target="_blank" rel="noreferrer">{file.name}</a></p>)}{detail.sourceId && <button onClick={() => setDetail(data.documents.find(item => item.id === detail.sourceId) || null)}><Eye size={16} />原出库单</button>}{detail.clientId && detail.feeDocId && <button onClick={() => onClient(detail.clientId!, detail.feeDocId!)}><Eye size={16} />客户费用单</button>}{docActions(detail)}</>)}
    {refund && modal(refund.id ? '登记供应商到账' : '登记客户退款', () => setRefund(null), <form onSubmit={async e => { e.preventDefault(); if (await command(refund.id ? 'supplierRefund.save' : 'refund.save', refund)) setRefund(null); }}><div className="inventory-fields">{field('金额', <input required type="number" min="0.01" step="0.01" value={refund.amount} onChange={e => setRefund({ ...refund, amount: e.target.value })} />)}{field('日期', <input required type="date" value={refund.date} onChange={e => setRefund({ ...refund, date: e.target.value })} />)}{field('方式', <input required value={refund.method} onChange={e => setRefund({ ...refund, method: e.target.value })} />)}{field('备注', <input value={refund.note} onChange={e => setRefund({ ...refund, note: e.target.value })} />)}</div><footer><button disabled={busy}><Check size={16} />登记</button></footer></form>)}
    {decision && modal(decision.action === 'confirm' ? '确认单据' : decision.action === 'reverse' ? '撤销单据' : '取消草稿', () => setDecision(null), <><p>{kinds[decision.document.kind]} · {decision.document.id.slice(0, 8)}</p><footer><button disabled={busy} onClick={async () => { if (await command(`document.${decision.action}`, { id: decision.document.id, version: decision.document.version })) { setDecision(null); setDetail(null); } }}><Check size={16} />确认</button></footer></>)}
  </section>;
}
