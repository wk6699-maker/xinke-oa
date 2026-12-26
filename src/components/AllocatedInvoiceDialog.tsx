/**
 * 发票分配登记对话框：把一张发票的金额分配到采购入库、客户费用、商品出库等多条业务来源，并支持更正已登记的发票。
 */
import { Fragment, useRef, useState, type FormEvent } from 'react';
import './InvoiceLedger.css';
import { ArrowLeft, ChevronRight, Paperclip, X } from 'lucide-react';
import { Modal, ScrollableRecords } from './Common';
import { InventorySearchPicker } from './PurchaseProductPicker';
import type { InventoryAttachment, InventoryData } from '../types/inventory';
import { invoiceLineTotals, invoiceRequired, invoiceTypes } from '../../shared/invoice-ledger.mjs';
import { invoiceMinorUnits, invoiceQuantityThousandths, invoiceQuantityUnits } from '../../shared/invoice-model.mjs';
import type { InvoiceMaster } from '../../shared/invoice-model.mjs';
import type { InvoiceSourceSelection } from '../services/businessInvoiceSources';
import { followInvoiceTotalAmount, invoiceAllocationAmountMinor } from '../services/invoiceAllocationAmounts';
import { InvoiceRecordCard } from './InvoiceRecordCard';

export type ManualInvoiceSource = NonNullable<InventoryData['invoiceManualSources']>[number];
type Props = { data: InventoryData; initialSource?: InvoiceSourceSelection; initialDirection?: 'purchase' | 'customer'; editInvoiceId?: string; busy: boolean; error: string; onClose: () => void; onSave: (payload: unknown) => Promise<boolean>; onUpload: (files: FileList) => Promise<InventoryAttachment[]>; onEditInvoice?: (invoiceId: string) => void; onDeleteInvoice?: (invoiceId: string) => Promise<boolean>; onDeleteVoided?: (invoiceId: string) => Promise<boolean> };
type SourceRow = { key: string; documentId: string; displayId?: string; searchText?: string; invoiceType?: string; sourceId: string; sourceType: 'purchaseLine' | 'dispatchLine' | 'fee' | 'cost'; version: number; category: string; detail: string; groupId?: string; groupLabel?: string; amount: number; quantity: number | null; precision: number };
const sourceKey = (sourceType: string, documentId: string | undefined, sourceId: string) => JSON.stringify([sourceType, documentId, sourceId]);

export function AllocatedInvoiceDialog({ data, initialSource, initialDirection, editInvoiceId, busy, error, onClose, onSave, onUpload, onEditInvoice, onDeleteInvoice, onDeleteVoided }: Props) {
  const activeIds = new Set((data.invoiceModel?.invoices || []).filter(item => item.status === 'active').map(item => item.id));
  const initialRegistered = initialSource ? (data.invoiceModel?.allocations || []).filter(item => activeIds.has(item.invoiceId) && item.sourceType === initialSource.sourceType && item.sourceId === initialSource.sourceId && item.documentId === initialSource.documentId).reduce((sum, item) => sum + item.amountMinor, 0) : 0;
  const initialAmount = initialSource ? Math.max(0, initialSource.remainingMinor ?? initialSource.expectedMinor - initialRegistered) / 100 : 0;
  const editing = Boolean(editInvoiceId);
  const [original] = useState(() => data.invoiceModel?.invoices.find(item => item.id === editInvoiceId));
  const [sourceData, setSourceData] = useState(data);
  const [direction, setDirection] = useState<string>(original?.direction || initialSource?.direction || initialDirection || 'purchase');
  const [partyId, setPartyId] = useState(original?.partyId || initialSource?.partyId || '');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [form, setForm] = useState({ date: original?.date || new Date().toLocaleDateString('sv-SE'), number: original?.number || '', invoiceType: original?.invoiceType || '', note: original?.note || '', amount: original ? (original.amountMinor / 100).toFixed(2) : initialSource ? initialAmount.toFixed(2) : '' });
  const [selected, setSelected] = useState<Record<string, { amount: string; quantity: string }>>(() => initialSource && !editInvoiceId && initialAmount > 0 ? { [sourceKey(initialSource.sourceType, initialSource.documentId, initialSource.sourceId)]: { amount: initialAmount.toFixed(2), quantity: initialSource.remainingQuantity === undefined ? '' : String(initialSource.remainingQuantity) } } : Object.fromEntries((data.invoiceModel?.allocations || []).filter(item => item.invoiceId === editInvoiceId).map(item => [sourceKey(item.sourceType, item.documentId, item.sourceId), { amount: (item.amountMinor / 100).toFixed(2), quantity: String((item.quantityUnits || 0) / 10 ** (item.quantityPrecision || 0)) }])));
  const [localError, setLocalError] = useState('');
  const [files, setFiles] = useState<InventoryAttachment[]>(original?.attachments || []);
  const [uploading, setUploading] = useState(false);
  const pending = useRef<{ key: string; payload: unknown } | null>(null);
  const disabled = busy || uploading;
  const kind = direction === 'purchase' ? 'purchase' : 'dispatch';
  const permissions = kind === 'purchase' ? ['inventoryPurchaseView', 'inventoryCost'] : ['inventoryDispatchView', 'inventorySalePrice', 'clients'];
  const allowed = permissions.every(key => data.permissions.includes(key));
  const parties = kind === 'purchase' ? data.suppliers.map(item => ({ id: item.id, name: item.name })) : data.clients.map(item => ({ id: item.id, name: item.company }));
  const originallyAllocated = (sourceType: string, documentId: string, sourceId: string) => Boolean(editInvoiceId && (sourceData.invoiceModel?.allocations || []).some(item => item.invoiceId === editInvoiceId && item.sourceType === sourceType && item.documentId === documentId && item.sourceId === sourceId));
  const inventorySources: SourceRow[] = allowed ? sourceData.documents.filter(doc => doc.kind === kind && doc.status === 'confirmed' && (kind === 'purchase' ? doc.supplierId : doc.clientId) === partyId).flatMap(document => document.lines.filter(line => line.id && invoiceRequired(line.invoiceStatus) && (kind === 'purchase' || document.mode === 'sale' || originallyAllocated('dispatchLine', document.id, line.id))).map(line => {
    const product = sourceData.products.find(item => item.id === line.productId);
    const totals = invoiceLineTotals((sourceData.invoiceEntries || []).filter(entry => !editInvoiceId || entry.registryInvoiceId !== editInvoiceId), document.id, line.productId, line.id, document.lines.filter(item => item.productId === line.productId).length === 1);
    const sourceType = kind === 'purchase' ? 'purchaseLine' : 'dispatchLine';
    const linkedFee = document.mode === 'linked' && document.feeDocId ? sourceData.fees.find(fee => fee.docId === document.feeDocId && fee.clientId === document.clientId) : undefined;
    const category = kind === 'purchase' ? '采购入库' : document.mode === 'linked' ? '关联费用单出库' : document.mode === 'sale' ? '独立商品销售' : '商品出库';
    const detail = document.mode === 'linked' ? `出库单第 ${document.lines.indexOf(line) + 1} 项商品` : [product?.name || line.productName || '', product?.specification || ''].filter(Boolean).join(' · ');
    return { key: sourceKey(sourceType, document.id, line.id!), documentId: document.id, sourceId: line.id!, sourceType, version: document.version, invoiceType: line.invoiceStatus,
      category, detail, searchText: [product?.name, line.productName, product?.specification].filter(Boolean).join(' '), ...(kind === 'dispatch' && document.mode === 'linked' && document.feeDocId ? { groupId: document.feeDocId, groupLabel: linkedFee?.feeType } : {}), ...(document.mode === 'sale' && document.feeDocId ? { displayId: document.feeDocId } : {}), precision: kind === 'purchase' ? 3 : product?.precision ?? 0,
      amount: Math.max(0, ((line.amount ?? 0) - totals.amount) / 100), quantity: kind === 'purchase' ? Math.max(0, Math.round(Number(line.quantity) * 1000) - totals.quantity) / 1000 : Math.max(0, Number(line.quantity) - totals.quantity / 1000) };
  })) : [];
  const activeInvoiceIds = new Set((sourceData.invoiceModel?.invoices || []).filter(item => item.status === 'active' && item.id !== editInvoiceId).map(item => item.id));
  const manualSources: SourceRow[] = (sourceData.invoiceManualSources || []).filter(source => source.direction === direction && source.partyId === partyId && (direction !== 'customer' || source.sourceType === 'fee' || originallyAllocated(source.sourceType, source.documentId, source.sourceId))).map(source => {
    const registered = (sourceData.invoiceModel?.allocations || []).filter(item => activeInvoiceIds.has(item.invoiceId) && item.sourceType === source.sourceType && item.sourceId === source.sourceId && item.documentId === source.documentId).reduce((sum, item) => sum + item.amountMinor, 0);
    return { ...source, key: sourceKey(source.sourceType, source.documentId, source.sourceId), category: source.sourceType === 'fee' ? '客户费用' : '客户成本', detail: source.label, ...(source.sourceType === 'fee' ? { groupId: source.documentId, groupLabel: source.label } : {}), amount: Math.max(0, source.expectedMinor - registered) / 100, quantity: null, precision: 0 };
  });
  const sources = [...inventorySources, ...manualSources];
  const selectedTypes = new Set(sources.filter(row => selected[row.key]).map(row => row.invoiceType && invoiceTypes[row.invoiceType] ? row.invoiceType : ''));
  const automaticType = selectedTypes.size === 1 ? [...selectedTypes][0] : '';
  const invoiceType = form.invoiceType || automaticType;
  const filteredRows = sources.filter(row => [row.documentId, row.displayId, row.searchText, row.category, row.detail, row.groupId, row.groupLabel].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const groups = new Map<string, SourceRow[]>();
  for (const row of filteredRows) {
    const group = row.groupId ? `fee:${row.groupId}` : `source:${row.key}`;
    groups.set(group, [...(groups.get(group) || []), row]);
  }
  const rows = [...groups.values()].flatMap(group => [...group.filter(row => row.sourceType === 'fee'), ...group.filter(row => row.sourceType !== 'fee')]);
  const canEditInvoice = Boolean(onEditInvoice) && data.permissions.includes('invoiceLedgerEdit');
  const canVoidInvoice = data.permissions.includes('invoiceLedgerVoid');
  const canDeleteVoided = Boolean(onDeleteVoided) && data.permissions.includes('invoiceLedgerDelete');
  const canDeleteInvoice = canVoidInvoice && canDeleteVoided && Boolean(onDeleteInvoice);
  const recordInvoices = (data.invoiceModel?.invoices || []).filter(item => item.direction === direction && item.partyId === partyId);
  const recordRegisteredMinor = recordInvoices.filter(item => item.status === 'active').reduce((sum, item) => sum + item.amountMinor, 0);
  const recordExpectedMinor = (data.invoiceManualSources || []).filter(source => source.direction === direction && source.partyId === partyId).reduce((sum, source) => sum + source.expectedMinor, 0);
  const recordRemainingMinor = Math.max(0, recordExpectedMinor - recordRegisteredMinor);
  const recordAllocatedMinor = (invoice: InvoiceMaster) => (data.invoiceModel?.allocations || []).filter(item => item.invoiceId === invoice.id).reduce((sum, item) => sum + item.amountMinor, 0);
  // 票 41：登记弹窗的已收票记录是往来单位级，登记数量汇总该发票全部带数量的分配（换算到千分位）。
  const recordAllocatedQuantity = (invoice: InvoiceMaster) => {
    let total: number | null = null;
    for (const item of (data.invoiceModel?.allocations || []).filter(allocation => allocation.invoiceId === invoice.id)) {
      const units = invoiceQuantityThousandths(item.quantityUnits ?? NaN, item.quantityPrecision ?? NaN);
      if (units !== null) total = (total ?? 0) + units;
    }
    return total;
  };
  const pageSize = 5;
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visibleRows = rows.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  // 票 39：改「发票总金额」时，已勾选业务来源的分配金额按当前比例跟着重算（逐行不超过可登记金额）。
  const changeTotalAmount = (amount: string) => {
    setForm({ ...form, amount });
    const totalMinor = invoiceAllocationAmountMinor(amount);
    if (totalMinor === null) return;
    const allocations = Object.entries(selected).flatMap(([key, values]) => {
      const source = sources.find(item => item.key === key);
      if (!source) return [];
      return [{ key, amountMinor: invoiceAllocationAmountMinor(values.amount) ?? 0, maxMinor: Math.round(source.amount * 100) }];
    });
    const followed = followInvoiceTotalAmount(totalMinor, allocations);
    if (!followed) return;
    setSelected(current => Object.fromEntries(Object.entries(current).map(([key, values]) => [key, followed[key] === undefined ? values : { ...values, amount: (followed[key] / 100).toFixed(2) }])));
  };
  const save = async (event: FormEvent) => {
    event.preventDefault(); setLocalError('');
    if (disabled) return;
    try {
      if (!editing && !parties.some(item => item.id === partyId)) throw new Error('请搜索并选择往来单位');
      if (!invoiceType || !invoiceTypes[invoiceType]) throw new Error('请选择发票票种');
      const key = JSON.stringify({ direction, partyId, form, selected, files });
      // A lost response must retry the exact source and registry versions.
      if (pending.current?.key === key) {
        if (await onSave(pending.current.payload)) onClose();
        return;
      }
      const allocations = Object.entries(selected).map(([key, values]) => {
            const source = sources.find(item => item.key === key);
            if (!source) throw new Error('业务来源已变化，请重新选择');
            return { sourceType: source.sourceType, documentId: source.documentId, sourceId: source.sourceId,
              version: source.version, amountMinor: invoiceMinorUnits(values.amount),
              ...(source.quantity === null ? {} : { quantityUnits: invoiceQuantityUnits(values.quantity, source.precision), quantityPrecision: source.precision }) };
          });
      if (!allocations.length) throw new Error('请选择业务来源');
      if (allocations.reduce((sum, item) => sum + item.amountMinor, 0) !== invoiceMinorUnits(form.amount)) throw new Error('业务分配合计必须等于发票金额');
      const payload = { ...form, invoiceType, direction, amountMinor: invoiceMinorUnits(form.amount), allocations, attachments: files, registryVersion: sourceData.invoiceRegistryVersion || 1, ...(editInvoiceId ? { invoiceId: editInvoiceId, invoiceVersion: sourceData.invoiceModel?.invoices.find(item => item.id === editInvoiceId)?.version } : {}) };
      pending.current = { key, payload };
      if (await onSave(payload)) onClose();
    } catch (cause) { setLocalError((cause as Error).message); }
  };
  const upload = async (input: FileList | null) => {
    if (!input || disabled) return;
    setUploading(true); setLocalError('');
    try { const uploaded = await onUpload(input); setFiles(current => [...current, ...uploaded]); }
    catch (cause) { setLocalError((cause as Error).message); }
    finally { setUploading(false); }
  };
  const partyName = parties.find(item => item.id === partyId)?.name || partyId || '-';
  const directionLabel = direction === 'purchase' ? '采购收票' : '客户开票';
  const recordCard = partyId ? <InvoiceRecordCard direction={direction === 'purchase' ? 'purchase' : 'customer'} invoices={recordInvoices} registeredMinor={recordRegisteredMinor} expectedMinor={recordExpectedMinor} remainingMinor={recordRemainingMinor} allocatedMinor={recordAllocatedMinor} allocatedQuantity={recordAllocatedQuantity} disabled={disabled} canEditInvoice={canEditInvoice} canDeleteInvoice={canDeleteInvoice} canDeleteVoided={canDeleteVoided} onEditInvoice={onEditInvoice} onDeleteInvoice={onDeleteInvoice} onDeleteVoided={onDeleteVoided} /> : <div className="invoice-record-card" aria-label={direction === 'purchase' ? '已收票记录' : '已开票记录'}><div className="invoice-record-head"><strong>{direction === 'purchase' ? '已收票记录' : '已开票记录'}</strong><span>请先选择往来单位</span></div></div>;
  return <Modal title={editInvoiceId ? '更正发票登记' : '多业务登记发票'} onClose={() => { if (!disabled) onClose(); }}>
    <form className="invoice-form invoice-allocation-form" onSubmit={save}>
      <fieldset disabled={disabled}>
        {recordCard}
        <div className="invoice-form-grid">
          {editing ? <>
            <label>登记类型<input aria-label="登记类型" readOnly value={directionLabel} /></label>
            <label>往来单位<input aria-label="往来单位" readOnly value={partyName} /></label>
          </> : <>
            <label>登记类型<select aria-label="登记类型" value={direction} onChange={event => { setDirection(event.target.value); setPartyId(''); setSelected({}); setPage(1); }}><option value="purchase">采购收票</option><option value="customer">客户开票</option></select></label>
            <label>往来单位<InventorySearchPicker key={direction} name="往来单位" placeholder={kind === 'purchase' ? '请选择或输入上下游名称' : '请选择或输入客户名称'} options={parties} value={partyId} onChange={id => { if (id !== partyId) { setPartyId(id); setSelected({}); setPage(1); } }} /></label>
          </>}
          <label>发票号码<input required maxLength={100} value={form.number} onChange={event => setForm({ ...form, number: event.target.value })} /></label>
          <label>发票日期<input required type="date" value={form.date} onChange={event => setForm({ ...form, date: event.target.value })} /></label>
          <label>发票票种<select required value={invoiceType} onChange={event => setForm({ ...form, invoiceType: event.target.value })}><option value="" disabled>{selectedTypes.size > 1 ? '业务票种不一致，请选择' : '请选择发票票种'}</option>{Object.entries(invoiceTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label>发票总金额<input required type="number" min="0.01" step="0.01" value={form.amount} onChange={event => changeTotalAmount(event.target.value)} /></label>
        </div>
        <label>业务来源<input placeholder="搜索单据、商品、型号或费用记录" value={query} onChange={event => { setQuery(event.target.value); setPage(1); }} /></label>
        {!allowed && !manualSources.length && <p role="status">无权查看该方向的库存业务来源</p>}
        <ScrollableRecords><table className="invoice-source-table"><thead><tr>{['选择', '业务单据 / 明细', '可登记金额', '可登记数量', '分配金额', '登记数量'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{visibleRows.map((row, index) => <Fragment key={row.key}>
            {row.groupId && row.sourceType !== 'fee' && (index === 0 || visibleRows[index - 1].groupId !== row.groupId) && <tr><th colSpan={6} scope="rowgroup">客户费用单 {row.groupId}{row.groupLabel ? ` · ${row.groupLabel}` : ''}</th></tr>}
            <tr className={row.sourceType === 'fee' ? 'invoice-source-parent' : row.groupId ? 'invoice-source-child' : undefined} data-invoice-parent={row.sourceType === 'fee' ? row.groupId : undefined} data-invoice-child={row.sourceType !== 'fee' ? row.groupId : undefined}>
            <td><input type="checkbox" aria-label={`选择 ${row.documentId} ${row.sourceId}`} checked={Boolean(selected[row.key])} disabled={row.amount <= 0 || row.quantity !== null && row.quantity <= 0} onChange={event => setSelected(current => { const next = { ...current }; if (event.target.checked) next[row.key] = { amount: row.amount.toFixed(2), quantity: row.quantity === null ? '' : String(row.quantity) }; else delete next[row.key]; return next; })} /></td>
            <td>{row.sourceType === 'fee' ? `客户费用单 ${row.documentId}` : row.displayId || row.documentId} <span>{row.category}</span><small>{row.detail}</small></td><td>{row.amount.toFixed(2)}</td><td>{row.quantity ?? '-'}</td>
            <td>{selected[row.key] && <input aria-label={`分配金额 ${row.sourceId}`} required type="number" min="0.01" max={row.amount} step="0.01" value={selected[row.key].amount} onChange={event => setSelected({ ...selected, [row.key]: { ...selected[row.key], amount: event.target.value } })} />}</td>
            <td>{selected[row.key] && row.quantity !== null && <input aria-label={`登记数量 ${row.sourceId}`} required type="number" min={10 ** -row.precision} max={row.quantity} step={10 ** -row.precision} value={selected[row.key].quantity} onChange={event => setSelected({ ...selected, [row.key]: { ...selected[row.key], quantity: event.target.value } })} />}</td>
          </tr></Fragment>)}{!rows.length && <tr><td colSpan={6}>暂无可登记业务</td></tr>}</tbody></table></ScrollableRecords>
        <nav className="dashboard-pagination" aria-label="业务来源分页">
            <span>共 {rows.length} 条 · 每页 5 条</span>
            <span role="status">已选择 {Object.keys(selected).length} 笔业务</span>
            <button type="button" className="icon-btn" aria-label="上一页" title="上一页" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}><ArrowLeft size={15} /></button>
            <span>{currentPage} / {pageCount}</span>
            <button type="button" className="icon-btn" aria-label="下一页" title="下一页" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}><ChevronRight size={15} /></button>
        </nav>
        <label>备注（必填）<input required placeholder="请输入发票信息或开具公司名称" maxLength={500} value={form.note} onChange={event => setForm({ ...form, note: event.target.value })} /></label>
        <label className="invoice-upload"><Paperclip size={16} />添加附件<input type="file" multiple onChange={event => { void upload(event.target.files); event.target.value = ''; }} /></label>
        <div className="invoice-files">{files.map(file => <span key={file.id}><a href={file.url} target="_blank" rel="noreferrer">{file.name}</a><button type="button" className="icon-btn" aria-label={`移除${file.name}`} onClick={() => setFiles(current => current.filter(item => item.id !== file.id))}><X size={14} /></button></span>)}</div>
      </fieldset>
      {(localError || error) && <p role="alert">{localError || error}</p>}
      <footer><button disabled={disabled}>{disabled ? '处理中…' : '保存登记'}</button>{!editing && (localError || error) && <button type="button" disabled={disabled} onClick={() => { pending.current = null; setSourceData(data); setSelected({}); setLocalError(''); }}>更新业务来源</button>}</footer>
    </form>
  </Modal>;
}
