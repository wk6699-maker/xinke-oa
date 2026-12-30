/**
 * 发票台账管理页：按期间和分类展示客户开票与采购收票明细及登记金额。
 * 票 46 起登记 / 查看弹窗内的发票记录卡片提供「修改」「删除」操作。
 * 票 47 起历史记录操作列的「查看」改为「修改」「删除」：已登记主票与
 * 历史独立登记各进对应的更正弹窗；删除对有效记录作废并删除、对已作废记录永久删除。
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { randomUUID } from '../services/uuid';
import { ArrowDown, ArrowUp, Download, Eye, Paperclip, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { ToolbarClear } from "./ui";
import RecordFilter from './RecordFilter';
import { DashboardPagination, Modal, ScrollableRecords } from './Common';
import type { InventoryAttachment, InventoryData, InventoryDocument, InventoryLine, InvoiceEntry } from '../types/inventory';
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
import { sortInvoiceLedgerRows } from '../services/invoiceLedgerSort';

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
  const [legacyEditId, setLegacyEditId] = useState('');
  const [pendingDelete, setPendingDelete] = useState<InvoiceEntry | null>(null);
  const [editInvoiceId, setEditInvoiceId] = useState('');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [dateOrder, setDateOrder] = useState<'asc' | 'desc'>('desc');
  const navigation = useNavigationSnapshot('invoice-ledger', {
    tab: [tab, setTab], query: [query, setQuery], start: [start, setStart], end: [end, setEnd],
    category: [category, setCategory], page: [page, setPage], size: [size, setSize], dateOrder: [dateOrder, setDateOrder],
  });
  const [selection, setSelection] = useState<Selection | null>(null);
  const blankForm = () => ({ date: today(), number: '', quantity: '', amount: '', note: '', kind: 'purchase', invoiceType: 'vat1General', partyName: '', clientId: '', supplierId: '', productName: '' });
  const [form, setForm] = useState(blankForm);
  const [files, setFiles] = useState<InventoryAttachment[]>([]);
  const load = useCallback(async () => { setData(await request<InventoryData>('/api/inventory')); }, []);
  useEffect(() => { void load().catch(cause => setError((cause as Error).message)); }, [load]);
  useEffect(() => { if (!navigation.restoring) setPage(1); }, [tab, query, start, end, category, dateOrder, navigation.restoring]);
  async function command(type: string, payload: unknown) {
    if (commandLocked.current) return false;
    commandLocked.current = true;
    setBusy(true); setError('');
    const fingerprint = JSON.stringify({ type, data: payload });
    const operationId = pendingCommands.current.get(fingerprint) || randomUUID();
    pendingCommands.current.set(fingerprint, operationId);
    try {
      await request('/api/inventory/commands', { type, data: payload, operationId });
      await load();
      pendingCommands.current.delete(fingerprint);
      return true;
    } catch (cause) {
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
  const canEditInvoice = data.permissions.includes('invoiceLedgerEdit');
  const canDeleteVoided = data.permissions.includes('invoiceLedgerDelete');
  const canDeleteInvoice = data.permissions.includes('invoiceLedgerVoid') && canDeleteVoided;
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
const rows = documents.filter(doc => ((tab === 'purchase' && doc.kind === 'purchase') || (tab === 'dispatch' && doc.kind === 'dispatch' && doc.mode === 'sale')) && inDate(doc.date)).flatMap(document => document.lines.map(line => ({ document, line }))).filter(({ document: doc, line }) => invoiceRequired(line.invoiceStatus) && categoryMatches(doc.kind, line.invoiceStatus) && matches([doc.note, sourceNotes(doc.kind === 'purchase' ? 'purchaseLine' : 'dispatchLine', doc.id, line.id || '', line.productId), doc.id, recordNumber(doc), doc.feeDocId, doc.supplierName, data.clients.find(c => c.id === doc.clientId)?.company, product(line.productId)?.name, product(line.productId)?.specification]));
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
  const orderedEntries = sortInvoiceLedgerRows(filteredEntries, entry => entry.date, dateOrder);
  const orderedDocumentRows = sortInvoiceLedgerRows(documentRows, row => 'document' in row ? row.document.date : row.date, dateOrder);
  const count = tab === 'products' ? products.length : isHistory ? filteredEntries.length : documentRows.length;
  const toggleDateOrder = () => { setDateOrder(order => order === 'asc' ? 'desc' : 'asc'); setPage(1); };
  const dateHeader = <th scope="col" aria-sort={dateOrder === 'asc' ? 'ascending' : 'descending'}><button type="button" className="table-sort-button" aria-label={`日期，当前${dateOrder === 'asc' ? '升序' : '降序'}，点击切换排序`} onClick={toggleDateOrder}>日期{dateOrder === 'asc' ? <ArrowUp size={14} aria-hidden="true" /> : <ArrowDown size={14} aria-hidden="true" />}</button></th>;
  const plainHeader = (label: string) => <th key={label} scope="col">{label}</th>;
  const headerCells = (labels: string[]) => labels.map(label => label === '日期' ? dateHeader : plainHeader(label));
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
      const header = ['往来单位', '日期', '类型', '票种', ...(tab === 'dispatchHistory' ? ['客户费用单据', '商品出库单据'] : ['单据']), '商品 / 型号', '发票号码', '数量', '金额', '备注', '操作员', '状态'];
      const body = slice(orderedEntries).map(entry => {
        const related = invoiceCustomerDocuments(data, entry);
        return [
          entry.partyName || documents.find(doc => doc.id === entry.documentId)?.supplierName || data.clients.find(client => client.id === entry.clientId)?.company || '-',
          entry.date,
          entry.kind === 'purchase' ? '采购收票' : '客户开票',
          statuses[entryType(entry) || 'unknown'] || '-',
          ...(tab === 'dispatchHistory' ? [entry.standalone ? '独立登记' : related.feeDocumentId || '-', related.dispatchNumber || '-'] : [entry.documentId]),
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
    const header = tab === 'purchase' ? ['上下游', '日期', '单据', '商品名称', '型号', '单据数量', '发票状态', '已登记数量', '待登记数量', '已收票金额'] : ['客户', '日期', '客户费用单据', '商品出库单据', '商品名称', '型号', '单据数量', '发票状态', '已登记数量', '待登记数量', '已开票金额'];
    const body = slice(orderedDocumentRows).map(row => {
      if ('sourceType' in row && row.sourceType === 'cost') {
        const registered = (row.registeredMinor / 100).toFixed(2);
        return [data.suppliers.find(supplier => supplier.id === row.partyId)?.name || '-', row.date || '-', row.documentId || '-', row.label?.trim() || '-', '-', '-', row.invoiceType && invoiceTypes[row.invoiceType] || '需要发票', '-', '-', registered];
      }
      if ('sourceType' in row) {
        return [data.clients.find(client => client.id === row.partyId)?.company || '-', row.date || '-', row.documentId || '-', '-', row.label?.trim() || '-', '-', '-', row.invoiceType && invoiceTypes[row.invoiceType] || '需要发票', '-', '-', (row.registeredMinor / 100).toFixed(2)];
      }
      if (!('document' in row) || !row.document || !('line' in row) || !row.line) return ['-', '-', '-', '-', '-', '-', '-', '-', '-', '-'];
      const document_ = row.document;
      const line = row.line;
      return document_.kind === 'purchase'
        ? [document_.supplierName || '-', document_.date, recordNumber(document_), line.productName || product(line.productId)?.name || '-', product(line.productId)?.specification || '-', String(line.quantity), '-', '-', '-', '-']
        : [data.clients.find(client => client.id === document_.clientId)?.company || '-', document_.date, document_.feeDocId || '-', recordNumber(document_), line.productName || product(line.productId)?.name || '-', product(line.productId)?.specification || '-', String(line.quantity), '-', '-', '-', '-'];
    });
    downloadCsv([header, ...body], '发票台账.csv');
  };
  const inlineDocumentLink = (doc: InventoryDocument, line: InventoryLine) => {
    const number = recordNumber(doc);
    const source = businessInvoiceSource(data, { sourceType: doc.kind === 'purchase' ? 'purchaseLine' : 'dispatchLine', sourceId: line.id || '', documentId: doc.id });
    if (!source || !onOpenSource) return number;
    return <button type="button" className="invoice-customer-link" aria-label={`${doc.kind === 'purchase' ? '查看采购单据' : '查看商品出库单据'} ${number}`} onClick={() => onOpenSource(source, doc.clientId)}>{number}</button>;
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
  const deleteHistoryEntry = async (entry: InvoiceEntry) => {
    if (entry.registryInvoiceId) return entry.voidedAt ? deleteVoidedInvoice(entry.registryInvoiceId) : deleteInvoice(entry.registryInvoiceId);
    if (entry.voidedAt) return command('invoice.deleteVoided', { entryId: entry.id, registryVersion: data.invoiceRegistryVersion });
    const document = data.documents.find(doc => doc.id === entry.documentId);
    if (!(await command('invoice.void', { entryId: entry.id, version: document?.version, reason: '删除发票' }))) return false;
    return command('invoice.deleteVoided', { entryId: entry.id, registryVersion: data.invoiceRegistryVersion });
  };
  const customerHistoryCells = (entry: typeof entries[number]) => {
    const { feeDocumentId, dispatchNumber, clientId } = invoiceCustomerDocuments(data, entry);
    const source = invoiceEntrySource(data, entry);
    return <><td className="invoice-fee-document">{entry.standalone ? '独立登记' : <InvoiceCustomerLink clientId={clientId} documentId={feeDocumentId} label={feeDocumentId} onOpen={onOpenClient} />}</td><td className="invoice-document-id">{dispatchNumber !== '-' && source?.sourceType === 'dispatchLine' && onOpenSource ? <button type="button" className="invoice-customer-link" aria-label={`查看商品出库单据 ${dispatchNumber}`} onClick={() => onOpenSource(source, clientId)}>{dispatchNumber}</button> : dispatchNumber}</td></>;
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
    {viewFeeSource && <CustomerFeeInvoiceRecordsDialog source={viewFeeSource} data={data} onClose={() => setViewFeeSource(undefined)} canEditInvoice={canEditInvoice} canDeleteInvoice={canDeleteInvoice} canDeleteVoided={canDeleteVoided} onEditInvoice={invoiceId => { setViewFeeSource(undefined); setEditInvoiceId(invoiceId); }} onDeleteInvoice={deleteInvoice} onDeleteVoided={deleteVoidedInvoice} />}
    {viewPurchaseSource && <PurchaseInvoiceRecordsDialog source={viewPurchaseSource} data={data} onClose={() => setViewPurchaseSource(undefined)} canEditInvoice={canEditInvoice} canDeleteInvoice={canDeleteInvoice} canDeleteVoided={canDeleteVoided} onEditInvoice={invoiceId => { setViewPurchaseSource(undefined); setEditInvoiceId(invoiceId); }} onDeleteInvoice={deleteInvoice} onDeleteVoided={deleteVoidedInvoice} />}
    {legacyEditId && (() => { const entry = entries.find(item => item.id === legacyEditId); return entry ? <LegacyInvoiceCorrectionDialog key={entry.id} entry={entry} data={data} busy={busy} error={error} onClose={() => setLegacyEditId('')} onSave={payload => command('invoice.correctLegacy', payload)} onUpload={uploadFiles} /> : null; })()}
    {pendingDelete && <Modal title="删除发票" className="confirm-modal" backdropClassName="confirm-backdrop" onClose={() => { if (!busy) setPendingDelete(null); }}>
      <p className="confirm-message">确认删除这张发票？</p>
      <p className="confirm-message">{pendingDelete.voidedAt ? `已作废的发票 ${pendingDelete.number || pendingDelete.id} 将被永久删除，删除后不可恢复。` : `发票 ${pendingDelete.number || pendingDelete.id} 将作废并删除，全部分配记录一并移除，删除后不可恢复。`}</p>
      <div className="modal-actions"><button type="button" className="secondary-btn" disabled={busy} onClick={() => setPendingDelete(null)}>取消</button><button type="button" className="primary-btn" disabled={busy} onClick={() => void deleteHistoryEntry(pendingDelete).then(removed => { if (removed) setPendingDelete(null); })}><Trash2 size={16} />确认删除</button></div>
    </Modal>}
    {allocationOpen && <AllocatedInvoiceDialog data={data} initialSource={feeSource} initialDirection={tab === 'dispatch' || tab === 'dispatchHistory' ? 'customer' : 'purchase'} busy={busy} error={error} onClose={() => { setAllocationOpen(false); setFeeSource(undefined); }} onSave={payload => command('invoice.allocate', payload)} onUpload={uploadFiles} onEditInvoice={id => { setAllocationOpen(false); setFeeSource(undefined); setEditInvoiceId(id); }} onDeleteInvoice={deleteInvoice} onDeleteVoided={deleteVoidedInvoice} />}
    {editInvoiceId && <AllocatedInvoiceDialog key={editInvoiceId} data={data} editInvoiceId={editInvoiceId} busy={busy} error={error} onClose={() => setEditInvoiceId('')} onSave={payload => command('invoice.updateAllocated', payload)} onUpload={uploadFiles} onEditInvoice={id => { setAllocationOpen(false); setFeeSource(undefined); setEditInvoiceId(id); }} onDeleteInvoice={deleteInvoice} onDeleteVoided={deleteVoidedInvoice} />}
    {supplier && <Modal title="添加上下游" onClose={() => { if (!busy) setSupplier(null); }}><form className="invoice-form" onSubmit={saveSupplier}>{([['name', '名称'], ['contact', '联系人'], ['phone', '电话']] as const).map(([key, label]) => <label key={key}>{label}<input required={key === 'name'} value={supplier[key]} onChange={event => setSupplier({ ...supplier, [key]: event.target.value })} /></label>)}{error && <p role="alert">{error}</p>}<footer><button disabled={busy}>保存</button></footer></form></Modal>}
    <section className="financial-record-panel"><div className="supplier-accounting-header"><h3>发票台账管理</h3><RecordFilter centered title="筛选统计时间" open={filterOpen} onOpenChange={setFilterOpen}><label>开始日期<input aria-label="开始日期" type="date" value={start} max={end || undefined} onChange={e => setStart(e.target.value)} /></label><label>结束日期<input aria-label="结束日期" type="date" value={end} min={start || undefined} onChange={e => setEnd(e.target.value)} /></label></RecordFilter><div className="search-wrap"><Search size={16} /><input aria-label="搜索发票台账管理" placeholder="商品、型号、单位、单号、发票号码、备注" value={query} onChange={e => setQuery(e.target.value)} /></div><select aria-label="发票分类" value={category} onChange={e => setCategory(e.target.value)}><option value="">全部发票分类</option><option value="dispatch">客户开票</option><option value="purchase">采购收票</option>{Object.entries(invoiceTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>{(query || start || end || category) && <ToolbarClear filtered={true} onClear={() => { setQuery(''); setStart(''); setEnd(''); setCategory('');  setFilterOpen(false); }} />}<button type="button" className="secondary-btn" aria-label="导出发票台账" onClick={exportLedger} disabled={!count}><Download size={15} />导出</button>{canCreate && <button type="button" className="primary-btn" onClick={() => open()}><Plus size={14} />独立登记发票</button>}</div>
    <div className="invoice-statistics" aria-label="发票统计"><div><span>采购收票金额</span><strong>{money(sumAmount("purchase"))}</strong></div><div><span>独立登记金额</span><strong>{money(validEntries.filter(entry => entry.standalone).reduce((sum, entry) => sum + Math.round(entry.amount * 100), 0) / 100)}</strong></div><div><span>客户开票金额</span><strong>{money(sumAmount("dispatch"))}</strong></div><div><span>有效登记笔数</span><strong>{validInvoiceCount}</strong></div><div title="商品已收票数量减已开票数量，不包含独立登记"><span>库存剩余发票数量</span><strong>{stockLabel("remaining")}</strong></div><div title="库存剩余发票数量减待开票数量，不包含独立登记"><span>库存可用发票数量</span><strong>{stockLabel("available")}</strong></div></div>
    <div className="invoice-tabs" role="tablist" aria-label="发票台账管理分类">{[['products', '商品余量'], ['purchase', '采购收票'], ['dispatch', '客户开票'], ['purchaseHistory', '采购收票记录'], ['dispatchHistory', '客户开票记录']].map(([key, label]) => <button key={key} role="tab" aria-selected={tab === key} onClick={() => { setTab(key); }}>{label}</button>)}</div>
    <InvoiceVerificationIssues model={data.invoiceModel} entries={entries} onLocate={entry => { setTab(entry.kind === 'purchase' ? 'purchaseHistory' : 'dispatchHistory'); setQuery(entry.number || entry.id); setStart(''); setEnd(''); setCategory('');  setPage(1); }} />
    {error && <p role="alert" className="inventory-error">{error}</p>}
    <ScrollableRecords className="inventory-table-wrap"><table className={tab === 'purchase' || tab === 'dispatch' ? 'invoice-document-table' : undefined}><thead><tr>{headerCells(tab === 'products' ? ['商品名称', '型号', '单位', '实物库存', '已收票数量', '已开票数量', '待开票数量', '发票剩余数量', '未占用数量'] : isHistory ? ['往来单位', '日期', '类型 / 票种', ...(tab === 'dispatchHistory' ? ['客户费用单据', '商品出库单据'] : ['单据']), '商品 / 型号', '发票号码', '数量', '金额', '附件', '备注', '操作员', '状态', '操作'] : tab === 'purchase' ? ['上下游', '日期', '单据', '商品名称', '型号', '单据数量', '发票状态', '已登记数量', '待登记数量', '已收票金额', '操作'] : ['客户', '日期', '客户费用单据', '商品出库单据', '商品名称', '型号', '单据数量', '发票状态', '已登记数量', '待登记数量', '已开票金额', '操作'])}</tr></thead><tbody>
{tab === 'products' ? slice(products).map(item => { const t = invoiceProductTotals({ ...data, documents: scopedDocuments, invoiceEntries: entries.filter(entry => inDate(entry.date) && categoryMatches(entry.kind, entryType(entry))) }, item.id); return <tr key={item.id}><td>{item.name}</td><td>{item.specification || '-'}</td><td>{item.unit}</td><td>{data.balances.find(b => b.productId === item.id)?.quantity || 0}</td><td>{t.received}</td><td>{t.issued}</td><td>{t.pending}</td><td className={t.remaining < 0 ? 'invoice-warning' : ''}>{t.remaining}</td><td className={t.available < 0 ? 'invoice-warning' : ''}>{t.available}</td></tr>; }) : isHistory ? slice(orderedEntries).map(entry => <tr key={entry.id}><td>{entry.partyName || documents.find(doc => doc.id === entry.documentId)?.supplierName || data.clients.find(c => c.id === entry.clientId)?.company || '-'}</td><td>{entry.date}</td><td>{entry.kind === 'purchase' ? '采购收票' : '客户开票'}<small>{statuses[entryType(entry) || 'unknown']}</small></td>{tab === 'dispatchHistory' ? customerHistoryCells(entry) : <><td className="invoice-document-id" title={entry.documentId}>{sourceLink(entry)}</td></>}<td>{entry.productName || product(entry.productId)?.name || '-'} / {product(entry.productId)?.specification || '-'}</td><td>{entry.number}</td><td>{entry.quantity ?? '-'}</td><td>{money(entry.amount)}</td><td>{attachmentLinks(entry.attachments)}</td><td>{entry.note || '-'}{entry.voidedAt && <div>作废：{entry.voidReason}</div>}</td><td>{data.operators?.find(user => user.id === entry.createdBy)?.name || entry.createdBy}</td><td>{entry.voidedAt ? '已作废' : '有效'}</td><td>{canEditInvoice && !entry.voidedAt && <button type="button" className="icon-btn invoice-history-action" aria-label="修改" title="修改" disabled={busy} onClick={() => { setError(''); if (entry.registryInvoiceId) setEditInvoiceId(entry.registryInvoiceId); else setLegacyEditId(entry.id); }}><Pencil size={16} /></button>}{entry.voidedAt ? (canDeleteVoided && <button type="button" className="icon-btn invoice-history-action" aria-label="删除" title="删除" disabled={busy} onClick={() => { setError(''); setPendingDelete(entry); }}><Trash2 size={16} /></button>) : (canDeleteInvoice && <button type="button" className="icon-btn invoice-history-action" aria-label="删除" title="删除" disabled={busy} onClick={() => { setError(''); setPendingDelete(entry); }}><Trash2 size={16} /></button>)}</td></tr>) : slice(orderedDocumentRows).map(row => { if ('sourceType' in row && row.sourceType === 'cost') return <SupplierCostInvoiceRow key={`cost-${row.sourceId}`} source={row} data={data} busy={busy} onOpenSource={onOpenSource} onView={source => { setError(''); setViewPurchaseSource({ sourceType: 'cost', sourceId: source.sourceId, documentId: source.documentId, partyId: source.partyId, expectedMinor: source.expectedMinor, registeredMinor: source.registeredMinor, remainingMinor: source.remainingMinor, label: source.label, recordNumber: source.recordNumber, invoiceType: source.invoiceType }); }} onRegister={source => { setFeeSource(source); setError(''); setAllocationOpen(true); }} />; if ('sourceType' in row) return <CustomerFeeInvoiceRow key={`fee-${row.sourceId}`} source={row} data={data} busy={busy} onOpenClient={onOpenClient} onView={source => { setError(''); setViewFeeSource(source); }} onRegister={source => { setFeeSource(source); setError(''); setAllocationOpen(true); }} />; const { document: doc, line } = row; const t = invoiceLineTotals(entries, doc.id, line.productId, line.id, doc.lines.filter(item => item.productId === line.productId).length === 1); const status = line.invoiceStatus || 'unknown'; const required = invoiceRequired(status); return <tr key={`${doc.id}-${line.id || line.productId}`} className={doc.kind === 'dispatch' && doc.mode === 'linked' && doc.feeDocId ? 'invoice-ledger-child' : undefined} data-invoice-parent={doc.kind === 'dispatch' && doc.mode === 'linked' ? doc.feeDocId : undefined}>{doc.kind === 'dispatch' ? <><td><InvoiceCustomerLink clientId={doc.clientId} label={data.clients.find(c => c.id === doc.clientId)?.company} onOpen={onOpenClient} /></td><td>{doc.date}</td><td className="invoice-fee-document"><InvoiceCustomerLink clientId={doc.clientId} documentId={doc.feeDocId} label={doc.feeDocId} onOpen={onOpenClient} /></td><td className="invoice-document-id" title={doc.id}>{inlineDocumentLink(doc, line)}</td></> : <><td>{doc.supplierName || '-'}</td><td>{doc.date}</td><td className="invoice-document-id" title={doc.id}>{inlineDocumentLink(doc, line)}</td></>}<td>{product(line.productId)?.name?.trim() || '-'}</td><td>{product(line.productId)?.specification || '-'}</td><td>{line.quantity}</td><td><span aria-label={`${doc.kind === 'purchase' ? '采购发票状态' : '客户发票状态'} ${doc.id} ${line.id || line.productId}`}>{status === 'unknown' ? '请选择' : statuses[status] || '请选择'}</span></td><td>{t.quantity / 1000}</td><td>{required ? Number(line.quantity) - t.quantity / 1000 : '-'}</td><td>{money(t.amount / 100)}</td><td className="invoice-fee-actions">{tab === 'purchase' ? <><button type="button" className="icon-btn invoice-row-action invoice-view-action" aria-label="查看" title="查看" disabled={busy} onClick={() => { setError(''); setViewPurchaseSource({ sourceType: 'purchaseLine', sourceId: line.id || '', documentId: doc.id, partyId: doc.supplierId || '', expectedMinor: line.amount || 0, registeredMinor: t.amount, remainingMinor: Math.max(0, (line.amount || 0) - t.amount), label: [product(line.productId)?.name, product(line.productId)?.specification].filter(Boolean).join(' · ') || line.productName || '', invoiceType: line.invoiceStatus }); }}><Eye size={16} /></button>{canCreate && <button type="button" className="icon-btn invoice-row-action" aria-label="登记" title="登记" disabled={busy} onClick={() => open(row)}><Plus size={16} /></button>}</> : <><button type="button" className="icon-btn invoice-row-action invoice-view-action" aria-label="查看" title="查看" disabled={busy} onClick={() => { setError(''); setViewFeeSource({ sourceType: 'fee', sourceId: line.id || '', documentId: doc.id, direction: 'customer', partyId: doc.clientId || '', expectedMinor: line.amount || 0, registeredMinor: t.amount, remainingMinor: Math.max(0, (line.amount || 0) - t.amount), version: 0, label: [product(line.productId)?.name, product(line.productId)?.specification].filter(Boolean).join(' · ') || line.productName || '', invoiceType: line.invoiceStatus, date: doc.date }); }}><Eye size={16} /></button>{canCreate && required && t.quantity < Math.round(Number(line.quantity) * 1000) && <button type="button" className="icon-btn invoice-row-action" aria-label="登记" title="登记" disabled={busy} onClick={() => open(row)}><Plus size={16} /></button>}</>}</td></tr>; })}
      {!count && <tr><td colSpan={tab === 'products' ? 9 : isHistory ? (tab === 'purchaseHistory' ? 13 : 14) : tab === 'purchase' ? 11 : 12}>暂无记录</td></tr>}
    </tbody></table></ScrollableRecords>
    <DashboardPagination total={count} page={current} pageSize={size} pageCount={pages} onPageChange={setPage} onPageSizeChange={setSize} />
    {(selection || standalone) && !partyAdding && !supplier && <Modal title={(selection?.document.kind || form.kind) === 'purchase' ? '登记收票' : '登记开票'} onClose={() => { if (!busy) { setSelection(null); setStandalone(false); } }}><form className="invoice-form" onSubmit={save}><p>{selection ? [selection.document.id, product(selection.line.productId)?.name, product(selection.line.productId)?.specification].filter(Boolean).join(' · ') : '独立登记发票'}</p><div className="invoice-form-grid">{standalone && <><label>登记类型<select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value, partyName: "", clientId: "", supplierId: "" })}><option value="purchase">采购收票</option><option value="dispatch">客户开票</option></select></label><label>发票票种<select value={form.invoiceType} onChange={e => setForm({ ...form, invoiceType: e.target.value })}>{Object.entries(invoiceTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><label>{form.kind === 'purchase' ? '上下游名称' : '客户名称'}<InventorySearchPicker key={form.kind} name={form.kind === "dispatch" ? "客户名称" : "上下游名称"} placeholder="请输入名称搜索" options={form.kind === "dispatch" ? [...data.clients, ...addedClients.filter(client => !data.clients.some(item => item.id === client.id))].map(client => ({ id: client.id, name: client.company || client.id })) : data.suppliers.map(item => ({ id: item.id, name: item.name }))} value={form.kind === "dispatch" ? form.clientId : form.supplierId} onChange={id => setForm(current => ({ ...current, clientId: current.kind === "dispatch" ? id : "", supplierId: current.kind === "purchase" ? id : "", partyName: current.kind === "dispatch" ? [...data.clients, ...addedClients].find(item => item.id === id)?.company || "" : data.suppliers.find(item => item.id === id)?.name || "" }))} onAdd={form.kind === "dispatch" ? onAddClient ? name => { setPartyAdding(true); onAddClient(name, client => { setAddedClients(current => [...current.filter(item => item.id !== client.id), client]); setForm(current => ({ ...current, clientId: client.id, partyName: client.company })); setPartyAdding(false); }, () => setPartyAdding(false)); } : undefined : data.permissions.includes("inventorySupplierManage") ? name => setSupplier({ name, contact: "", phone: "" }) : undefined} /></label></>}{([['date', '发票日期', 'date'], ['number', '发票号码', 'text'], ['quantity', '登记商品数量', 'number'], ['amount', '发票金额', 'number']] as const).filter(([key]) => !standalone || key !== 'quantity').map(([key, label, type]) => <label key={key}>{label}{standalone && key === 'quantity' ? '（选填）' : ''}<input required={!(standalone && key === 'quantity')} type={type} min={type === 'number' ? '0' : undefined} step={key === 'amount' ? '0.01' : key === 'quantity' ? standalone ? 0.001 : 10 ** -(product(selection?.line.productId || '')?.precision || 0) : undefined} value={form[key]} onChange={e => setForm({ ...form, [key]: e.target.value })} /></label>)}</div><label>备注（必填）<input required placeholder="请输入发票信息或开具公司名称" value={form.note} maxLength={500} onChange={e => setForm({ ...form, note: e.target.value })} /></label><label className="invoice-upload"><Paperclip size={16} />添加附件<input disabled={busy} type="file" multiple onChange={e => { void upload(e.target.files); e.target.value = ''; }} /></label><div className="invoice-files">{files.map(file => <span key={file.id}><a href={file.url} target="_blank" rel="noreferrer">{file.name}</a><button type="button" className="icon-btn" aria-label={`移除${file.name}`} onClick={() => setFiles(files.filter(f => f.id !== file.id))}><X size={14} /></button></span>)}</div>{error && <p role="alert">{error}</p>}<footer><button disabled={busy}>{busy ? '处理中…' : '保存登记'}</button></footer></form></Modal>}
  </section></section>;
}
