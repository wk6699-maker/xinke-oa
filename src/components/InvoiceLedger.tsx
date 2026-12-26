/**
 * 发票台账管理页：按期间和分类展示客户开票与采购收票明细及登记金额，支持登记、更正与作废发票。
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { randomUUID } from '../services/uuid';
import { Ban, Download, Paperclip, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { ToolbarClear } from "./ui";
import RecordFilter from './RecordFilter';
import { DashboardPagination, Modal, ScrollableRecords } from './Common';
import type { InventoryAttachment, InventoryData, InventoryDocument, InventoryLine } from '../types/inventory';
import { invoiceStockTotals, invoiceLineTotals, invoiceProductTotals, invoiceTypes, invoiceRequired } from '../../shared/invoice-ledger.mjs';
import './InvoiceLedger.css';
import { downloadCsv } from '../services/csvExport';
import { InventorySearchPicker } from './PurchaseProductPicker';
import { InvoiceVerificationIssues } from './InvoiceVerificationIssues';
import { AllocatedInvoiceDialog } from './AllocatedInvoiceDialog';
import { LegacyInvoiceCorrectionDialog } from './LegacyInvoiceCorrectionDialog';
import { invoiceCustomerDocuments, invoiceEntrySource } from '../services/invoiceEntrySource';
import { recordNumber } from '../services/recordNumber';
import { customerFeeInvoiceRows } from '../services/customerFeeInvoiceRows';
import { CustomerFeeInvoiceRow } from './CustomerFeeInvoiceRow';
import { CustomerFeeInvoiceRecordsDialog } from './CustomerFeeInvoiceRecordsDialog';
import { supplierCostInvoiceRows } from '../services/supplierCostInvoiceRows';
import { SupplierCostInvoiceRow } from './SupplierCostInvoiceRow';
import { PurchaseInvoiceRecordsDialog, type PurchaseInvoiceRecordSource } from './PurchaseInvoiceRecordsDialog';
import { InvoiceCustomerLink, type OpenInvoiceCustomer } from './InvoiceCustomerLink';
import { businessInvoiceSource, type BusinessInvoiceSource, type InvoiceSourceSelection } from '../services/businessInvoiceSources';
import { useNavigationSnapshot } from '../hooks/useNavigationHistory';
import { clearInvoiceCorrection, readInvoiceCorrection, writeInvoiceCorrection, type InvoiceCorrectionCommand } from '../services/invoiceCorrectionRecovery';

const statuses: Record<string, string> = { unknown: '未确定', included: '含票（历史未分类）', excluded: '不含票', required: '需要发票（历史未分类）', notRequired: '无需发票', ...invoiceTypes };
const today = () => new Date().toLocaleDateString('sv-SE');
const money = (n: number) => Number.isFinite(n) ? n.toFixed(2) : '待核实';
async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, { credentials: 'include', method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || '请求失败'), { status: response.status });
  return data;
}
type Selection = { document: InventoryDocument; line: InventoryLine };

export function InvoiceLedger({ onAddClient, onOpenSource, onOpenClient }: { onAddClient?: (name: string, onCreated: (client: InventoryData['clients'][number]) => void, onClose: () => void) => void; onOpenSource?: (source: BusinessInvoiceSource, clientId?: string) => void; onOpenClient?: OpenInvoiceCustomer }) {
  const [addedClients, setAddedClients] = useState<InventoryData['clients']>([]);
  const [partyAdding, setPartyAdding] = useState(false);
  const [supplier, setSupplier] = useState<{ name: string; contact: string; phone: string } | null>(null);
  const [data, setData] = useState<InventoryData | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pendingCommands = useRef(new Map<string, string>());
  const [userId, setUserId] = useState('');
  const [recoveryError, setRecoveryError] = useState('');
  const [correction, setCorrection] = useState<InvoiceCorrectionCommand>();
  const commandLocked = useRef(false);
  const [tab, setTab] = useState('products');
  const [query, setQuery] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [category, setCategory] = useState('');
  const [standalone, setStandalone] = useState(false);
  const [allocationOpen, setAllocationOpen] = useState(false);
  const [feeSource, setFeeSource] = useState<InvoiceSourceSelection>();
  const [viewFeeSource, setViewFeeSource] = useState<ReturnType<typeof customerFeeInvoiceRows>[number]>();
  const [viewPurchaseSource, setViewPurchaseSource] = useState<PurchaseInvoiceRecordSource>();
  const [editInvoiceId, setEditInvoiceId] = useState('');
  const [legacyEditId, setLegacyEditId] = useState('');
  const [historyInvoiceId, setHistoryInvoiceId] = useState('');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const navigation = useNavigationSnapshot('invoice-ledger', {
    tab: [tab, setTab], query: [query, setQuery], start: [start, setStart], end: [end, setEnd],
    category: [category, setCategory], page: [page, setPage], size: [size, setSize],
  });
  const [selection, setSelection] = useState<Selection | null>(null);
  const [voidId, setVoidId] = useState('');
  const [reason, setReason] = useState('');
  const pendingVoid = useRef<{ key: string; type: string; payload: unknown } | null>(null);
  const blankForm = () => ({ date: today(), number: '', quantity: '', amount: '', note: '', kind: 'purchase', invoiceType: 'vat1General', partyName: '', clientId: '', supplierId: '', productName: '' });
  const [form, setForm] = useState(blankForm);
  const [files, setFiles] = useState<InventoryAttachment[]>([]);
  const load = useCallback(async () => { setData(await request<InventoryData>('/api/inventory')); }, []);
  useEffect(() => { void load().catch(cause => setError((cause as Error).message)); }, [load]);
  useEffect(() => {
    let live = true;
    void request<{ user: { id: string } }>('/api/auth/me').then(({ user }) => {
      if (!live) return;
      setUserId(user.id);
      try { setCorrection(readInvoiceCorrection(sessionStorage, user.id)); }
      catch (cause) { setRecoveryError((cause as Error).message); }
    }).catch(cause => { if (live) setRecoveryError((cause as Error).message); });
    return () => { live = false; };
  }, []);
  useEffect(() => { if (!navigation.restoring) setPage(1); }, [tab, query, start, end, category, navigation.restoring]);
  async function command(type: string, payload: unknown) {
    if (commandLocked.current) return false;
    commandLocked.current = true;
    setBusy(true); setError('');
    const fingerprint = JSON.stringify({ type, data: payload });
    const operationId = pendingCommands.current.get(fingerprint) || randomUUID();
    pendingCommands.current.set(fingerprint, operationId);
    let sending: InvoiceCorrectionCommand | undefined;
    try {
      if (!userId || recoveryError) throw new Error(recoveryError || '请等待登录身份加载完成');
      const saved = readInvoiceCorrection(sessionStorage, userId);
      if (saved && JSON.stringify({ type: saved.type, data: saved.data }) !== fingerprint) throw new Error('尚有未确认发票更正，请先重试原请求');
      if (type === 'invoice.correctLegacy' || type === 'invoice.updateAllocated') {
        sending = saved || { type, data: payload as Record<string, unknown>, operationId };
        if (!saved) writeInvoiceCorrection(sessionStorage, userId, sending);
        setCorrection(sending);
      }
      await request('/api/inventory/commands', sending || { type, data: payload, operationId });
      await load();
      if (sending) { clearInvoiceCorrection(sessionStorage, userId, sending.operationId); setCorrection(undefined); }
      pendingCommands.current.delete(fingerprint);
      return true;
    } catch (cause) {
      if (sending && [400, 409].includes((cause as { status?: number }).status || 0)) {
        try { clearInvoiceCorrection(sessionStorage, userId, sending.operationId); setCorrection(undefined); }
        catch (storageError) { setRecoveryError((storageError as Error).message); }
      }
      setError((cause as Error).message); await load().catch(() => {}); return false;
    } finally { commandLocked.current = false; setBusy(false); }
  }
  async function uploadFiles(input: FileList): Promise<InventoryAttachment[]> {
    const attachments: InventoryAttachment[] = [];
    for (const file of Array.from(input)) {
      const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('文件读取失败')); reader.readAsDataURL(file); });
      const result = await request<{ attachment: InventoryAttachment }>('/api/uploads', { name: file.name, mime: file.type, dataUrl });
      attachments.push(result.attachment);
    }
    return attachments;
  }
  async function upload(input: FileList | null) {
    if (!input) return;
    setBusy(true); setError('');
    try {
      const attachments = await uploadFiles(input);
      setFiles(current => [...current, ...attachments]);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  if (!data) return <section className="invoice-ledger"><p role="status">{error || '加载中…'}</p></section>;
  if (!data.permissions.includes('invoiceLedgerView')) return <p role="status">无权查看发票台账管理</p>;
  const canCreate = data.permissions.includes('invoiceLedgerCreate');
  const canDeleteVoided = data.permissions.includes('invoiceLedgerDelete');
  const entries = data.invoiceEntries || [];
  const historyKind = tab === 'purchaseHistory' ? 'purchase' : tab === 'dispatchHistory' ? 'dispatch' : '';
  const isHistory = Boolean(historyKind);
  const product = (id: string) => data.products.find(item => item.id === id);
  const matches = (values: unknown[]) => values.join(' ').toLowerCase().includes(query.trim().toLowerCase());
  const sourceNotes = (sourceType: string, documentId: string, sourceId: string, productId?: string) => entries.filter(entry => entry.documentId === documentId && (entry.sourceType === sourceType && entry.sourceId === sourceId || productId && !entry.sourceType && (entry.lineId === sourceId || !entry.lineId && entry.productId === productId))).map(entry => entry.note).join(' ');
  const inDate = (date: string) => (!start || date >= start) && (!end || date <= end);
  const categoryMatches = (kind: string, type?: string) => !category || (['purchase', 'dispatch'].includes(category) ? kind === category : type === category);
  const entryType = (entry: typeof entries[number]) => entry.invoiceType || data.documents.find(doc => doc.id === entry.documentId)?.lines.find(line => line.productId === entry.productId)?.invoiceStatus;
  const documents = data.documents.filter(doc => doc.status === 'confirmed' && ['purchase', 'dispatch'].includes(doc.kind));
const rows = documents.filter(doc => ((tab === 'purchase' && doc.kind === 'purchase') || (tab === 'dispatch' && doc.kind === 'dispatch' && doc.mode === 'sale')) && inDate(doc.date)).flatMap(document => document.lines.map(line => ({ document, line }))).filter(({ document: doc, line }) => invoiceRequired(line.invoiceStatus) && categoryMatches(doc.kind, line.invoiceStatus) && matches([doc.note, sourceNotes(doc.kind === 'purchase' ? 'purchaseLine' : 'dispatchLine', doc.id, line.id || '', line.productId), doc.id, doc.feeDocId, doc.supplierName, data.clients.find(c => c.id === doc.clientId)?.company, product(line.productId)?.name, product(line.productId)?.specification]));
  const feeRows = tab === 'dispatch' ? customerFeeInvoiceRows(data).filter(source => inDate(source.date || '') && categoryMatches('dispatch', source.invoiceType) && matches([sourceNotes(source.sourceType, source.documentId, source.sourceId), source.documentId, source.sourceId, source.label, data.clients.find(client => client.id === source.partyId)?.company])) : [];
  const costRows = tab === 'purchase' ? supplierCostInvoiceRows(data).filter(source => inDate(source.date || '') && categoryMatches('purchase', source.invoiceType) && matches([sourceNotes(source.sourceType, source.documentId, source.sourceId), source.documentId, source.recordNumber, source.sourceId, source.label, data.suppliers.find(supplier => supplier.id === source.partyId)?.name])) : [];
  const documentRows: (Selection | ReturnType<typeof customerFeeInvoiceRows>[number])[] = [...costRows, ...feeRows, ...rows];
  const filteredEntries = entries.filter(entry => (!historyKind || entry.kind === historyKind) && inDate(entry.date) && categoryMatches(entry.kind, entryType(entry)) && matches([entry.note, entry.id, entry.documentId, entry.feeDocId, entry.number, entry.partyName, entry.productName, data.documents.find(doc => doc.id === entry.documentId)?.supplierName, data.clients.find(c => c.id === entry.clientId)?.company, product(entry.productId)?.name, product(entry.productId)?.specification]));
  const scopedDocuments = documents.filter(doc => inDate(doc.date)).map(doc => ({ ...doc, lines: doc.lines.filter(line => categoryMatches(doc.kind, line.invoiceStatus)) }));
  const products = data.products.filter(item => matches([item.name, item.specification, item.code, ...entries.filter(entry => entry.productId === item.id).map(entry => entry.note)]) && (!(category || start || end) || scopedDocuments.some(doc => doc.lines.some(line => line.productId === item.id))));
  const stockTotals = invoiceStockTotals({ ...data, documents: scopedDocuments, invoiceEntries: entries.filter(entry => inDate(entry.date) && categoryMatches(entry.kind, entryType(entry))) }, products);
  const stockLabel = (key: 'remaining' | 'available') => stockTotals.map(total => `${total[key]} ${total.unit}`).join(' / ') || '0';
  const validEntries = filteredEntries.filter(entry => !entry.voidedAt && (!['purchase', 'dispatch'].includes(tab) || entry.kind === tab));
  const validInvoiceCount = new Set(validEntries.map(entry => entry.registryInvoiceId || entry.id)).size;
  const sumAmount = (kind: string) => validEntries.filter(entry => entry.kind === kind).reduce((sum, entry) => sum + Math.round(entry.amount * 100), 0) / 100;
  const count = tab === 'products' ? products.length : isHistory ? filteredEntries.length : documentRows.length;
  const pages = Math.max(1, Math.ceil(count / size));
  const current = Math.min(page, pages);
  const slice = <T,>(items: T[]) => items.slice((current - 1) * size, current * size);
  const exportLedger = () => {
    if (tab === 'products') {
      const header = ['商品名称', '型号', '单位', '实物库存', '已收票数量', '已开票数量', '待开票数量', '发票剩余数量', '未占用数量'];
      const body = slice(products).map(item => {
        const total = invoiceProductTotals({ ...data, documents: scopedDocuments, invoiceEntries: entries.filter(entry => inDate(entry.date) && categoryMatches(entry.kind, entryType(entry))) }, item.id);
        return [item.name, item.specification || '-', item.unit, String(data.balances.find(balance => balance.productId === item.id)?.quantity || 0), String(total.received), String(total.issued), String(total.pending), String(total.remaining), String(total.available)];
      });
      downloadCsv([header, ...body], '发票台账-商品余量.csv');
      return;
    }
    if (isHistory) {
      const header = ['日期', '类型', '票种', '往来单位', ...(tab === 'dispatchHistory' ? ['客户费用单据', '商品出库单据'] : ['单据']), '商品 / 型号', '发票号码', '数量', '金额', '备注', '操作员', '状态'];
      const body = slice([...filteredEntries].reverse()).map(entry => {
        const related = invoiceCustomerDocuments(data, entry);
        return [
          entry.date,
          entry.kind === 'purchase' ? '采购收票' : '客户开票',
          statuses[entryType(entry) || 'unknown'] || '-',
          entry.partyName || documents.find(doc => doc.id === entry.documentId)?.supplierName || data.clients.find(client => client.id === entry.clientId)?.company || '-',
          ...(tab === 'dispatchHistory' ? [related.feeDocumentId || '-', related.dispatchNumber || '-'] : [entry.documentId]),
          `${entry.productName || product(entry.productId)?.name || '-'} / ${product(entry.productId)?.specification || '-'}`,
          entry.number,
          String(entry.quantity ?? '-'),
          money(entry.amount),
          entry.note || '-',
          data.operators?.find(user => user.id === entry.createdBy)?.name || entry.createdBy,
          entry.voidedAt ? '已作废' : '有效',
        ];
      });
      downloadCsv([header, ...body], '发票台账-开票记录.csv');
      return;
    }
    const header = ['单据', '日期', '上下游', '商品名称', '型号', '单据数量', '发票状态', '已登记数量', '待登记数量', '已收票金额'];
    const body = slice(documentRows).map(row => {
      if (!('document' in row) || !row.document || !('line' in row) || !row.line) return ['-', '-', '-', '-', '-', '-', '-', '-', '-', '-'];
      const document_ = row.document;
      const line = row.line;
      return [recordNumber(document_), document_.date, document_.kind === 'purchase' ? document_.supplierName || '-' : '-', line.productName || product(line.productId)?.name || '-', product(line.productId)?.specification || '-', String(line.quantity), '-', '-', '-', '-'];
    });
    downloadCsv([header, ...body], '发票台账.csv');
  };
  const open = (row?: Selection) => {
    if (row) {
      const source = businessInvoiceSource(data, { sourceType: row.document.kind === 'purchase' ? 'purchaseLine' : 'dispatchLine', sourceId: row.line.id || '', documentId: row.document.id });
      if (!source) { setError('该业务暂不支持登记，请检查单据状态、往来单位及发票要求'); return; }
      setFeeSource(source);
      setError('');
      setAllocationOpen(true);
      return;
    }
    setSelection(null); setStandalone(true); setForm({ ...blankForm(), kind: (tab === 'dispatch' || tab === 'dispatchHistory') ? 'dispatch' : 'purchase' }); setFiles([]); setError('');
  };
  const save = async (event: FormEvent) => { event.preventDefault(); if (standalone && !(form.kind === 'dispatch' ? form.clientId : form.supplierId)) { setError('请选择已有的客户或上下游，或先新增'); return; } if (await command('invoice.add', { documentId: selection?.document.id, productId: selection?.line.productId, lineId: selection?.line.id, version: selection?.document.version, ...form, standalone, attachments: files })) { setSelection(null); setStandalone(false); if (standalone) setTab(form.kind === 'dispatch' ? 'dispatchHistory' : 'purchaseHistory'); } };
  const attachmentLinks = (attachments: InventoryAttachment[] = []) => attachments.map(file => <a key={file.id} href={file.url} target="_blank" rel="noreferrer" title={file.name} aria-label={file.name}><Paperclip size={16} /></a>);
  const deleteVoidedInvoice = async (invoiceId: string) => {
    const entry = (data.invoiceEntries || []).find(item => item.registryInvoiceId === invoiceId && item.voidedAt);
    if (!entry) { setError('未找到该发票对应的已作废登记记录，请刷新后重试'); return false; }
    return command('invoice.deleteVoided', { entryId: entry.id, registryInvoiceId: invoiceId, registryVersion: data.invoiceRegistryVersion });
  };
  const deleteInvoice = async (invoiceId: string) => command('invoice.deleteAllocated', { invoiceId, registryVersion: data.invoiceRegistryVersion });
  const customerHistoryCells = (entry: typeof entries[number]) => {
    const { feeDocumentId, dispatchNumber, clientId } = invoiceCustomerDocuments(data, entry);
    const source = invoiceEntrySource(data, entry);
    return <><td className="invoice-fee-document"><InvoiceCustomerLink clientId={clientId} documentId={feeDocumentId} label={feeDocumentId} onOpen={onOpenClient} /></td><td className="invoice-document-id">{dispatchNumber !== '-' && source?.sourceType === 'dispatchLine' && onOpenSource ? <button type="button" className="invoice-customer-link" aria-label={`查看商品出库单据 ${dispatchNumber}`} onClick={() => onOpenSource(source, clientId)}>{dispatchNumber}</button> : dispatchNumber}</td></>;
  };
  const sourceLink = (entry: typeof entries[number]) => {
    const source = invoiceEntrySource(data, entry);
    if (entry.standalone) return '独立登记';
    const document = data.documents.find(item => item.id === entry.documentId);
    const number = document ? recordNumber(document) : entry.documentId;
    const label = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(number || '') ? '历史单据（来源待核实）' : number || '-';
    return source && onOpenSource ? <button type="button" className="invoice-customer-link" aria-label={`查看发票业务来源 ${entry.id}`} onClick={() => onOpenSource(source, entry.clientId)}>{label}</button> : label;
  };
  const saveSupplier = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const result = await request<{ result: InventoryData['suppliers'][number] }>('/api/inventory/commands', { type: 'supplier.save', data: supplier, operationId: randomUUID() });
      await load();
      setForm(current => ({ ...current, supplierId: result.result.id, partyName: result.result.name }));
      setSupplier(null);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  };
  return <section className="invoice-ledger inventory-page">
    {historyInvoiceId && <Modal title="发票变更记录" onClose={() => setHistoryInvoiceId('')}><div className="invoice-form">
      {(data.invoiceHistory || []).filter(event => event.snapshot.invoice.id === historyInvoiceId).map(event => <section key={event.id}>
        <h4>{['invoice.updateAllocated', 'invoice.correctLegacy'].includes(event.type) ? '更正登记' : ['invoice.voidAllocated', 'invoice.void'].includes(event.type) ? '作废登记' : '初次登记'}</h4>
        <p>{event.createdAt} · {data.operators?.find(user => user.id === event.actorId)?.name || event.actorId}</p>
        {event.reason && <p>原因：{event.reason}</p>}
        {[...(event.before ? [{ label: '更正前', value: event.before }] : []), { label: '登记结果', value: event.snapshot }].map(snapshot => <div key={snapshot.label}>
          <strong>{snapshot.label}</strong><p>{snapshot.value.invoice.number} · {money(snapshot.value.invoice.amountMinor / 100)} · {snapshot.value.invoice.date} · {snapshot.value.invoice.status === 'voided' ? '已作废' : '有效'}</p>
          <p>{snapshot.value.invoice.note}</p><div>{attachmentLinks(snapshot.value.invoice.attachments)}</div>
          <ul>{snapshot.value.allocations?.map(allocation => <li key={allocation.id}>{allocation.documentId} / {allocation.sourceId}：{money(allocation.amountMinor / 100)}</li>)}</ul>
        </div>)}
      </section>)}
      {!(data.invoiceHistory || []).some(event => event.snapshot.invoice.id === historyInvoiceId) && <p role="status">暂无可查看的变更记录</p>}
    </div></Modal>}
    {viewFeeSource && <CustomerFeeInvoiceRecordsDialog source={viewFeeSource} data={data} onClose={() => setViewFeeSource(undefined)} canEditInvoice={data.permissions.includes('invoiceLedgerEdit')} canDeleteInvoice={data.permissions.includes('invoiceLedgerVoid') && canDeleteVoided} canDeleteVoided={canDeleteVoided} onEditInvoice={invoiceId => { setViewFeeSource(undefined); setEditInvoiceId(invoiceId); }} onDeleteInvoice={deleteInvoice} onDeleteVoided={deleteVoidedInvoice} />}
    {viewPurchaseSource && <PurchaseInvoiceRecordsDialog source={viewPurchaseSource} data={data} onClose={() => setViewPurchaseSource(undefined)} />}
    {allocationOpen && <AllocatedInvoiceDialog data={data} initialSource={feeSource} initialDirection={tab === 'dispatch' || tab === 'dispatchHistory' ? 'customer' : 'purchase'} busy={busy} error={error} onClose={() => { setAllocationOpen(false); setFeeSource(undefined); }} onSave={payload => command('invoice.allocate', payload)} onUpload={uploadFiles} onEditInvoice={id => { setAllocationOpen(false); setFeeSource(undefined); setEditInvoiceId(id); }} onDeleteInvoice={deleteInvoice} onDeleteVoided={deleteVoidedInvoice} />}
    {legacyEditId && entries.find(entry => entry.id === legacyEditId) && <LegacyInvoiceCorrectionDialog key={legacyEditId} entry={entries.find(entry => entry.id === legacyEditId)!} data={data} busy={busy} error={error} onClose={() => setLegacyEditId('')} onSave={payload => command('invoice.correctLegacy', payload)} onUpload={uploadFiles} />}
    {editInvoiceId && <AllocatedInvoiceDialog key={editInvoiceId} data={data} editInvoiceId={editInvoiceId} busy={busy} error={error} onClose={() => setEditInvoiceId('')} onSave={payload => command('invoice.updateAllocated', payload)} onUpload={uploadFiles} onRegister={() => { setEditInvoiceId(''); setAllocationOpen(true); }} onEditInvoice={id => { setAllocationOpen(false); setFeeSource(undefined); setEditInvoiceId(id); }} onDeleteInvoice={deleteInvoice} onDeleteVoided={deleteVoidedInvoice} />}
    {supplier && <Modal title="添加上下游" onClose={() => { if (!busy) setSupplier(null); }}><form className="invoice-form" onSubmit={saveSupplier}>{([['name', '名称'], ['contact', '联系人'], ['phone', '电话']] as const).map(([key, label]) => <label key={key}>{label}<input required={key === 'name'} value={supplier[key]} onChange={event => setSupplier({ ...supplier, [key]: event.target.value })} /></label>)}{error && <p role="alert">{error}</p>}<footer><button disabled={busy}>保存</button></footer></form></Modal>}
    <section className="financial-record-panel"><div className="supplier-accounting-header"><h3>发票台账管理</h3><RecordFilter centered title="筛选统计时间" open={filterOpen} onOpenChange={setFilterOpen}><label>开始日期<input aria-label="开始日期" type="date" value={start} max={end || undefined} onChange={e => setStart(e.target.value)} /></label><label>结束日期<input aria-label="结束日期" type="date" value={end} min={start || undefined} onChange={e => setEnd(e.target.value)} /></label></RecordFilter><div className="search-wrap"><Search size={16} /><input aria-label="搜索发票台账管理" placeholder="商品、型号、单位、单号、发票号码、备注" value={query} onChange={e => setQuery(e.target.value)} /></div><select aria-label="发票分类" value={category} onChange={e => setCategory(e.target.value)}><option value="">全部发票分类</option><option value="dispatch">客户开票</option><option value="purchase">采购收票</option>{Object.entries(invoiceTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>{(query || start || end || category) && <ToolbarClear filtered={true} onClear={() => { setQuery(''); setStart(''); setEnd(''); setCategory('');  setFilterOpen(false); }} />}<button type="button" className="secondary-btn" aria-label="导出发票台账" onClick={exportLedger} disabled={!count}><Download size={15} />导出</button>{canCreate && <button type="button" className="primary-btn" onClick={() => open()}><Plus size={14} />独立登记发票</button>}{canCreate && <button type="button" className="secondary-btn" disabled={busy} onClick={() => { setError(''); setAllocationOpen(true); }}><Plus size={14} />多业务登记发票</button>}</div>
    <div className="invoice-statistics" aria-label="发票统计"><div><span>采购收票金额</span><strong>{money(sumAmount("purchase"))}</strong></div><div><span>独立登记金额</span><strong>{money(validEntries.filter(entry => entry.standalone).reduce((sum, entry) => sum + Math.round(entry.amount * 100), 0) / 100)}</strong></div><div><span>客户开票金额</span><strong>{money(sumAmount("dispatch"))}</strong></div><div><span>有效登记笔数</span><strong>{validInvoiceCount}</strong></div><div title="商品已收票数量减已开票数量，不包含独立登记"><span>库存剩余发票数量</span><strong>{stockLabel("remaining")}</strong></div><div title="库存剩余发票数量减待开票数量，不包含独立登记"><span>库存可用发票数量</span><strong>{stockLabel("available")}</strong></div></div>
    <div className="invoice-tabs" role="tablist" aria-label="发票台账管理分类">{[['products', '商品余量'], ['purchase', '采购收票'], ['dispatch', '客户开票'], ['purchaseHistory', '采购收票记录'], ['dispatchHistory', '客户开票记录']].map(([key, label]) => <button key={key} role="tab" aria-selected={tab === key} onClick={() => { setTab(key); }}>{label}</button>)}</div>
    <InvoiceVerificationIssues model={data.invoiceModel} entries={entries} onLocate={entry => { setTab(entry.kind === 'purchase' ? 'purchaseHistory' : 'dispatchHistory'); setQuery(entry.number || entry.id); setStart(''); setEnd(''); setCategory('');  setPage(1); }} />
    {recoveryError && <p role="alert" className="inventory-error">{recoveryError}</p>}
    {correction && <div role="status" className="inventory-error">发票 {String(correction.data.number)} 的更正结果待确认。<button disabled={busy || !!recoveryError} onClick={() => { void command(correction.type, correction.data).then(saved => { if (saved) { setEditInvoiceId(''); setLegacyEditId(''); } }); }}>重试原更正请求</button></div>}
    {error && <p role="alert" className="inventory-error">{error}</p>}
    <ScrollableRecords className="inventory-table-wrap"><table className={tab === 'purchase' || tab === 'dispatch' ? 'invoice-document-table' : undefined}><thead><tr>{(tab === 'products' ? ['商品名称', '型号', '单位', '实物库存', '已收票数量', '已开票数量', '待开票数量', '发票剩余数量', '未占用数量'] : isHistory ? ['日期', '类型 / 票种', '往来单位', ...(tab === 'dispatchHistory' ? ['客户费用单据', '商品出库单据'] : ['单据']), '商品 / 型号', '发票号码', '数量', '金额', '附件', '备注', '操作员', '状态', '操作'] : [tab === 'purchase' ? '单据' : '客户费用单据', '日期', tab === 'purchase' ? '上下游' : '客户', ...(tab === 'purchase' ? [] : ['商品出库单据']), '商品名称', '型号', '单据数量', '发票状态', '已登记数量', '待登记数量', tab === 'purchase' ? '已收票金额' : '已开票金额', '操作']).map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>
{tab === 'products' ? slice(products).map(item => { const t = invoiceProductTotals({ ...data, documents: scopedDocuments, invoiceEntries: entries.filter(entry => inDate(entry.date) && categoryMatches(entry.kind, entryType(entry))) }, item.id); return <tr key={item.id}><td>{item.name}</td><td>{item.specification || '-'}</td><td>{item.unit}</td><td>{data.balances.find(b => b.productId === item.id)?.quantity || 0}</td><td>{t.received}</td><td>{t.issued}</td><td>{t.pending}</td><td className={t.remaining < 0 ? 'invoice-warning' : ''}>{t.remaining}</td><td className={t.available < 0 ? 'invoice-warning' : ''}>{t.available}</td></tr>; }) : isHistory ? slice([...filteredEntries].reverse()).map(entry => <tr key={entry.id}><td>{entry.date}</td><td>{entry.kind === 'purchase' ? '采购收票' : '客户开票'}<small>{statuses[entryType(entry) || 'unknown']}</small></td><td>{entry.partyName || documents.find(doc => doc.id === entry.documentId)?.supplierName || data.clients.find(c => c.id === entry.clientId)?.company || '-'}</td>{tab === 'dispatchHistory' ? customerHistoryCells(entry) : <><td className="invoice-document-id" title={entry.documentId}>{sourceLink(entry)}</td></>}<td>{entry.productName || product(entry.productId)?.name || '-'} / {product(entry.productId)?.specification || '-'}</td><td>{entry.number}</td><td>{entry.quantity ?? '-'}</td><td>{money(entry.amount)}</td><td>{attachmentLinks(entry.attachments)}</td><td>{entry.note || '-'}{entry.voidedAt && <div>作废：{entry.voidReason}</div>}</td><td>{data.operators?.find(user => user.id === entry.createdBy)?.name || entry.createdBy}</td><td>{entry.voidedAt ? '已作废' : '有效'}</td><td>{data.permissions.includes('invoiceLedgerEdit') && !entry.voidedAt && <button type="button" className="icon-btn invoice-history-action" aria-label="修改" title="修改" disabled={busy} onClick={() => { setError(''); if (entry.registryInvoiceId) setEditInvoiceId(entry.registryInvoiceId); else setLegacyEditId(entry.id); }}><Pencil size={16} /></button>}{data.permissions.includes('invoiceLedgerVoid') && !entry.voidedAt && <button type="button" className="icon-btn invoice-history-action" aria-label="作废" title="作废" disabled={busy} onClick={() => { setError(''); setReason(''); setVoidId(entry.id); }}><Ban size={16} /></button>}{canDeleteVoided && entry.voidedAt && <button type="button" className="icon-btn invoice-history-action" aria-label="删除" title="删除" disabled={busy} onClick={() => { if (window.confirm(`确定删除已作废的发票记录“${entry.number}”吗？该操作不可撤销。`)) void command('invoice.deleteVoided', { entryId: entry.id, registryInvoiceId: entry.registryInvoiceId, registryVersion: data.invoiceRegistryVersion }); }}><Trash2 size={16} /></button>}</td></tr>) : slice(documentRows).map(row => { if ('sourceType' in row && row.sourceType === 'cost') return <SupplierCostInvoiceRow key={`cost-${row.sourceId}`} source={row} data={data} busy={busy} onOpenSource={onOpenSource} onView={source => { setError(''); setViewPurchaseSource({ sourceType: 'cost', sourceId: source.sourceId, documentId: source.documentId, partyId: source.partyId, expectedMinor: source.expectedMinor, registeredMinor: source.registeredMinor, remainingMinor: source.remainingMinor, label: source.label, recordNumber: source.recordNumber, invoiceType: source.invoiceType }); }} onRegister={source => { setFeeSource(source); setError(''); setAllocationOpen(true); }} />; if ('sourceType' in row) return <CustomerFeeInvoiceRow key={`fee-${row.sourceId}`} source={row} data={data} busy={busy} onOpenClient={onOpenClient} onView={source => { setError(''); setViewFeeSource(source); }} onRegister={source => { setFeeSource(source); setError(''); setAllocationOpen(true); }} />; const { document: doc, line } = row; const t = invoiceLineTotals(entries, doc.id, line.productId, line.id, doc.lines.filter(item => item.productId === line.productId).length === 1); const status = line.invoiceStatus || 'unknown'; const required = invoiceRequired(status); return <tr key={`${doc.id}-${line.id || line.productId}`} className={doc.kind === 'dispatch' && doc.mode === 'linked' && doc.feeDocId ? 'invoice-ledger-child' : undefined} data-invoice-parent={doc.kind === 'dispatch' && doc.mode === 'linked' ? doc.feeDocId : undefined}>{doc.kind === 'dispatch' ? <td className="invoice-fee-document"><InvoiceCustomerLink clientId={doc.kind === 'dispatch' ? doc.clientId : undefined} documentId={doc.feeDocId} label={doc.feeDocId} onOpen={onOpenClient} /></td> : <td className="invoice-document-id" title={doc.id}>{doc.id}</td>}<td>{doc.date}</td><td>{doc.kind === 'dispatch' ? <InvoiceCustomerLink clientId={doc.clientId} label={data.clients.find(c => c.id === doc.clientId)?.company} onOpen={onOpenClient} /> : doc.supplierName || '-'}</td>{doc.kind === 'dispatch' && <td className="invoice-document-id" title={doc.id}>{doc.id}</td>}<td>{product(line.productId)?.name?.trim() || '-'}</td><td>{product(line.productId)?.specification || '-'}</td><td>{line.quantity}</td><td><span aria-label={`${doc.kind === 'purchase' ? '采购发票状态' : '客户发票状态'} ${doc.id} ${line.id || line.productId}`}>{status === 'unknown' ? '请选择' : statuses[status] || '请选择'}</span></td><td>{t.quantity / 1000}</td><td>{required ? Number(line.quantity) - t.quantity / 1000 : '-'}</td><td>{money(t.amount / 100)}</td><td>{tab === 'purchase' ? <><button type="button" disabled={busy} onClick={() => { setError(''); setViewPurchaseSource({ sourceType: 'purchaseLine', sourceId: line.id || '', documentId: doc.id, partyId: doc.supplierId || '', expectedMinor: line.amount || 0, registeredMinor: t.amount, remainingMinor: Math.max(0, (line.amount || 0) - t.amount), label: [product(line.productId)?.name, product(line.productId)?.specification].filter(Boolean).join(' · ') || line.productName || '', invoiceType: line.invoiceStatus }); }}>查看</button>{canCreate && <button type="button" disabled={busy} onClick={() => open(row)}><Plus size={14} />登记</button>}</> : canCreate && required && t.quantity < Math.round(Number(line.quantity) * 1000) && <button disabled={busy} onClick={() => open(row)}>登记开票</button>}</td></tr>; })}
      {!count && <tr><td colSpan={tab === 'products' ? 9 : isHistory ? (tab === 'purchaseHistory' ? 13 : 14) : tab === 'purchase' ? 11 : 12}>暂无记录</td></tr>}
    </tbody></table></ScrollableRecords>
    <DashboardPagination total={count} page={current} pageSize={size} pageCount={pages} onPageChange={setPage} onPageSizeChange={setSize} />
    {(selection || standalone) && !partyAdding && !supplier && <Modal title={(selection?.document.kind || form.kind) === 'purchase' ? '登记收票' : '登记开票'} onClose={() => { if (!busy) { setSelection(null); setStandalone(false); } }}><form className="invoice-form" onSubmit={save}><p>{selection ? [selection.document.id, product(selection.line.productId)?.name, product(selection.line.productId)?.specification].filter(Boolean).join(' · ') : '独立登记发票'}</p><div className="invoice-form-grid">{standalone && <><label>登记类型<select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value, partyName: "", clientId: "", supplierId: "" })}><option value="purchase">采购收票</option><option value="dispatch">客户开票</option></select></label><label>发票票种<select value={form.invoiceType} onChange={e => setForm({ ...form, invoiceType: e.target.value })}>{Object.entries(invoiceTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><label>{form.kind === 'purchase' ? '上下游名称' : '客户名称'}<InventorySearchPicker key={form.kind} name={form.kind === "dispatch" ? "客户名称" : "上下游名称"} placeholder="请输入名称搜索" options={form.kind === "dispatch" ? [...data.clients, ...addedClients.filter(client => !data.clients.some(item => item.id === client.id))].map(client => ({ id: client.id, name: client.company || client.id })) : data.suppliers.map(item => ({ id: item.id, name: item.name }))} value={form.kind === "dispatch" ? form.clientId : form.supplierId} onChange={id => setForm(current => ({ ...current, clientId: current.kind === "dispatch" ? id : "", supplierId: current.kind === "purchase" ? id : "", partyName: current.kind === "dispatch" ? [...data.clients, ...addedClients].find(item => item.id === id)?.company || "" : data.suppliers.find(item => item.id === id)?.name || "" }))} onAdd={form.kind === "dispatch" ? onAddClient ? name => { setPartyAdding(true); onAddClient(name, client => { setAddedClients(current => [...current.filter(item => item.id !== client.id), client]); setForm(current => ({ ...current, clientId: client.id, partyName: client.company })); setPartyAdding(false); }, () => setPartyAdding(false)); } : undefined : data.permissions.includes("inventorySupplierManage") ? name => setSupplier({ name, contact: "", phone: "" }) : undefined} /></label></>}{([['date', '发票日期', 'date'], ['number', '发票号码', 'text'], ['quantity', '登记商品数量', 'number'], ['amount', '发票金额', 'number']] as const).filter(([key]) => !standalone || key !== 'quantity').map(([key, label, type]) => <label key={key}>{label}{standalone && key === 'quantity' ? '（选填）' : ''}<input required={!(standalone && key === 'quantity')} type={type} min={type === 'number' ? '0' : undefined} step={key === 'amount' ? '0.01' : key === 'quantity' ? standalone ? 0.001 : 10 ** -(product(selection?.line.productId || '')?.precision || 0) : undefined} value={form[key]} onChange={e => setForm({ ...form, [key]: e.target.value })} /></label>)}</div><label>备注（必填）<input required placeholder="请输入发票信息或开具公司名称" value={form.note} maxLength={500} onChange={e => setForm({ ...form, note: e.target.value })} /></label><label className="invoice-upload"><Paperclip size={16} />添加附件<input disabled={busy} type="file" multiple onChange={e => { void upload(e.target.files); e.target.value = ''; }} /></label><div className="invoice-files">{files.map(file => <span key={file.id}><a href={file.url} target="_blank" rel="noreferrer">{file.name}</a><button type="button" className="icon-btn" aria-label={`移除${file.name}`} onClick={() => setFiles(files.filter(f => f.id !== file.id))}><X size={14} /></button></span>)}</div>{error && <p role="alert">{error}</p>}<footer><button disabled={busy}>{busy ? '处理中…' : '保存登记'}</button></footer></form></Modal>}
    {voidId && <Modal title={entries.find(item => item.id === voidId)?.registryInvoiceId ? '作废整张发票及所有分配' : '作废发票登记'} onClose={() => { if (!busy) { pendingVoid.current = null; setVoidId(''); } }}><form className="invoice-form" onSubmit={async e => {
      e.preventDefault();
      const entry = entries.find(item => item.id === voidId);
      if (!entry) return;
      const key = JSON.stringify([voidId, reason]);
      if (pendingVoid.current?.key !== key) {
        const doc = documents.find(item => item.id === entry.documentId);
        pendingVoid.current = { key, type: entry.registryInvoiceId ? 'invoice.voidAllocated' : 'invoice.void', payload: entry.registryInvoiceId ? { invoiceId: entry.registryInvoiceId, registryVersion: data.invoiceRegistryVersion, reason } : { entryId: voidId, version: doc?.version, reason } };
      }
      const pending = pendingVoid.current;
      if (await command(pending.type, pending.payload)) { pendingVoid.current = null; setVoidId(''); }
    }}><label>作废原因<input required maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>{error && <p role="alert">{error}</p>}<footer><button disabled={busy}>确认作废</button></footer></form></Modal>}
  </section></section>;
}
