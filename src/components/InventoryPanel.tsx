/**
 * 进销存管理面板：统一处理商品与采购、出库、退货、盘点、付款及发票等单据，按视图切换各业务板块。
 */
import { recordNumber } from '../services/recordNumber';
import { randomUUID } from '../services/uuid';
import { matchesPurchaseSearch } from '../services/purchaseSearch';
import { createInventoryLineKeywords } from '../services/inventoryLineSearch';
import { dispatchModeKeywords, dispatchModeLabel } from '../services/dispatchMode';
import { invoiceTypes } from '../../shared/invoice-ledger.mjs';
import { profitLossContext, profitLossTotals } from '../services/inventoryProfitLoss';
import { invoiceRequired } from '../../shared/invoice-ledger.mjs';
import { RecordAttachmentLinks } from './ModulePages';
import { printDispatch } from '../services/dispatchPrint';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigationSnapshot } from '../hooks/useNavigationHistory';
import { Check, Eye, Filter, ListTree, Paperclip, Pencil, Plus, Printer, RefreshCw, Search, Trash2, Undo2, Upload, X } from 'lucide-react';
import { DashboardPagination, ScrollableRecords } from './Common';
import type { InventoryAttachment, InventoryData, InventoryDocument, InventoryLine, Product, ProductCategory, SupplierExpense, SupplierPayment } from '../types/inventory';
import './InventoryPanel.css';
import { PaymentAccountSelect } from './PaymentAccountSelect';
import { purchaseSettlement, supplierOffsetAmount, supplierReturnRemaining } from '../services/purchaseSettlement';
import { matchSupplierExpense, purchaseSettlementCells, supplierExpenseAmounts, supplierExpenseSettlementCells } from '../services/supplierExpenseSettlement';
import { SupplierOffsetRecords } from './SupplierOffsetRecords';
import { SupplierAccountingSummary } from './SupplierAccountingSummary';
import { SupplierSettlementDetails, type SettlementJump, type SettlementRow } from './SupplierSettlementDetails';
import { ProductImport } from './ProductImport';
import { OpeningImport } from './OpeningImport';
import { FinancialToolbar } from './FinancialToolbar';
import { movementDetails, signedMovement } from '../services/inventoryMovements';
import { inventoryDocumentPermission, inventoryPagePermission } from '../../shared/inventory-permissions.mjs';
import { InventoryCountPreview } from './InventoryCountPreview';
import { InventorySearchPicker, PurchaseProductPicker } from './PurchaseProductPicker';
import { BusinessInvoiceDetails, type BusinessInvoiceSource } from './BusinessInvoiceDetails';
import { SupplierPaymentFunds } from './SupplierPaymentFunds';
import { dispatchInvoiceStatus } from '../services/dispatchInvoiceStatus';
import { purchaseInvoiceStatus } from '../services/purchaseInvoiceStatus';
import { PurchaseSourcePicker, PurchaseSourceDetails } from './PurchaseSourcePicker';
import { DispatchDocumentDetails } from './DispatchDocumentDetails';
import { PurchaseDocumentDetails } from './PurchaseDocumentDetails';
import { CustomerReturnDocumentDetails } from './CustomerReturnDocumentDetails';
import { ToolbarClear, ToolbarExport } from './ui';

const kinds: Record<string, string> = { opening: '期初库存', purchase: '采购入库', dispatch: '商品出库', customerReturn: '客户退货', supplierReturn: '供应商退货', repair: '修复回库', scrap: '报废', count: '盘点', reverse: '撤销' };
const statuses: Record<string, string> = { draft: '草稿', confirmed: '已确认', reversed: '已撤销', cancelled: '已取消', sellable: '可售', pending: '待处理', delivered: '已出库', scrapped: '已报废', supplierReturned: '已退供应商', '待核实': '待核实', '已付款': '已付款', '部分付款': '部分付款', '未付款': '未付款', '无需退款': '无需退款', '退款已到账': '退款已到账', '部分到账': '部分到账', '退款未到账': '退款未到账' };
const refundStatuses = { none: '无需退款', pending: '待退款', partial: '部分退款', refunded: '已退款' };
const today = () => new Date().toLocaleDateString('sv-SE');
const money = (value?: number) => value === undefined ? '' : value.toFixed(2);
const blankLine = (): InventoryLine => ({ productId: '', quantity: '1', unitPrice: '0', deviceIds: [], serials: [], sellable: '', pending: '' });
const permissionFor = (kind: string) => inventoryDocumentPermission(kind, 'save');
const confirmPermission = (kind: string) => inventoryDocumentPermission(kind, 'confirm');
function parseSerialInput(value: string) {
  const seen = new Set<string>();
  return value.split(/[,，；;/\r\n]+/).map(serial => ({ serial: serial.trim(), mac: '' })).filter(item => {
    if (!item.serial || seen.has(item.serial)) return false;
    seen.add(item.serial);
    return true;
  });
}
type ProductDraft = Omit<Partial<Product>, 'purchasePrice' | 'salePrice' | 'wholesalePrice' | 'warning'> & { scanSerials?: string[]; purchasePrice?: number | string; salePrice?: number | string; wholesalePrice?: number | string; warning?: number | string };
const blankProduct = (category = '', unit = '台', precision = 0): ProductDraft => ({ code: '', name: '', unit, precision, enabled: true, serialized: false, purchasePrice: 0, wholesalePrice: 0, salePrice: 0, warning: 0, category, specification: '' });
async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, { credentials: 'include', method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '请求失败');
  return result;
}

export function InventoryPanel({ incomingSettlementJump, onSettlementJumpConsumed, onCustomerRefund: _onCustomerRefund, employees, onChanged, onClient, onAddClient, onAddExpense, sourceId, sourceAsList = false, view, onFinancialSettlement, onViewChange: setView }: { incomingSettlementJump?: SettlementJump | null; onSettlementJumpConsumed?: () => void; onCustomerRefund?: (id: string) => void; employees: string[]; onFinancialSettlement?: (kind: 'purchase' | 'supplierReturn') => void; onAddClient?: (name: string, onCreated: (client: InventoryData['clients'][number]) => void, onClose: () => void) => void; onAddExpense?: (supplier?: string) => void; sourceId?: string; sourceAsList?: boolean; view: string; onViewChange: (view: string) => void; onChanged: () => void; onClient: (clientId: string, docId: string) => void }) {
  const isFinancial = ['financial', 'financialPurchase', 'financialReturns'].includes(view);
  const isReturnsView = ['customerReturns', 'supplierReturns', 'returns'].includes(view);
  const [returnPartyId, setReturnPartyId] = useState('');
  const [returnRefundStatus, setReturnRefundStatus] = useState('');
  const [returnFilterOpen, setReturnFilterOpen] = useState(false);
  const [data, setData] = useState<InventoryData | null>(null);
  const lineKeywords = useMemo(() => createInventoryLineKeywords(data?.products || [], data?.devices || []), [data?.products, data?.devices]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [category, setCategory] = useState('');
  const [settlementJump, setSettlementJump] = useState<SettlementJump | null>(null);
  const [returnKind, setReturnKind] = useState('');
  const [manageKind, setManageKind] = useState('');
  const [manageFilterOpen, setManageFilterOpen] = useState(false);
  const [profitKind, setProfitKind] = useState('');
  const [profitFilterOpen, setProfitFilterOpen] = useState(false);
  const [supplierDocuments, setSupplierDocuments] = useState<{ supplierId: string; kind: 'purchase' | 'supplierReturn'; unknownPayments?: boolean } | null>(null);
  const [documentStatistics, setDocumentStatistics] = useState<{ kind: string; statuses: string[]; label: string } | null>(null);
  const [stockFilter, setStockFilter] = useState<'pending' | 'warning' | 'positive' | 'zero' | null>(null);
  const [stockFilterOpen, setStockFilterOpen] = useState(false);
  const [movementProductId, setMovementProductId] = useState('');
  const [movementKind, setMovementKind] = useState('');
  const [movementFilterOpen, setMovementFilterOpen] = useState(false);
  const [deviceProductId, setDeviceProductId] = useState('');
  const [deviceBucket, setDeviceBucket] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [product, setProduct] = useState<ProductDraft | null>(null);
  const [productImportOpen, setProductImportOpen] = useState(false);
  const [openingImportOpen, setOpeningImportOpen] = useState(false);
  const [productMissingModel, setProductMissingModel] = useState(false);
  const [productSort, setProductSort] = useState('code-desc');
  const [supplierSort, setSupplierSort] = useState('name-asc');
  const [purchaseSupplierId, setPurchaseSupplierId] = useState('');
  const [purchasePaymentFilter, setPurchasePaymentFilter] = useState('');
  const [purchaseFilterOpen, setPurchaseFilterOpen] = useState(false);
  const [dispatchClientId, setDispatchClientId] = useState('');
  const [dispatchFilterOpen, setDispatchFilterOpen] = useState(false);
  const [stockProductId, setStockProductId] = useState('');
  const navigation = useNavigationSnapshot('inventory', {
    returnPartyId: [returnPartyId, setReturnPartyId], returnRefundStatus: [returnRefundStatus, setReturnRefundStatus],
    search: [search, setSearch], status: [status, setStatus], category: [category, setCategory],
    settlementJump: [settlementJump, setSettlementJump], returnKind: [returnKind, setReturnKind], manageKind: [manageKind, setManageKind],
    profitKind: [profitKind, setProfitKind], supplierDocuments: [supplierDocuments, setSupplierDocuments],
    documentStatistics: [documentStatistics, setDocumentStatistics], stockFilter: [stockFilter, setStockFilter],
    movementProductId: [movementProductId, setMovementProductId], movementKind: [movementKind, setMovementKind],
    deviceProductId: [deviceProductId, setDeviceProductId], deviceBucket: [deviceBucket, setDeviceBucket],
    start: [start, setStart], end: [end, setEnd], page: [page, setPage], pageSize: [pageSize, setPageSize],
    productMissingModel: [productMissingModel, setProductMissingModel], productSort: [productSort, setProductSort], supplierSort: [supplierSort, setSupplierSort],
    purchaseSupplierId: [purchaseSupplierId, setPurchaseSupplierId], purchasePaymentFilter: [purchasePaymentFilter, setPurchasePaymentFilter],
    dispatchClientId: [dispatchClientId, setDispatchClientId], stockProductId: [stockProductId, setStockProductId],
  });
  useEffect(() => { if (navigation.restoring) return; setReturnPartyId(''); setReturnRefundStatus(''); setReturnFilterOpen(false); }, [view, navigation.restoring]);
  useEffect(() => { if (!navigation.restoring) setPage(1); }, [returnPartyId, returnRefundStatus, navigation.restoring]);
  useEffect(() => { if (navigation.restoring) return; setProfitKind(''); setProfitFilterOpen(false); }, [view, navigation.restoring]);
  useEffect(() => { if (!navigation.restoring) setPage(1); }, [profitKind, navigation.restoring]);
  useEffect(() => { if (navigation.restoring) return; setMovementKind(''); setMovementFilterOpen(false); }, [view, navigation.restoring]);
  useEffect(() => { if (!navigation.restoring) setPage(1); }, [movementKind, navigation.restoring]);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [categoryEdit, setCategoryEdit] = useState<Partial<ProductCategory> | null>(null);
  const [categoryDelete, setCategoryDelete] = useState<ProductCategory | null>(null);
  const [supplier, setSupplier] = useState<{ id?: string; name: string; contact: string; phone: string } | null>(null);
  const [draft, setDraft] = useState<Partial<InventoryDocument> | null>(null);
  const [scannedProductIds, setScannedProductIds] = useState<string[]>([]);
  const [scanNoticeOpen, setScanNoticeOpen] = useState(false);
  useEffect(() => { if (!draft) setScannedProductIds([]); }, [draft]);
  const [clientAdding, setClientAdding] = useState(false);
  const [addedClients, setAddedClients] = useState<InventoryData['clients']>([]);
  const [supplierFromDraft, setSupplierFromDraft] = useState(false);
  const [productTargetLine, setProductTargetLine] = useState<number | null>(null);
  const [supplierPayment, setSupplierPayment] = useState<{ id: string; version: number; payable: number; amount: string; date: string; method: string; note: string; attachments: InventoryAttachment[] } | null>(null);
  const [paymentDelete, setPaymentDelete] = useState<{ paymentId: string; version: number; amount: number } | null>(null);
  const [fundsPurchase, setFundsPurchase] = useState<InventoryDocument | null>(null);
  const [fundsEdit, setFundsEdit] = useState<{ purchase: InventoryDocument; payment: SupplierPayment } | null>(null);
  const [refundAccountId, setRefundAccountId] = useState('');
  const [detail, setDetail] = useState<InventoryDocument | null>(null);
  const [expenseDetail, setExpenseDetail] = useState<SupplierExpense | null>(null);
  const [salePayment, setSalePayment] = useState<{ document: InventoryDocument; line: InventoryLine; accountId: string; method: string } | null>(null);
  const [purchasePayment, setPurchasePayment] = useState<{ document: InventoryDocument; line: InventoryLine; accountId: string; method: string } | null>(null);
  useEffect(() => { setPurchasePayment(null); }, [view, sourceId]);
  useEffect(() => { setSalePayment(null); }, [view, sourceId]);
  const [purchaseInvoiceId, setPurchaseInvoiceId] = useState('');
  const [purchaseInvoiceStatuses, setPurchaseInvoiceStatuses] = useState<Record<number, string>>({});
  const [invoiceSource, setInvoiceSource] = useState<BusinessInvoiceSource | null>(null);
  const [refund, setRefund] = useState<{ id?: string; refundId?: string; version?: number; sourceId?: string; clientId?: string; docId?: string; amount: string; date: string; method: string; note: string; attachments: InventoryAttachment[] } | null>(null);
  const [refundCancelId, setRefundCancelId] = useState<string | null>(null);
  const [refundDelete, setRefundDelete] = useState<{ id: string; amount?: number; version: number } | null>(null);
  useEffect(() => { setRefundDelete(null); }, [refund?.id]);
  const [decision, setDecision] = useState<{ document: InventoryDocument; action: 'confirm' | 'reverse' | 'cancel' | 'delete' } | null>(null);
  const [pendingCommand, setPendingCommand] = useState<{ fingerprint: string; operationId: string } | null>(null);
  const pointerStartedOnOverlay = useRef(false);
  const documentFileInput = useRef<HTMLInputElement>(null);
  const paymentFileInput = useRef<HTMLInputElement>(null);
  const refundFileInput = useRef<HTMLInputElement>(null);
  const can = (permission: string) => Boolean(data?.permissions.includes(permission));
  const load = useCallback(async () => { try { setData(await request<InventoryData>('/api/inventory')); } catch (cause) { setError((cause as Error).message); } }, []);
  useEffect(() => { if (data) setDetail(current => current ? data.documents.find(item => item.id === current.id) || null : null); }, [data]);
  useEffect(() => { void load(); const interval = window.setInterval(() => { void load(); }, 15000); return () => clearInterval(interval); }, [load]);
  useEffect(() => { if (!navigation.restoring) setPage(1); }, [view, search, status, category, returnKind, manageKind, start, end, pageSize, stockFilter, deviceProductId, movementProductId, purchaseSupplierId, purchasePaymentFilter, navigation.restoring]);
  useEffect(() => { if (navigation.restoring) return; setStart(''); setEnd(''); setStockFilterOpen(false); if (view !== 'movements') setMovementProductId(''); }, [view, navigation.restoring]);
  useEffect(() => { if (!navigation.restoring && view !== 'purchase') { setPurchaseSupplierId(''); setPurchasePaymentFilter(''); setPurchaseFilterOpen(false); } }, [view, navigation.restoring]);
  useEffect(() => { if (navigation.restoring) return; setCategory(''); setSettlementJump(null); setReturnKind(''); setManageKind(''); }, [view, navigation.restoring]);
  useEffect(() => {
    if (!incomingSettlementJump || navigation.restoring) return;
    setSettlementJump(incomingSettlementJump);
    onSettlementJumpConsumed?.();
  }, [incomingSettlementJump, navigation.restoring, onSettlementJumpConsumed]);
  useEffect(() => { if (!navigation.restoring && view !== 'stock') setStockFilter(null); }, [view, navigation.restoring]);
  useEffect(() => { if (navigation.restoring) return; if (view !== 'stock') setStockProductId(''); if (view !== 'products') setProductMissingModel(false); }, [view, navigation.restoring]);
  useEffect(() => { if (!navigation.restoring) setPage(1); }, [productMissingModel, productSort, stockProductId, navigation.restoring]);
  useEffect(() => { if (!navigation.restoring) setPage(1); }, [supplierSort, navigation.restoring]);
  useEffect(() => { if (!navigation.restoring) setPage(1); }, [dispatchClientId, navigation.restoring]);
  useEffect(() => { if (navigation.restoring) return; setDispatchClientId(''); setDispatchFilterOpen(false); }, [view, navigation.restoring]);
  useEffect(() => { if (!navigation.restoring && view === 'suppliers') setStatus(''); }, [view, navigation.restoring]);
  useEffect(() => { if (!navigation.restoring && view !== 'devices') { setDeviceProductId(''); setDeviceBucket(''); } }, [view, navigation.restoring]);
  useEffect(() => { if (!navigation.restoring) setSupplierDocuments(current => current && view === (current.kind === 'purchase' ? 'purchase' : 'supplierReturns') ? current : null); }, [view, navigation.restoring]);
  useEffect(() => { if (!navigation.restoring) setDocumentStatistics(current => current && view === (current.kind === 'customerReturn' ? 'customerReturns' : current.kind === 'supplierReturn' ? 'supplierReturns' : current.kind) ? current : null); }, [view, navigation.restoring]);
  useEffect(() => { setSupplierFromDraft(false); }, [draft?.id, draft?.kind]);
  useEffect(() => { setProductTargetLine(null); }, [draft?.id, draft?.kind]);
  useEffect(() => { setSupplierPayment(null); }, [view, sourceId]);
  useEffect(() => { setInvoiceSource(null); }, [view, sourceId]);
  useEffect(() => { setPurchaseInvoiceId(''); }, [view, sourceId]);
  useEffect(() => { setPurchaseInvoiceStatuses({}); }, [purchaseInvoiceId]);
  useEffect(() => { setPaymentDelete(null); }, [supplierPayment?.id]);
  useEffect(() => { if (!navigation.restoring) { setSearch(''); setStatus(''); } setDetail(null); setDraft(null); setProduct(null); setProductImportOpen(false); setOpeningImportOpen(false); setCategoriesOpen(false); setCategoryEdit(null); setCategoryDelete(null); setSupplier(null); setRefund(null); setDecision(null); setError(''); }, [view, sourceId, navigation.restoring]);
  useEffect(() => {
    if (!sourceId || !data) return;
    if (sourceAsList) {
      if (!navigation.restoring) {
        setSearch(sourceId); setStatus(''); setStart(''); setEnd(''); setPage(1);
        setPurchaseSupplierId(''); setPurchasePaymentFilter(''); setDispatchClientId('');
        setSupplierDocuments(null); setDocumentStatistics(null);
      }
    } else setDetail(data.documents.find(item => item.id === sourceId) || null);
  }, [sourceId, sourceAsList, navigation.restoring, data]);
  async function command<T = InventoryDocument>(type: string, payload: unknown): Promise<T | null> {
    const fingerprint = JSON.stringify({ type, data: payload });
    const operationId = pendingCommand?.fingerprint === fingerprint ? pendingCommand.operationId : randomUUID();
    setPendingCommand({ fingerprint, operationId }); setBusy(true); setError('');
    try {
      const result = await request<{ result: T; approvalRequested?: boolean }>('/api/inventory/commands', { type, data: payload, operationId });
      if (result.approvalRequested) { window.dispatchEvent(new Event('finance-approval-changed')); window.alert('付款申请已提交，审核审批完成后由出纳登记付款；本次尚未记账。'); }
      setPendingCommand(null);
      if (type === 'supplierRefund.delete') {
        setRefund(null);
        setRefundDelete(null);
      }
      await load(); onChanged(); return result.result;
    }
    catch (cause) { setError((cause as Error).message); return null; } finally { setBusy(false); }
  }
  function newDocument(kind: string) { setError(''); setDraft({ kind, date: today(), lines: [{ ...blankLine(), ...(kind === 'count' ? { sellable: '', pending: '' } : {}) }], mode: 'linked', bucket: kind === 'customerReturn' ? 'pending' : 'sellable', employee: '', note: '', freight: 0, attachments: [] }); }
  async function deleteMaster(type: 'product' | 'supplier', item: { id: string; name: string; version?: number }) {
    if (busy || !window.confirm(`确定删除${type === 'product' ? '商品' : '供应商'}“${item.name}”吗？`)) return;
    await command(`${type}.delete`, { id: item.id, ...(type === 'product' ? { version: item.version } : {}) });
  }
  function returnSuppliers(lines: InventoryLine[] = []) {
    const productIds = [...new Set(lines.map(line => line.productId).filter(Boolean))];
    return (data?.suppliers || []).filter(supplier => productIds.every(productId => data?.documents.some(doc => doc.kind === 'purchase' && doc.status === 'confirmed' && doc.supplierId === supplier.id && doc.lines.some(line => line.productId === productId))));
  }
  function returnSources(lines: InventoryLine[] = []) {
    const productIds = [...new Set(lines.map(line => line.productId).filter(Boolean))];
    return (data?.documents || []).filter(doc => doc.kind === 'dispatch' && doc.status === 'confirmed' && productIds.every(productId => doc.lines.some(line => line.productId === productId)));
  }
  function changeLine(index: number, patch: Partial<InventoryLine>) {
    setDraft(current => {
      if (!current) return null;
      const lines = current.lines?.map((line, i) => i === index ? { ...line, ...patch } : line);
      const supplierId = current.kind === 'supplierReturn' && !returnSuppliers(lines).some(supplier => supplier.id === current.supplierId) ? '' : current.supplierId;
      const clearSource = current.kind === 'customerReturn' && !returnSources(lines).some(source => source.id === current.sourceId);
      return { ...current, lines, supplierId, ...(clearSource ? { sourceId: '', clientId: '', feeDocId: '' } : {}) };
    });
  }
  function selectProduct(index: number, id: string) { setScannedProductIds(current => current.filter(productId => productId !== id)); const item = data?.products.find(row => row.id === id); changeLine(index, { productId: id, quantity: item?.serialized ? '1' : '1', unitPrice: String(draft?.kind === 'dispatch' ? item?.salePrice || 0 : item?.purchasePrice || 0), deviceIds: [], serials: [], purchaseSources: [] }); }
  function scanDispatchProduct(index: number, code: string) {
    if (!data || !draft) return false;
    const matches = data.devices.filter(device => [device.serial, device.mac].some(value => value?.trim().toLocaleLowerCase() === code.toLocaleLowerCase()));
    if (!matches.length) {
      if (!draft.lines?.[index]?.productId) return false;
      setError('');
      setScanNoticeOpen(true);
      return true;
    }
    const device = matches[0];
    const item = data.products.find(product => product.id === device.productId);
    if (matches.length !== 1 || !item?.enabled || !item.serialized || device.state !== 'sellable') {
      setError('该序列号存在重复、商品停用或设备不在可售库存，不能出库');
      return true;
    }
    setScannedProductIds(current => current.includes(item.id) ? current : [...current, item.id]);
    setDraft(current => {
      if (!current) return current;
      const lines = [...(current.lines || [])];
      if (lines.some(line => line.deviceIds.includes(device.id))) return current;
      const existing = lines.findIndex(line => line.productId === item.id);
      const target = existing >= 0 ? existing : !lines[index]?.productId ? index : lines.length;
      const line = lines[target] || { productId: '', quantity: '1', deviceIds: [], serials: [] };
      const deviceIds = [...line.deviceIds, device.id];
      lines[target] = { ...line, productId: item.id, deviceIds, quantity: String(deviceIds.length), serials: [], unitPrice: existing >= 0 ? line.unitPrice : String(item.salePrice || 0) };
      return { ...current, lines };
    });
    setError('');
    return true;
  }
  function sourceSelected(id: string) {
    const source = data?.documents.find(item => item.id === id);
    setDraft(current => {
      if (!current) return null;
      if (!source) return { ...current, sourceId: '', clientId: '', feeDocId: '' };
      const selected = current.lines?.filter(line => line.productId);
      return { ...current, sourceId: id, clientId: source.clientId, feeDocId: source.feeDocId, lines: selected?.length ? selected.map(line => ({ ...line, deviceIds: [] })) : source.lines.map(line => ({ ...blankLine(), productId: line.productId, quantity: String(line.quantity) })) };
    });
  }
  function customerReturnError(document: Partial<InventoryDocument>) {
    const source = data?.documents.find(item => item.id === document.sourceId && item.kind === 'dispatch' && item.status === 'confirmed');
    if (!source) return '请选择有效的原出库单';
    for (const line of document.lines || []) {
      const original = source.lines.find(item => item.productId === line.productId);
      const scale = 1000;
      const returned = data!.documents
        .filter(item => item.kind === 'customerReturn' && item.sourceId === source.id && item.status === 'confirmed')
        .flatMap(item => item.lines)
        .filter(item => item.productId === line.productId)
        .reduce((sum, item) => sum + Math.round(Number(item.quantity) * scale), 0);
      const requested = Math.round(Number(line.quantity) * scale);
      if (!original || returned + requested > Math.round(Number(original.quantity) * scale)) {
        return `${name(line.productId)}已无可退销售数量，不能保存退货草稿`;
      }
    }
    return '';
  }
  async function saveDocumentDraft(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft && ['purchase', 'supplierReturn'].includes(draft.kind || '') && !draft.supplierId) { setError('请从列表中选择供应商'); return; }
    if (draft?.lines?.some(line => !line.productId)) { setError('请从列表中选择商品'); return; }
    if (draft?.kind === 'customerReturn') {
      const validationError = customerReturnError(draft);
      if (validationError) { setError(validationError); return; }
    }
    if (draft?.kind === 'dispatch') {
      for (const line of draft.lines || []) {
        const product = data?.products.find(item => item.id === line.productId);
        if (product?.serialized || !line.purchaseSources?.length) continue;
        const total = line.purchaseSources.reduce((sum, source) => sum + Number(source.quantity), 0);
        if (Math.abs(total - Number(line.quantity)) > 0.000001) { setError('采购来源分配数量必须等于出库数量'); return; }
      }
    }
    if (draft && await command('document.save', { ...draft, ...(draft.kind === 'dispatch' ? { sourceCosting: true } : {}) })) setDraft(null);
  }
  async function upload(files: File | File[], target: 'document' | 'payment' | 'refund' = 'document', paymentId?: string) {
    setBusy(true);
    setError('');
    try {
      for (const file of Array.isArray(files) ? files : [files]) {
      const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file); });
      const uploaded = await request<{ attachment: { id: string; name: string; url: string } }>('/api/uploads', { name: file.name, mime: file.type, dataUrl });
      if (target === 'payment' && paymentId && supplierPayment) {
        const document = data?.documents.find(item => item.id === supplierPayment.id);
        if (!document) throw new Error('采购单不存在，请刷新');
        await command('supplierPayment.attach', { id: document.id, version: document.version, paymentId, attachments: [uploaded.attachment] });
      } else if (target === 'payment') setSupplierPayment(current => current ? { ...current, attachments: [...current.attachments, uploaded.attachment] } : current);
      else if (target === 'refund') setRefund(current => current ? { ...current, attachments: [...current.attachments, uploaded.attachment] } : current);
      else setDraft(current => current ? { ...current, attachments: [...(current.attachments || []), uploaded.attachment] } : current);
      }
    } catch (cause) { setError((cause as Error).message); } finally { setBusy(false); }
  }
  if (!data) return <section className="inventory-page"><p role="status">{error || '正在读取进销存…'}</p><button onClick={() => { void load(); }}><RefreshCw size={16} />重新加载</button></section>;
  const eligibleSuppliers = draft?.kind === 'supplierReturn' ? returnSuppliers(draft.lines) : data.suppliers;
  function openSupplierDocuments(supplierId: string, kind: 'purchase' | 'supplierReturn', unknownPayments = false, from = '', to = '') {
    if (isFinancial) {
      setSettlementJump({ kind, supplierId, unknown: unknownPayments, start: from, end: to });
      onFinancialSettlement?.(kind);
      return;
    }
    setSupplierDocuments({ supplierId, kind, unknownPayments });
    setDocumentStatistics(null);
    setStart(''); setEnd(''); setPage(1);
    setView(kind === 'purchase' ? 'purchase' : 'supplierReturns');
  }
  function documentCount(kind: string, selectedStatuses: string[], label: string) {
    const count = data!.documents.filter(item => item.kind === kind && selectedStatuses.includes(item.status)).length;
    return count > 0 ? <button type="button" className="inventory-count-link" aria-label={`${kinds[kind]}${label}，${count}笔`} onClick={() => {
      setSupplierDocuments(null);
      setDocumentStatistics({ kind, statuses: selectedStatuses, label });
      setStart(''); setEnd(''); setPage(1);
      setView(kind === 'customerReturn' ? 'customerReturns' : kind === 'supplierReturn' ? 'supplierReturns' : kind);
    }}>{count}</button> : 0;
  }
  function openSummaryView(target: string, filter: 'pending' | 'warning' | null = null) {
    setSearch(''); setStatus(''); setCategory(''); setStart(''); setEnd(''); setPage(1);
    setSupplierDocuments(null); setDocumentStatistics(null); setStockFilter(filter);
    setView(target);
  }
  const summaryLink = (label: string, value: number, target: string, filter: 'pending' | 'warning' | null = null) =>
    <div key={label}><dt>{label}</dt><dd><button type="button" className="inventory-count-link" aria-label={`${label}，${value}`} onClick={() => openSummaryView(target, filter)}>{value}</button></dd></div>;
  if (!isFinancial && !can(inventoryPagePermission(view))) return <section className="inventory-page"><p role="status">无权查看此进销存页面</p></section>;
  if (isFinancial && !can('inventoryCost')) return <section className="inventory-page"><p role="status">无权查看供应商财务数据</p></section>;
  if (view === 'summary' && !detail && !sourceId) return <section className="inventory-page inventory-summary"><div className="supplier-accounting-header"><h3>统计概览</h3></div><dl className="inventory-statistics">{[
    ['可售库存', data.balances.reduce((sum, item) => sum + item.sellable, 0)],
    ...(can('inventoryCost') ? [['库存价值', money(data.balances.reduce((sum, item) => sum + (item.value || 0), 0))]] : []),
  ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>).reduce<React.ReactNode[]>((result, item, index) => index === 0 ? [summaryLink('商品种类', data.products.length, 'products'), summaryLink('供应商', data.suppliers.length, 'suppliers'), summaryLink('库存数量', data.balances.reduce((sum, balance) => sum + balance.quantity, 0), 'stock'), item, summaryLink('待处理库存', data.balances.reduce((sum, balance) => sum + balance.pending, 0), 'stock', 'pending'), summaryLink('待确认草稿', data.documents.filter(document => document.status === 'draft').length, 'drafts'), summaryLink('库存预警商品', data.products.filter(product => product.enabled && (data.balances.find(balance => balance.productId === product.id)?.sellable || 0) <= product.warning).length, 'stock', 'warning')] : [...result, item], [])}</dl><h3>单据统计</h3><ScrollableRecords className="inventory-table-wrap"><table><thead><tr><th>业务</th><th>草稿</th><th>已确认</th><th>已取消 / 撤销</th></tr></thead><tbody>{['purchase', 'dispatch', 'customerReturn', 'supplierReturn'].map(kind => <tr key={kind}><td>{kinds[kind]}</td><td>{documentCount(kind, ['draft'], '草稿')}</td><td>{documentCount(kind, ['confirmed'], '已确认')}</td><td>{documentCount(kind, ['cancelled', 'reversed'], '已取消 / 撤销')}</td></tr>)}</tbody></table></ScrollableRecords></section>;
  const name = (id: string) => data.products.find(item => item.id === id)?.name || id;
  const client = (id?: string) => data.clients.find(item => item.id === id)?.company || id || '';
  const operator = (id?: string) => id ? data.operators?.find(item => item.id === id)?.name || id : '未记录';
  const documentOperator = (document: InventoryDocument) => operator(document.updatedBy || document.confirmedBy || document.createdBy);
  const documents = data.documents.filter(item => (!sourceAsList || !sourceId || search !== sourceId || item.id === sourceId) && (view === 'drafts' ? item.status === 'draft' : view === 'customerReturns' ? item.kind === 'customerReturn' : view === 'supplierReturns' ? item.kind === 'supplierReturn' : view === 'returns' ? ['customerReturn', 'supplierReturn'].includes(item.kind) : view === 'manage' ? ['opening', 'count', 'repair', 'scrap'].includes(item.kind) : item.kind === view)
    && (!supplierDocuments || item.supplierId === supplierDocuments.supplierId && item.kind === supplierDocuments.kind && item.status === 'confirmed' && (!supplierDocuments.unknownPayments || purchaseSettlement(item)?.paid === undefined))
    && (!documentStatistics || item.kind === documentStatistics.kind && documentStatistics.statuses.includes(item.status)));
  let columns: string[] = [];
  let rows: (SettlementRow & { party?: 'customer' | 'supplier'; cellLinks?: Partial<Record<number, () => void>> })[] = [];
  const icon = (label: string, callback: () => void, graphic: React.ReactNode) => <button type="button" title={label} aria-label={label} disabled={busy} onClick={callback}>{graphic}</button>;
  const openStockDetails = (product: Product, bucket = '') => {
    if (product.serialized) { setDeviceProductId(product.id); setDeviceBucket(bucket || 'stock'); setView('devices'); }
    else { setMovementProductId(product.id); setView('movements'); }
  };
  const docActions = (item: InventoryDocument) => <div className="inventory-actions">
    {icon('详情', () => setDetail(item), <Eye size={16} />)}
    {item.kind === 'dispatch' && item.status === 'confirmed' && can('inventoryExport') && icon('打印 / 导出 PDF', () => printDispatch(item, data, documentOperator(item), can('inventorySalePrice')), <Printer size={16} />)}
    {['draft', 'reversed'].includes(item.status) && can(permissionFor(item.kind)) && icon('编辑', () => setDraft({ ...item, freight: (item.freight || 0) / 100, lines: item.lines.map(line => ({ ...line, sellable: String((line.countedSellable || 0) / 1000), pending: String((line.countedPending || 0) / 1000) })) }), <Pencil size={16} />)}
    {item.status === 'draft' && can(confirmPermission(item.kind)) && icon('确认单据', () => setDecision({ document: item, action: 'confirm' }), <Check size={16} />)}
    {item.status === 'draft' && can(inventoryDocumentPermission(item.kind, 'cancel')) && icon('取消草稿', () => setDecision({ document: item, action: 'cancel' }), <X size={16} />)}
    {item.status === 'cancelled' && can(inventoryDocumentPermission(item.kind, 'delete')) && icon('删除已取消单据', () => setDecision({ document: item, action: 'delete' }), <Trash2 size={16} />)}
    {item.status === 'confirmed' && ['purchase', 'dispatch', 'customerReturn'].includes(item.kind) && can(inventoryDocumentPermission(item.kind, 'reverse')) && icon('撤销', () => setDecision({ document: item, action: 'reverse' }), <Undo2 size={16} />)}
  </div>;
  if (view === 'products') {
    columns = ['编号', '分类', '商品名称', '型号', '单位', '可售', '待处理', '状态', ...(can('inventoryCost') ? ['默认采购价'] : []), ...(can('inventorySalePrice') ? ['批发价', '销售价'] : []), '操作员'];
    rows = data.products.map(item => ({ id: item.id, status: item.enabled ? 'enabled' : 'disabled', cells: [item.code, item.category, item.name, item.specification, item.unit, data.balances.find(row => row.productId === item.id)?.sellable || 0, data.balances.find(row => row.productId === item.id)?.pending || 0, item.enabled ? '启用' : '停用', ...(can('inventoryCost') ? [money(item.purchasePrice)] : []), ...(can('inventorySalePrice') ? [money(item.wholesalePrice || 0), money(item.salePrice)] : []), operator(item.updatedBy || item.createdBy)], action: <div className="inventory-actions">{can('inventoryProducts') && icon('编辑商品', () => setProduct(item), <Pencil size={16} />)}{can('inventoryProductDelete') && icon('删除商品', () => { void deleteMaster('product', item); }, <Trash2 size={16} />)}</div> }));
    columns.push('序列号管理');
    rows.forEach(row => {
      const item = data.products.find(product => product.id === row.id)!;
      row.cells.push(item.serialized ? '开启' : '关闭');
      const openProductStock = (pending: boolean) => { setSearch(''); setStatus(''); setStockProductId(item.id); setStockFilter(pending ? 'pending' : null); setView('stock'); };
      row.cellLinks = { 5: () => openProductStock(false), 6: () => openProductStock(true) };
    });
  } else if (view === 'suppliers') {
    columns = ['供应商', '联系人', '电话']; rows = [...data.suppliers].sort((a, b) => Array.from(a.name).length - Array.from(b.name).length || a.name.localeCompare(b.name, 'zh-CN')).map(item => {
      const hasConfirmedPurchase = data.documents.some(document => document.kind === 'purchase' && document.status === 'confirmed' && (document.supplierId === item.id || document.supplierName === item.name));
      return { id: item.id, cells: [item.name, item.contact, item.phone], action: <div className="inventory-actions">{hasConfirmedPurchase && icon('关联采购', () => { setSupplierDocuments({ supplierId: item.id, kind: 'purchase' }); setSearch(''); setView('purchase'); }, <Eye size={16} />)}{can('inventorySupplierManage') && icon('编辑供应商', () => setSupplier(item), <Pencil size={16} />)}{can('inventorySupplierDelete') && icon('删除供应商', () => { void deleteMaster('supplier', item); }, <Trash2 size={16} />)}</div> };
    });
  } else if (view === 'stock') {
    columns = ['商品名称', '型号', '单位', '总量', '可售', '待处理', '预警下限', '预警', ...(can('inventoryCost') ? ['平均成本', '库存价值'] : [])];
    rows = data.products.filter(item => {
      const b = data.balances.find(row => row.productId === item.id);
      return (!stockProductId || item.id === stockProductId) && (!category || item.category === category) && (stockFilter === 'pending' ? (b?.pending || 0) > 0 : stockFilter === 'warning' ? item.enabled && (b?.sellable || 0) <= item.warning : stockFilter === 'positive' ? (b?.quantity || 0) > 0 : stockFilter === 'zero' ? !b?.quantity : true);
    }).map(item => {
      const b = data.balances.find(row => row.productId === item.id);
      return { id: item.id, cells: [item.name, item.specification, item.unit, b?.quantity || 0, b?.sellable || 0, b?.pending || 0, item.warning, item.enabled && (b?.sellable || 0) <= item.warning ? '需补货' : '-', ...(can('inventoryCost') ? [money(b?.averageCost || 0), money(b?.value || 0)] : [])], cellLinks: { 3: () => openStockDetails(item), 4: () => openStockDetails(item, 'sellable'), 5: () => openStockDetails(item, 'pending') }, action: <div className="inventory-actions">{icon('查看库存流水', () => { setMovementProductId(item.id); setView('movements'); }, <ListTree size={16} />)}{item.serialized && icon('设备明细', () => openStockDetails(item), <Eye size={16} />)}</div> };
    });
  } else if (view === 'movements') {
    columns = ['确认时间', '商品名称', '型号', '业务类型', '客户/供应商', '单据', '数量变动', '变动后库存', ...(can('inventoryCost') ? ['库存成本变动'] : []), '操作员'];
    rows = data.movements.filter(item => {
      const details = movementDetails(data, item);
      return (!movementKind || item.kind === movementKind) && (!search.trim() || details.keywords.includes(search.trim().toLocaleLowerCase()));
    }).map(item => {
      const details = movementDetails(data, item);
      return { id: item.id, date: details.date, cells: [new Date(item.createdAt).toLocaleString('zh-CN'), details.product?.name || name(item.productId), details.product?.specification || '-', kinds[item.kind] || item.kind, details.party, item.documentId, signedMovement(item.quantity), item.balance, ...(can('inventoryCost') ? [item.value === undefined ? '' : signedMovement(item.value, true)] : []), operator(item.userId)], action: details.document ? icon('来源单据', () => setDetail(details.document!), <Eye size={16} />) : undefined };
    });
  } else if (view === 'devices') {
    columns = ['商品', '型号', '序列号', 'MAC', '状态', '出库客户', '出库日期', '出库单号', '操作员'];
    rows = data.devices.filter(item => (!deviceProductId || item.productId === deviceProductId) && (!deviceBucket || (deviceBucket === 'stock' ? ['sellable', 'pending'].includes(item.state) : item.state === deviceBucket))).map(item => {
      const dispatch = item.state === 'delivered' ? data.documents.find(document => document.id === item.dispatchId && document.kind === 'dispatch' && document.status === 'confirmed') : undefined;
      return {
        id: item.id, status: item.state, date: dispatch?.date,
        cells: [name(item.productId), data.products.find(product => product.id === item.productId)?.specification || '', item.serial, item.mac, statuses[item.state] || item.state, dispatch ? client(dispatch.clientId) || '-' : '-', dispatch?.date || '-', dispatch ? recordNumber(dispatch) : '-', dispatch ? operator(dispatch.confirmedBy) : '-'],
        cellLinks: dispatch ? { ...(dispatch.clientId ? { 5: () => onClient(dispatch.clientId!, '') } : {}), 7: () => setDetail(dispatch) } : undefined,
      };
    });
  } else if (view === 'profitLoss') {
    columns = ['日期', '业务', '来源单据', '商品 / 型号', '客户 / 供应商', '发生原因', '关联退款记录', '损益', '操作员'];
    rows = (data.profitLoss || []).filter(item => !profitKind || item.kind === profitKind).map(item => {
      const context = profitLossContext(data, item);
      return { id: item.id, date: item.date, cells: [item.date, kinds[item.kind] || item.kind, item.documentId, context.product, context.party, context.reason, item.refundId || '—', signedMovement(item.amount, true), operator(item.createdBy)],
        action: context.document ? icon('来源单据', () => setDetail(context.document!), <Eye size={16} />) : undefined };
    });
  } else if (isFinancial) {
    if (can('inventoryCost')) for (const doc of data.documents) {
      if (!['purchase', 'supplierReturn'].includes(doc.kind)) continue;
      const purchase = purchaseSettlement(doc);
      const amounts = purchase
        ? { total: purchase.payable, paid: purchase.paid, offset: supplierOffsetAmount(doc), remaining: purchase.debt }
        : { total: doc.receivable || 0, paid: doc.received || 0, offset: supplierOffsetAmount(doc), remaining: supplierReturnRemaining(doc) };
      if (purchase) rows.push({ id: doc.id, party: 'supplier', date: doc.date, cells: purchaseSettlementCells(doc.supplierName || '', recordNumber(doc), amounts), action: <div className="inventory-actions">{icon('采购单详情', () => setDetail(doc), <Eye size={16} />)}{icon('付款明细', () => { setError(''); setSupplierPayment({ id: doc.id, version: doc.version, payable: purchase.payable, amount: '', date: today(), method: '', note: '', attachments: [] }); }, <Plus size={16} />)}</div> });
      if (doc.kind === 'supplierReturn' && doc.status === 'confirmed') {
        const remaining = supplierReturnRemaining(doc);
        const openRefund = () => { setError(''); setRefundAccountId(''); setRefund({ id: doc.id, amount: remaining ? String(remaining) : '', date: today(), method: '', note: '', attachments: [] }); };
        rows.push({ id: doc.id, party: 'supplier', date: doc.date, cells: [doc.supplierName || '', recordNumber(doc), money(doc.receivable), money(doc.received), money(supplierOffsetAmount(doc)), money(remaining)], action: <div className="inventory-actions">{icon('退款明细', openRefund, <Eye size={16} />)}{can('supplierRefundCreate') && remaining > 0 && icon('登记供应商退款到账', openRefund, <Plus size={16} />)}</div> });
      }
      const settlementRow = rows.find(row => row.id === doc.id);
      if (settlementRow) settlementRow.settlementAmounts = amounts;
    }
    // 手工成本（供应商费用单据）与采购单同列显示；没有采购退货，退货冲抵恒为 0。
    if (can('inventoryCost')) for (const expense of data.supplierExpenses || []) {
      const supplier = matchSupplierExpense(expense, data.suppliers);
      const amounts = supplierExpenseAmounts(expense);
      rows.push({
        id: expense.id, party: 'supplier', settlementSource: 'supplierExpense', date: expense.createdAt.slice(0, 10),
        cells: supplierExpenseSettlementCells(supplier.label, expense.costType, recordNumber(expense), amounts),
        cellLinks: { 2: () => { setError(''); setExpenseDetail(expense); } },
        settlementAmounts: amounts,
      });
    }
  } else if (view === 'dispatch') {
    columns = ['单号', '日期', '客户', '出库模式', '商品数量', ...(can('inventoryCost') ? ['成本'] : []), ...(can('inventorySalePrice') ? ['销售金额'] : []), '客户发票状态', '状态', '操作员'];
    const query = search.trim().toLocaleLowerCase();
    rows = documents.filter(item => {
      if (dispatchClientId && item.clientId !== dispatchClientId) return false;
      const keywords = [item.id, recordNumber(item), client(item.clientId), dispatchModeKeywords(item.mode), ...lineKeywords(item.lines)].join(' ').toLocaleLowerCase();
      return !query || keywords.includes(query);
    }).map(item => ({
      id: item.id, date: item.date, status: item.status,
      cells: [recordNumber(item), item.date, client(item.clientId), dispatchModeLabel(item.mode), item.lines.reduce((sum, line) => sum + Number(line.quantity), 0),
        ...(can('inventoryCost') ? [money(item.status === 'confirmed' ? item.lines.reduce((sum, line) => sum + (line.cost || 0), 0) / 100 : undefined)] : []),
        ...(can('inventorySalePrice') ? [item.mode === 'sale' ? money(item.lines.reduce((sum, line) => sum + Math.round(Number(line.quantity) * Number(line.unitPrice || 0) * 100), 0) / 100) : '—'] : []), dispatchInvoiceStatus(item, data.invoiceEntries || []), statuses[item.status], documentOperator(item)],
      cellLinks: item.status === 'confirmed' && can('invoiceLedgerCreate') ? { [5 + Number(can('inventoryCost')) + Number(can('inventorySalePrice'))]: () => { setError(''); setPurchaseInvoiceId(item.id); } } : item.status === 'draft' && can(permissionFor(item.kind)) ? { [5 + Number(can('inventoryCost')) + Number(can('inventorySalePrice'))]: () => { setError(''); setDraft({ ...item, freight: (item.freight || 0) / 100 }); } } : undefined,
      action: docActions(item),
    }));
  } else if (isReturnsView) {
    const customer = view !== 'supplierReturns';
    const showAmounts = can(customer ? 'inventorySalePrice' : 'inventoryCost');
    columns = ['单号', '日期', customer ? '客户' : '供应商', '商品数量', ...(customer && can('inventoryCost') ? ['成本'] : []), ...(showAmounts ? customer ? ['应退金额', '已退款', '待退款'] : ['应退金额', '已冲抵', '已到账', '待到账'] : []), '单据状态', ...(showAmounts ? ['退款状态'] : []), '操作员'];
    const query = search.trim().toLocaleLowerCase();
    rows = documents.filter(item => {
      if (returnPartyId && (customer ? item.clientId : item.supplierId) !== returnPartyId) return false;
      const keywords = [item.id, item.sourceId, item.feeDocId, item.supplierName, client(item.clientId), ...lineKeywords(item.lines)].join(' ').toLocaleLowerCase();
      return !query || keywords.includes(query);
    }).map(item => {
      const active = item.status === 'confirmed';
      const remaining = customer ? item.refundable || 0 : supplierReturnRemaining(item);
      const settled = customer ? item.refunded || 0 : (item.received || 0) + supplierOffsetAmount(item);
      const refundStatus = !active ? '未生效' : customer ? refundStatuses[item.refundStatus || 'none'] : !(item.receivable || 0) ? '无需退款' : !remaining ? '已结清' : settled > 0 ? '部分结清' : '待到账';
      return {
        id: item.id, date: item.date, status: item.status,
        cells: [recordNumber(item), item.date, customer ? client(item.clientId) : item.supplierName || data.suppliers.find(supplier => supplier.id === item.supplierId)?.name || '', item.lines.reduce((sum, line) => sum + Number(line.quantity), 0),
          ...(customer && can('inventoryCost') ? [active ? money(item.lines.reduce((sum, line) => sum + (line.cost || 0), 0) / 100) : '—'] : []),
          ...(showAmounts ? customer ? [active ? money(item.refundAmount ?? settled + remaining) : '—', active ? money(settled) : '—', active ? money(remaining) : '—'] : [active ? money(item.receivable || 0) : '—', active ? money(supplierOffsetAmount(item)) : '—', active ? money(item.received || 0) : '—', active ? money(remaining) : '—'] : []),
          statuses[item.status], ...(showAmounts ? [refundStatus] : []), documentOperator(item)],
        action: docActions(item),
      };
    }).filter(row => !returnRefundStatus || row.cells[columns.indexOf('退款状态')] === returnRefundStatus);
  } else if (view === 'manage') {
    columns = ['单号', '业务', '日期', '摘要', '明细项数', '状态', ...(can('inventoryCost') ? ['成本'] : []), '操作员'];
    rows = documents.filter(item => !search.trim() || [item.id, item.recordNumber, item.note, documentOperator(item), ...item.lines.flatMap(line => {
      const product = data.products.find(product => product.id === line.productId);
      return [line.productName, product?.name, product?.specification];
    })].join(' ').toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())).map(item => {
      const first = item.lines[0];
      const product = data.products.find(product => product.id === first?.productId);
      const summary = first ? [product?.name || first.productName, product?.specification, item.lines.length > 1 ? `等${item.lines.length}项` : ''].filter(Boolean).join(' · ') : '—';
      return { id: item.id, date: item.date, status: item.status, cells: [recordNumber(item), item.kind === 'repair' ? '修复回库' : kinds[item.kind], item.date, summary, item.lines.length, statuses[item.status], ...(can('inventoryCost') ? [item.status === 'confirmed' ? money(item.lines.reduce((sum, line) => sum + (line.cost || 0), 0) / 100) : '—'] : []), documentOperator(item)], action: docActions(item) };
    });
  } else {
    const customerReturnView = view === 'customerReturns' || view === 'returns';
    columns = ['单号', '业务', '日期', view === 'purchase' ? '供应商' : view === 'dispatch' || customerReturnView ? '客户' : '供应商', '商品数量', '状态', ...(customerReturnView && can('inventorySalePrice') ? ['客户退款状态', '已退款', '待退款'] : []), ...(view === 'purchase' ? [...(can('inventoryCost') ? ['采购金额'] : []), '付款状态', '发票状态'] : can('inventoryCost') ? ['成本'] : []), '版本', '操作员'];
    rows = documents.map(item => {
      const settlement = item.kind === 'purchase' ? purchaseSettlement(item) : null;
      const paymentStatus = settlement?.paid === undefined ? '待核实' : settlement.debt === 0 ? '已付款' : settlement.paid > 0 ? '部分付款' : '未付款';
      const amount = item.lines.reduce((sum, line) => sum + Math.round(Number(line.quantity) * Number(line.unitPrice || 0) * 100), 0) / 100;
return { id: item.id, date: item.date, status: item.kind === 'purchase' ? paymentStatus : item.status, party: 'supplier' as const, cells: [recordNumber(item), kinds[item.kind], item.date, item.supplierName || client(item.clientId), item.lines.reduce((sum, line) => sum + Number(line.quantity), 0), statuses[item.status], ...(customerReturnView && can('inventorySalePrice') ? [item.refundStatus ? refundStatuses[item.refundStatus] : '-', money(item.refunded), money(item.refundable)] : []), ...(view === 'purchase' ? [...(can('inventoryCost') ? [money(amount)] : []), statuses[paymentStatus] || paymentStatus, purchaseInvoiceStatus(item)] : can('inventoryCost') ? [money(item.status === 'confirmed' ? item.lines.reduce((sum, line) => sum + (line.cost || 0), 0) / 100 : undefined)] : []), item.version, documentOperator(item)], cellLinks: view === 'purchase' && (item.status === 'confirmed' && can('invoiceLedgerCreate') || item.status === 'draft' && can(permissionFor(item.kind))) ? { [can('inventoryCost') ? 8 : 7]: () => { setError(''); if (item.status === 'confirmed') setPurchaseInvoiceId(item.id); else setDraft({ ...item, freight: (item.freight || 0) / 100 }); } } : undefined, action: docActions(item) };
    });
  }
  if (isFinancial) for (const row of rows) {
    const doc = data.documents.find(item => item.id === row.id);
    if (!doc) continue;
    if (doc.kind === 'purchase') {
      const purchase = purchaseSettlement(doc)!;
      row.status = purchase.paid === undefined ? '待核实' : !purchase.debt ? (supplierOffsetAmount(doc) ? '已结清' : '已付款') : supplierOffsetAmount(doc) ? '部分冲抵' : purchase.paid > 0 ? '部分付款' : '未付款';
    } else row.status = !(doc.receivable || 0) ? '无需退款' : !supplierReturnRemaining(doc) ? (supplierOffsetAmount(doc) ? '已结清' : '退款已到账') : supplierOffsetAmount(doc) ? '待退款' : (doc.received || 0) > 0 ? '部分到账' : '退款未到账';
  }
  const returnDocumentIds = new Set(data.documents.filter(doc => doc.kind === returnKind).map(doc => doc.id));
  const manageDocumentIds = new Set(data.documents.filter(doc => doc.kind === manageKind).map(doc => doc.id));
  if (view === 'purchase') rows = rows.filter(row => matchesPurchaseSearch(data.documents.find(item => item.id === row.id), data.products, row.cells, row.id, search));
  const supplierSearch = view === 'purchase' ? '' : search.trim().toLocaleLowerCase();
const filtered = rows.filter(row => (view !== 'movements' || !movementProductId || data.movements.some(item => item.id === row.id && item.productId === movementProductId)) && (view !== 'manage' || !manageKind || manageDocumentIds.has(row.id)) && (view !== 'returns' || !returnKind || returnDocumentIds.has(row.id)) && (view === 'movements' || view === 'manage' || view === 'dispatch' || isReturnsView || !supplierSearch || (view === 'suppliers' ? [row.cells[0], row.cells[1], row.cells[2]].some(value => String(value || '').toLocaleLowerCase().includes(supplierSearch)) : view === 'products' ? [row.cells[0], row.cells[2], row.cells[3]].join(' ').toLowerCase().includes(search.trim().toLowerCase()) : row.cells.join(' ').toLowerCase().includes(search.toLowerCase()) || row.id.includes(search))) && (view !== 'products' || ((!category || row.cells[1] === category) && (!productMissingModel || !String(row.cells[3]).trim()))) && (view === 'profitLoss' || !status || row.status === status) && (view !== 'purchase' || (!purchaseSupplierId || data.documents.find(item => item.id === row.id)?.supplierId === purchaseSupplierId) && (!purchasePaymentFilter || row.status === purchasePaymentFilter)) && (view === 'stock' || !start || (row.date ? row.date >= start : view !== 'devices')) && (view === 'stock' || !end || (row.date ? row.date <= end : view !== 'devices'))).reverse();
  if (view === 'movements') {
    const times = new Map(data.movements.map(item => [item.id, Date.parse(item.createdAt)]));
    filtered.sort((a, b) => (times.get(b.id) || 0) - (times.get(a.id) || 0));
  }
  if (view === 'products') {
    const [key, direction] = productSort.split('-');
    filtered.sort((a, b) => {
      const left = data.products.find(item => item.id === a.id)!;
      const right = data.products.find(item => item.id === b.id)!;
      const comparison = key === 'price' ? (left.salePrice || 0) - (right.salePrice || 0) : String(key === 'name' ? left.name : left.code).localeCompare(String(key === 'name' ? right.name : right.code), 'zh-CN', { numeric: true });
      return (direction === 'asc' ? comparison : -comparison) || left.id.localeCompare(right.id);
    });
  }
  if (view === 'suppliers') {
    filtered.sort((a, b) => String(a.cells[0]).localeCompare(String(b.cells[0]), 'zh-CN', { numeric: true }) * (supplierSort === 'name-desc' ? -1 : 1) || a.id.localeCompare(b.id));
  }
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize)), currentPage = Math.min(page, pages);
  const stockTotals = filtered.reduce((sum, row) => {
    const balance = data.balances.find(item => item.productId === row.id);
    return { sellable: sum.sellable + (balance?.sellable || 0), pending: sum.pending + (balance?.pending || 0), value: sum.value + (balance?.value || 0), warning: sum.warning + (row.cells[7] === '需补货' ? 1 : 0) };
  }, { sellable: 0, pending: 0, value: 0, warning: 0 });
  const purchaseTotals = view === 'purchase' ? filtered.reduce((sum, row) => {
    const document = data.documents.find(item => item.id === row.id);
    const settlement = document && purchaseSettlement(document);
    return { count: sum.count + 1, payable: sum.payable + (settlement?.payable || 0), paid: sum.paid + (settlement?.paid || 0), debt: sum.debt + (settlement?.debt || 0) };
  }, { count: 0, payable: 0, paid: 0, debt: 0 }) : null;
  function exportRows() { const csv = [columns, ...filtered.map(row => row.cells)].map(row => row.map(value => `"${String(value).replace(/^[=+@-]/, "'$&").replaceAll('"', '""')}"`).join(',')).join('\r\n'); const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' })); const anchor = document.createElement('a'); anchor.href = url; anchor.download = `inventory-${view}-${today()}.csv`; anchor.click(); URL.revokeObjectURL(url); }
  const modal = (title: string, close: () => void, content: React.ReactNode, closeOnOverlay = true, dialogClass = '') => <div
    className="inventory-overlay"
    onPointerDown={event => { pointerStartedOnOverlay.current = event.target === event.currentTarget; }}
    onPointerCancel={() => { pointerStartedOnOverlay.current = false; }}
    onClick={event => {
      const closeFromOverlay = pointerStartedOnOverlay.current && event.target === event.currentTarget;
      pointerStartedOnOverlay.current = false;
      if (closeOnOverlay && closeFromOverlay && !busy) close();
    }}
  ><section role="dialog" aria-modal="true" aria-label={title} className={`inventory-dialog ${dialogClass}`}><header><h3>{title}</h3>{icon('关闭', close, <X size={18} />)}</header>{error && <p className="inventory-error" role="alert">{error}</p>}{content}</section></div>;
  const field = (label: string, content: React.ReactNode) => <label key={label}>{label}{React.isValidElement(content) ? React.cloneElement(content as React.ReactElement<{ 'aria-label'?: string }>, { 'aria-label': label }) : content}</label>;
  const purchaseInvoiceDocument = data.documents.find(item => item.id === purchaseInvoiceId);
  async function savePurchaseInvoiceStatuses() {
    if (busy || !purchaseInvoiceDocument) return;
    let version = purchaseInvoiceDocument.version;
    for (const [index, status] of Object.entries(purchaseInvoiceStatuses)) {
      const line = purchaseInvoiceDocument.lines[Number(index)];
      if (!line || status === (line.invoiceStatus || 'unknown')) continue;
      const saved = await command('invoice.status', { documentId: purchaseInvoiceDocument.id, productId: line.productId, lineId: line.id, version, invoiceStatus: status });
      if (!saved) return;
      version = saved.version;
    }
    setPurchaseInvoiceId('');
  }
  const options = (values: { id: string; name: string }[]) => <><option value="">请选择</option>{values.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</>;
  const categories = [...(data.categories || [])].sort((a, b) => Array.from(a.name).length - Array.from(b.name).length || a.name.localeCompare(b.name, 'zh-CN'));
  const categoryProductCount = (name: string) => data.products.filter(item => item.category === name).length;
  const closeCategories = () => { setCategoriesOpen(false); setCategoryEdit(null); setCategoryDelete(null); setError(''); };
  return <section className={`inventory-page ${view === 'products' ? 'inventory-products-page' : ''}`}>
    {purchaseInvoiceDocument && modal(purchaseInvoiceDocument.kind === 'purchase' ? '采购发票状态' : '客户发票状态', () => { if (!busy) setPurchaseInvoiceId(''); }, <><div className="inventory-fields purchase-invoice-status-fields">{purchaseInvoiceDocument.lines.map((line, index) => {
      const registered = data.invoiceEntries?.some(entry => !entry.voidedAt && entry.documentId === purchaseInvoiceDocument.id && (entry.lineId ? entry.lineId === line.id : entry.productId === line.productId));
return <label key={line.id || index}>{name(line.productId)}{data.products.find(product => product.id === line.productId)?.specification ? ` / ${data.products.find(product => product.id === line.productId)?.specification}` : ''}<select aria-label={`${purchaseInvoiceDocument.kind === 'purchase' ? '采购发票状态' : '客户发票状态'} ${index + 1}`} value={purchaseInvoiceStatuses[index] || line.invoiceStatus || 'unknown'} disabled={busy || registered || !can('invoiceLedgerCreate')} onChange={event => { const value = event.target.value; setPurchaseInvoiceStatuses(current => ({ ...current, [index]: value })); }}>{(purchaseInvoiceStatuses[index] || line.invoiceStatus || 'unknown') === 'unknown' && <option value="unknown" disabled>请选择</option>}{line.invoiceStatus === 'included' && <option value="included">含票（历史未分类）</option>}{Object.entries(invoiceTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}{purchaseInvoiceDocument.kind === 'purchase' ? <option value="excluded">不含票</option> : <><option value="required">需要发票</option><option value="notRequired">不需要发票</option></>}</select>{registered && <small>已有有效发票登记，请先作废登记再修改状态</small>}</label>;
    })}</div><footer className="modal-actions"><button type="button" className="primary-btn" disabled={busy} onClick={() => { void savePurchaseInvoiceStatuses(); }}>{busy ? '保存中…' : '确定'}</button></footer></>, false, 'purchase-invoice-status-dialog')}
    <SupplierPaymentFunds purchase={fundsEdit?.purchase || fundsPurchase} payment={fundsEdit?.payment || null} onClose={() => { setFundsPurchase(null); setFundsEdit(null); }} onSaved={() => { void load(); onChanged(); }} />
    {view === 'stock' && stockProductId && <div className="inventory-toolbar"><span>商品：{name(stockProductId)}</span><button type="button" className="text-btn" onClick={() => setStockProductId('')}>清除商品筛选</button></div>}
    {view === 'devices' && deviceProductId && <div className="inventory-toolbar"><span>商品：{name(deviceProductId)}</span><button type="button" className="text-btn" onClick={() => { setDeviceProductId(''); setPage(1); }}>清除商品筛选</button></div>}
    {view === 'financial' && <SupplierAccountingSummary standalone data={data} onRefresh={() => { void load(); }} onDocuments={openSupplierDocuments} />}
    {(isFinancial) && (['purchase', 'supplierReturn'] as const).filter(kind => view === 'financialPurchase' && kind === 'purchase' || view === 'financialReturns' && kind === 'supplierReturn').map(kind => <SupplierSettlementDetails key={kind} standalone={isFinancial} kind={kind} rows={rows.filter(row => row.settlementSource === 'supplierExpense' ? kind === 'purchase' : data.documents.some(doc => doc.id === row.id && doc.kind === kind))} suppliers={new Map<string, string>([...data.documents.map(doc => [doc.id, doc.supplierId || ''] as const), ...(data.supplierExpenses || []).map(expense => [expense.id, matchSupplierExpense(expense, data.suppliers).supplierId] as const)])} supplierOptions={data.suppliers} jump={settlementJump} onRefresh={() => { void load(); }} canExport={can('inventoryExport')} onAddExpense={kind === 'purchase' ? onAddExpense : undefined} />)}
    {view === 'movements' && movementProductId && <div className="inventory-toolbar"><span>商品：{name(movementProductId)}</span><button type="button" className="text-btn" onClick={() => setMovementProductId('')}>清除商品筛选</button></div>}
    {view === 'drafts' && <div className="inventory-toolbar"><span>待确认草稿 · 全部业务</span><button type="button" aria-label="返回统计概览" title="返回统计概览" onClick={() => setView('summary')}><X size={16} /></button></div>}
    {supplierDocuments && <div className="inventory-toolbar"><span>供应商：{data.suppliers.find(item => item.id === supplierDocuments.supplierId)?.name || supplierDocuments.supplierId} · {supplierDocuments.unknownPayments ? '待核实采购单' : `已确认${kinds[supplierDocuments.kind]}`}</span><button type="button" aria-label="返回供应商" title="返回供应商" onClick={() => { setSupplierDocuments(null); setSearch(''); setPage(1); setView('suppliers'); }}><X size={16} /></button></div>}
    {documentStatistics && <div className="inventory-toolbar"><span>{kinds[documentStatistics.kind]} · {documentStatistics.label}</span><button type="button" aria-label="清除单据统计筛选" title="清除单据统计筛选" onClick={() => { setDocumentStatistics(null); setPage(1); }}><X size={16} /></button></div>}
    {error && !product && !categoriesOpen && !supplier && !draft && !detail && !expenseDetail && !refund && !decision && !supplierPayment && <p className="inventory-error" role="alert">{error}</p>}
    {!isFinancial && <>{['stock', 'devices'].includes(view) ? <>
      <div className="inventory-toolbar financial-toolbar" role="toolbar" aria-label="库存筛选">
        <div className="inventory-view-tabs" role="tablist" aria-label="库存管理视图">
          <button type="button" role="tab" aria-selected={view === 'stock'} className={view === 'stock' ? 'active' : ''} onClick={() => setView('stock')}>商品库存</button>
          <button type="button" role="tab" aria-selected={view === 'devices'} className={view === 'devices' ? 'active' : ''} onClick={() => { setDeviceProductId(''); setView('devices'); }}>设备明细</button>
        </div>
        {view === 'devices' && <div className="dashboard-filter-wrap" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setStockFilterOpen(false); }}>
          <button type="button" className="secondary-btn small dashboard-filter-btn" aria-expanded={stockFilterOpen} onClick={() => setStockFilterOpen(open => !open)}><Filter size={14} />筛选</button>
          {stockFilterOpen && <div className="dashboard-filter-dropdown"><strong>筛选设备明细</strong><div className="form-grid">
            <label>出库开始日期<input aria-label="出库开始日期" type="date" value={start} onChange={event => setStart(event.target.value)} /></label><label>出库结束日期<input aria-label="出库结束日期" type="date" value={end} min={start || undefined} onChange={event => setEnd(event.target.value)} /></label>
          </div><div className="modal-actions"><button type="button" className="primary-btn" onClick={() => setStockFilterOpen(false)}>确定</button></div></div>}
        </div>}
        <label className="search-wrap"><Search size={16} /><input placeholder="搜索商品、型号、序列号" aria-label="搜索进销存" value={search} onChange={event => setSearch(event.target.value)} /></label>
        {view === 'stock' && <><select aria-label="库存分类筛选" value={category} onChange={event => setCategory(event.target.value)}><option value="">全部分类</option>{categories.map(item => <option key={item.id} value={item.name}>{item.name}</option>)}</select><select aria-label="库存状态筛选" value={stockFilter || ''} onChange={event => setStockFilter(event.target.value as typeof stockFilter || null)}><option value="">全部库存</option><option value="positive">有库存</option><option value="zero">零库存</option><option value="warning">需补货</option><option value="pending">待处理</option></select></>}
        {view === 'devices' && <select aria-label="状态筛选" value={deviceBucket || status} onChange={event => { setDeviceBucket(''); setStatus(event.target.value === 'stock' ? '' : event.target.value); setDeviceBucket(event.target.value === 'stock' ? 'stock' : ''); }}><option value="">全部状态</option><option value="stock">在库设备</option>{Object.entries(statuses).filter(([key]) => ['sellable', 'pending', 'delivered', 'scrapped', 'supplierReturned', 'reversed'].includes(key)).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>}
        <ToolbarClear filtered={Boolean(search.trim() || category || stockFilter || status || start || end || deviceProductId || deviceBucket)} onClear={() => { setSearch(''); setCategory(''); setStockFilter(null); setStatus(''); setStart(''); setEnd(''); setDeviceProductId(''); setDeviceBucket(''); setStockFilterOpen(false); }} />
        <ToolbarExport onExport={exportRows} canExport={can('inventoryExport')} disabled={busy} />
      </div>
      {view === 'stock' && <dl className="inventory-stock-totals" aria-label="库存汇总"><div><dt>商品种类</dt><dd>{filtered.length}</dd></div><div><dt>可售数量</dt><dd>{Number(stockTotals.sellable.toFixed(3))}</dd></div><div><dt>待处理数量</dt><dd><button type="button" className="inventory-count-link" aria-label="筛选待处理库存" onClick={() => { setStockFilter('pending'); setPage(1); }}>{Number(stockTotals.pending.toFixed(3))}</button></dd></div>{can('inventoryCost') && <div><dt>库存价值</dt><dd>{money(stockTotals.value)}</dd></div>}<div><dt>预警商品数</dt><dd><button type="button" className="inventory-count-link" aria-label="筛选预警商品" onClick={() => { setStockFilter('warning'); setPage(1); }}>{stockTotals.warning}</button></dd></div></dl>}
    </> : view === 'suppliers' ? <div className="supplier-accounting-header"><h3>供应商</h3><FinancialToolbar standalone={false} label="供应商筛选">
      <label className="search-wrap"><Search size={16} /><input placeholder="搜索供应商、联系人、电话" aria-label="搜索进销存" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <select aria-label="供应商排序" value={supplierSort} onChange={event => setSupplierSort(event.target.value)}><option value="name-asc">名称正序</option><option value="name-desc">名称倒序</option></select>
      <ToolbarClear filtered={Boolean(search.trim() || supplierSort !== 'name-asc')} onClear={() => { setSearch(''); setSupplierSort('name-asc'); }} />
      {can('inventorySupplierManage') && <button type="button" disabled={busy} onClick={() => { setError(''); setSupplier({ name: '', contact: '', phone: '' }); }}><Plus size={16} />新增供应商</button>}
      <ToolbarExport onExport={exportRows} canExport={can('inventoryExport')} disabled={busy} />
    </FinancialToolbar></div> : view === 'products' ? <>
      <div className="supplier-accounting-header"><h3>商品管理</h3>
      <FinancialToolbar standalone={false} label="商品管理筛选">
        <label className="search-wrap"><Search size={16} /><input placeholder="搜索商品编号、名称、型号" aria-label="搜索进销存" value={search} onChange={event => setSearch(event.target.value)} /></label>
        <select aria-label="商品分类筛选" value={category} onChange={event => setCategory(event.target.value)}><option value="">全部分类</option>{categories.map(item => <option key={item.id} value={item.name}>{item.name}</option>)}</select>
        <select aria-label="状态筛选" value={status} onChange={event => setStatus(event.target.value)}><option value="">全部状态</option><option value="enabled">启用</option><option value="disabled">停用</option></select>
        <select aria-label="商品排序" value={productSort} onChange={event => setProductSort(event.target.value)}><option value="code-desc">编号倒序</option><option value="code-asc">编号正序</option><option value="name-asc">名称正序</option><option value="name-desc">名称倒序</option>{can('inventorySalePrice') && <><option value="price-asc">销售价从低到高</option><option value="price-desc">销售价从高到低</option></>}</select>
        <ToolbarClear filtered={Boolean(search.trim() || category || status || productMissingModel)} onClear={() => { setSearch(''); setCategory(''); setStatus(''); setProductMissingModel(false); }} />
        <ToolbarExport onExport={exportRows} canExport={can('inventoryExport')} disabled={busy} />
      </FinancialToolbar></div>
      <dl className="inventory-stock-totals" aria-label="商品统计">{[['商品总数', data.products.length, ''], ['启用', data.products.filter(item => item.enabled).length, 'enabled'], ['停用', data.products.filter(item => !item.enabled).length, 'disabled'], ['未设置型号', data.products.filter(item => !item.specification?.trim()).length, 'missing']].map(([label, count, filter]) => <div key={label}><dt>{label}</dt><dd><button type="button" className="inventory-count-link" aria-label={`筛选${label}`} onClick={() => { setSearch(''); setCategory(''); setStatus(filter === 'missing' ? '' : String(filter)); setProductMissingModel(filter === 'missing'); }}>{count}</button></dd></div>)}</dl>
    </> : view === 'purchase' ? <>
      <div className="supplier-accounting-header"><h3>采购入库</h3>
      <FinancialToolbar standalone={false} label="采购入库筛选">
        <div className="dashboard-filter-wrap" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setPurchaseFilterOpen(false); }}><button type="button" className="secondary-btn small dashboard-filter-btn" aria-expanded={purchaseFilterOpen} onClick={() => setPurchaseFilterOpen(open => !open)}><Filter size={14} />筛选</button>{purchaseFilterOpen && <div className="dashboard-filter-dropdown"><strong>筛选采购时间</strong><div className="form-grid"><label>开始时间<input type="date" aria-label="采购开始日期" value={start} onChange={event => setStart(event.target.value)} /></label><label>结束时间<input type="date" aria-label="采购结束日期" min={start || undefined} value={end} onChange={event => setEnd(event.target.value)} /></label></div><div className="modal-actions"><button type="button" className="primary-btn" onClick={() => setPurchaseFilterOpen(false)}>确定</button></div></div>}</div>
        <label className="search-wrap"><Search size={16} /><input placeholder="搜索单号、商品、供应商" aria-label="搜索进销存" value={search} onChange={event => setSearch(event.target.value)} /></label>
        <select aria-label="采购供应商筛选" value={purchaseSupplierId} onChange={event => setPurchaseSupplierId(event.target.value)}><option value="">全部供应商</option>{data.suppliers.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
        <select aria-label="采购付款状态筛选" value={purchasePaymentFilter} onChange={event => setPurchasePaymentFilter(event.target.value)}><option value="">全部付款状态</option><option value="已付款">已付款</option><option value="部分付款">部分付款</option><option value="未付款">未付款</option><option value="待核实">待核实</option></select>
        <ToolbarClear filtered={Boolean(search.trim() || purchaseSupplierId || purchasePaymentFilter || start || end)} onClear={() => { setSearch(''); setStart(''); setEnd(''); setPurchaseSupplierId(''); setPurchasePaymentFilter(''); }} />
        <ToolbarExport onExport={exportRows} canExport={can('inventoryExport')} disabled={busy} />
        {can(permissionFor('purchase')) && <button type="button" onClick={() => newDocument('purchase')}><Plus size={16} />采购入库</button>}
      </FinancialToolbar></div>
    </> : view === 'dispatch' ? <div className="supplier-accounting-header"><h3>商品出库</h3><FinancialToolbar standalone={false} label="商品出库筛选">
      <div className="dashboard-filter-wrap" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDispatchFilterOpen(false); }}>
        <button type="button" className="secondary-btn small dashboard-filter-btn" aria-expanded={dispatchFilterOpen} onClick={() => setDispatchFilterOpen(open => !open)}><Filter size={14} />筛选</button>
        {dispatchFilterOpen && <div className="dashboard-filter-dropdown"><strong>筛选出库时间</strong><div className="form-grid"><label>开始时间<input type="date" aria-label="出库开始日期" value={start} onChange={event => setStart(event.target.value)} /></label><label>结束时间<input type="date" aria-label="出库结束日期" min={start || undefined} value={end} onChange={event => setEnd(event.target.value)} /></label></div><div className="modal-actions"><button type="button" className="primary-btn" onClick={() => setDispatchFilterOpen(false)}>确定</button></div></div>}
      </div>
      <label className="search-wrap"><Search size={16} /><input placeholder="搜索单号、客户、商品、型号、序列号、出库模式" aria-label="搜索进销存" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <select aria-label="出库客户筛选" value={dispatchClientId} onChange={event => setDispatchClientId(event.target.value)}><option value="">全部客户</option>{data.clients.map(item => <option key={item.id} value={item.id}>{item.company || item.id}</option>)}</select>
      <select aria-label="状态筛选" value={status} onChange={event => setStatus(event.target.value)}><option value="">全部状态</option>{['draft', 'confirmed', 'reversed', 'cancelled'].map(value => <option key={value} value={value}>{statuses[value]}</option>)}</select>
      <ToolbarClear filtered={Boolean(search.trim() || dispatchClientId || status || start || end)} onClear={() => { setSearch(''); setDispatchClientId(''); setStatus(''); setStart(''); setEnd(''); setDispatchFilterOpen(false); }} />
      <ToolbarExport onExport={exportRows} canExport={can('inventoryExport')} disabled={busy} />
      {can(permissionFor('dispatch')) && <button type="button" onClick={() => newDocument('dispatch')}><Plus size={16} />商品出库</button>}
</FinancialToolbar></div> : isReturnsView ? <div className="supplier-accounting-header"><h3>退货管理</h3><FinancialToolbar standalone={false} label="退货管理筛选">
      <div className="inventory-view-tabs" role="tablist" aria-label="退货管理类型">
        <button type="button" role="tab" aria-selected={view === 'customerReturns'} className={view === 'customerReturns' ? 'active' : ''} onClick={() => setView('customerReturns')}>客户退货</button>
        <button type="button" role="tab" aria-selected={view === 'supplierReturns'} className={view === 'supplierReturns' ? 'active' : ''} onClick={() => setView('supplierReturns')}>供应商退货</button>
      </div>
      <div className="dashboard-filter-wrap" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setReturnFilterOpen(false); }}>
        <button type="button" className="secondary-btn small dashboard-filter-btn" aria-expanded={returnFilterOpen} onClick={() => setReturnFilterOpen(open => !open)}><Filter size={14} />筛选</button>
        {returnFilterOpen && <div className="dashboard-filter-dropdown"><strong>筛选退货时间</strong><div className="form-grid"><label>开始时间<input type="date" aria-label="退货开始日期" value={start} onChange={event => setStart(event.target.value)} /></label><label>结束时间<input type="date" aria-label="退货结束日期" min={start || undefined} value={end} onChange={event => setEnd(event.target.value)} /></label></div><div className="modal-actions"><button type="button" className="primary-btn" onClick={() => setReturnFilterOpen(false)}>确定</button></div></div>}
      </div>
      <label className="search-wrap"><Search size={16} /><input aria-label="搜索进销存" placeholder="搜索单号、商品、型号、序列号、原单号" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <select aria-label="退货往来单位筛选" value={returnPartyId} onChange={event => setReturnPartyId(event.target.value)}><option value="">{view === 'supplierReturns' ? '全部供应商' : '全部客户'}</option>{(view === 'supplierReturns' ? data.suppliers.map(item => ({ id: item.id, name: item.name })) : data.clients.map(item => ({ id: item.id, name: item.company }))).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
      <select aria-label="单据状态筛选" value={status} onChange={event => setStatus(event.target.value)}><option value="">全部单据状态</option>{['draft', 'confirmed', 'reversed', 'cancelled'].map(value => <option key={value} value={value}>{statuses[value]}</option>)}</select>
      {can(view === 'supplierReturns' ? 'inventoryCost' : 'inventorySalePrice') && <select aria-label="退款状态筛选" value={returnRefundStatus} onChange={event => setReturnRefundStatus(event.target.value)}><option value="">全部退款状态</option>{(view === 'supplierReturns' ? ['未生效', '无需退款', '待到账', '部分结清', '已结清'] : ['未生效', ...Object.values(refundStatuses)]).map(value => <option key={value} value={value}>{value}</option>)}</select>}
      <ToolbarClear filtered={Boolean(search.trim() || returnPartyId || returnRefundStatus || status || start || end)} onClear={() => { setSearch(''); setReturnPartyId(''); setReturnRefundStatus(''); setStatus(''); setStart(''); setEnd(''); setReturnFilterOpen(false); }} />
      <ToolbarExport onExport={exportRows} canExport={can('inventoryExport')} disabled={busy} />
      {(view === 'customerReturns' || view === 'supplierReturns') && can(permissionFor(view === 'customerReturns' ? 'customerReturn' : 'supplierReturn')) && <button className="return-add-button" onClick={() => newDocument(view === 'customerReturns' ? 'customerReturn' : 'supplierReturn')}><Plus size={16} />添加{view === 'customerReturns' ? '客户退货' : '供应商退货'}</button>}
    </FinancialToolbar></div> : view === 'profitLoss' ? <div className="supplier-accounting-header"><h3>库存损益</h3><FinancialToolbar standalone={false} label="库存损益筛选">
      <div className="dashboard-filter-wrap" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setProfitFilterOpen(false); }}>
        <button type="button" className="secondary-btn small dashboard-filter-btn" aria-expanded={profitFilterOpen} onClick={() => setProfitFilterOpen(open => !open)}><Filter size={14} />筛选</button>
        {profitFilterOpen && <div className="dashboard-filter-dropdown"><strong>筛选业务日期</strong><div className="form-grid"><label>开始日期<input aria-label="库存损益开始日期" type="date" value={start} onChange={event => setStart(event.target.value)} /></label><label>结束日期<input aria-label="库存损益结束日期" type="date" min={start || undefined} value={end} onChange={event => setEnd(event.target.value)} /></label></div><div className="modal-actions"><button type="button" className="primary-btn" onClick={() => setProfitFilterOpen(false)}>确定</button></div></div>}
      </div>
      <label className="search-wrap"><Search size={16} /><input aria-label="搜索进销存" placeholder="搜索单号、商品、往来单位、原因、操作员" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <select aria-label="库存损益业务筛选" value={profitKind} onChange={event => setProfitKind(event.target.value)}><option value="">全部业务</option>{['count', 'scrap', 'supplierReturn'].map(kind => <option key={kind} value={kind}>{kinds[kind]}</option>)}</select>
      <ToolbarClear filtered={Boolean(search.trim() || profitKind || start || end)} onClear={() => { setSearch(''); setProfitKind(''); setStatus(''); setStart(''); setEnd(''); setProfitFilterOpen(false); }} />
      <ToolbarExport onExport={exportRows} canExport={can('inventoryExport')} disabled={busy} />
    </FinancialToolbar></div> : view === 'manage' ? <div className="supplier-accounting-header"><h3>期初与盘点</h3><FinancialToolbar standalone={false} label="期初与盘点筛选">
      <div className="dashboard-filter-wrap" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setManageFilterOpen(false); }}>
        <button type="button" className="secondary-btn small dashboard-filter-btn" aria-expanded={manageFilterOpen} onClick={() => setManageFilterOpen(open => !open)}><Filter size={14} />筛选</button>
        {manageFilterOpen && <div className="dashboard-filter-dropdown"><strong>筛选单据日期</strong><div className="form-grid"><label>开始日期<input aria-label="期初盘点开始日期" type="date" value={start} onChange={event => setStart(event.target.value)} /></label><label>结束日期<input aria-label="期初盘点结束日期" type="date" min={start || undefined} value={end} onChange={event => setEnd(event.target.value)} /></label></div><div className="modal-actions"><button type="button" className="primary-btn" onClick={() => setManageFilterOpen(false)}>确定</button></div></div>}
      </div>
      <label className="search-wrap"><Search size={16} /><input aria-label="搜索进销存" placeholder="搜索单号、商品、型号、操作员" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <select aria-label="期初与盘点业务筛选" value={manageKind} onChange={event => setManageKind(event.target.value)}><option value="">全部业务</option>{['opening', 'count', 'repair', 'scrap'].map(kind => <option key={kind} value={kind}>{kind === 'repair' ? '修复回库' : kinds[kind]}</option>)}</select>
      <select aria-label="状态筛选" value={status} onChange={event => setStatus(event.target.value)}><option value="">全部状态</option>{['draft', 'confirmed', 'reversed', 'cancelled'].map(key => <option key={key} value={key}>{statuses[key]}</option>)}</select>
      <ToolbarClear filtered={Boolean(search.trim() || manageKind || status || start || end)} onClear={() => { setSearch(''); setManageKind(''); setStatus(''); setStart(''); setEnd(''); setManageFilterOpen(false); }} />
      <ToolbarExport onExport={exportRows} canExport={can('inventoryExport')} disabled={busy} />
    </FinancialToolbar></div> : view === 'movements' ? <div className="supplier-accounting-header"><h3>库存流水</h3><FinancialToolbar standalone={false} label="库存流水筛选">
      <div className="dashboard-filter-wrap" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setMovementFilterOpen(false); }}>
        <button type="button" className="secondary-btn small dashboard-filter-btn" aria-expanded={movementFilterOpen} onClick={() => setMovementFilterOpen(open => !open)}><Filter size={14} />筛选</button>
        {movementFilterOpen && <div className="dashboard-filter-dropdown"><strong>筛选确认时间</strong><div className="form-grid"><label>开始日期<input aria-label="库存流水开始日期" type="date" value={start} onChange={event => setStart(event.target.value)} /></label><label>结束日期<input aria-label="库存流水结束日期" type="date" min={start || undefined} value={end} onChange={event => setEnd(event.target.value)} /></label></div><div className="modal-actions"><button type="button" className="primary-btn" onClick={() => setMovementFilterOpen(false)}>确定</button></div></div>}
      </div>
      <label className="search-wrap"><Search size={16} /><input aria-label="搜索进销存" placeholder="搜索商品、型号、序列号、单号、客户或供应商" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <select aria-label="库存流水业务类型筛选" value={movementKind} onChange={event => setMovementKind(event.target.value)}><option value="">全部业务类型</option>{Object.entries(kinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
      <ToolbarClear filtered={Boolean(search.trim() || movementKind || movementProductId || start || end)} onClear={() => { setSearch(''); setMovementKind(''); setMovementProductId(''); setStart(''); setEnd(''); setMovementFilterOpen(false); }} />
      <ToolbarExport onExport={exportRows} canExport={can('inventoryExport')} disabled={busy} />
    </FinancialToolbar></div> : <div className="inventory-toolbar">
      <label className="search-wrap"><Search size={16} /><input placeholder="搜索" aria-label="搜索进销存" value={search} onChange={e => setSearch(e.target.value)} /></label>
      {view === 'products' && <select aria-label="商品分类筛选" value={category} onChange={event => setCategory(event.target.value)}><option value="">全部分类</option>{categories.map(item => <option key={item.id} value={item.name}>{item.name}</option>)}</select>}{<select aria-label="状态筛选" value={status} onChange={e => setStatus(e.target.value)}><option value="">全部状态</option>{[...new Set(rows.flatMap(item => item.status ? [item.status] : []))].map(key => <option key={key} value={key}>{statuses[key] || (key === 'enabled' ? '启用' : '停用')}</option>)}</select>}<input aria-label="开始日期" type="date" value={start} onChange={e => setStart(e.target.value)} /><input aria-label="结束日期" type="date" value={end} onChange={e => setEnd(e.target.value)} /><ToolbarClear filtered={Boolean(search.trim() || category || status || start || end)} onClear={() => { setSearch(''); setCategory(''); setStatus(''); setStart(''); setEnd(''); }} /><ToolbarExport onExport={exportRows} canExport={can('inventoryExport')} disabled={busy} /></div>}
    <div className={`inventory-commands ${view === 'customerReturns' || view === 'supplierReturns' ? 'return-commands' : ''}`}>
      {view === 'products' && can('inventoryProducts') && <><button onClick={() => { setError(''); setProduct(blankProduct()); }}><Plus size={16} />新增商品</button><button onClick={() => { setError(''); setProductImportOpen(true); }}><Upload size={16} />Excel导入</button></>}
      {view === 'products' && can('inventoryCategories') && <button onClick={() => { setError(''); setCategoriesOpen(true); }}><ListTree size={16} />分类管理</button>}
      {view === 'manage' && ['opening', 'count', 'repair', 'scrap'].filter(kind => can(permissionFor(kind))).map(kind => <button key={kind} onClick={() => newDocument(kind)}><Plus size={16} />{kinds[kind]}</button>)}
      {view === 'manage' && can(permissionFor('opening')) && <button onClick={() => { setError(''); setOpeningImportOpen(true); }}><Upload size={16} />期初批量导入</button>}
    </div>
    {view === 'profitLoss' && (() => {
      const ids = new Set(filtered.map(row => row.id));
      const totals = profitLossTotals((data.profitLoss || []).filter(item => ids.has(item.id)));
      return <dl className="inventory-stock-totals" aria-label="库存损益汇总"><div><dt>收益合计</dt><dd className="inventory-movement-increase">{money(totals.income)}</dd></div><div><dt>损失合计</dt><dd className="inventory-movement-decrease">{money(totals.loss)}</dd></div><div><dt>净损益</dt><dd className={totals.net < 0 ? 'inventory-movement-decrease' : 'inventory-movement-increase'}>{signedMovement(totals.net, true)}</dd></div></dl>;
    })()}
    {purchaseTotals && <dl className="inventory-stock-totals" role="region" aria-label="采购入库汇总"><div><dt>采购单数</dt><dd>{purchaseTotals.count}</dd></div><div><dt>应付总额</dt><dd>{money(purchaseTotals.payable)}</dd></div><div><dt>已付款</dt><dd>{money(purchaseTotals.paid)}</dd></div><div><dt>未付款</dt><dd>{money(purchaseTotals.debt)}</dd></div></dl>}
{view === 'suppliers' ? <div className="inventory-supplier-grid">{filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(row => <article className="inventory-supplier-card" key={row.id}><header><h3>{row.cells[0]}</h3>{row.action}</header><dl><div><dt>联系人</dt><dd>{row.cells[1] || '—'}</dd></div><div><dt>电话</dt><dd>{row.cells[2] || '—'}</dd></div></dl></article>)}{!filtered.length && <p className="inventory-empty">{search.trim() ? '未找到匹配的供应商' : '暂无供应商'}</p>}</div> : <ScrollableRecords className={`inventory-table-wrap${view === 'movements' ? ' inventory-movements-table' : view === 'purchase' ? ' inventory-purchase-table' : view === 'dispatch' ? ' inventory-dispatch-table' : isReturnsView ? ' inventory-return-table' : ''}`}><table><thead><tr>{columns.map(column => <th key={column}>{column}</th>)}{view !== 'devices' && <th>操作</th>}</tr></thead><tbody>{filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(row => <tr key={row.id}>{row.cells.map((cell, i) => <td key={i} className={((view === 'movements' && ['数量变动', '库存成本变动'].includes(columns[i])) || (view === 'profitLoss' && columns[i] === '损益')) && Number(cell) !== 0 ? Number(cell) > 0 ? 'inventory-movement-increase' : 'inventory-movement-decrease' : view === 'stock' && i === 7 && cell === '需补货' ? 'inventory-stock-warning' : undefined}>{row.cellLinks?.[i] ? <button type="button" className="inventory-count-link" onClick={row.cellLinks[i]}>{cell}</button> : ((view === 'dispatch' || view === 'manage') && columns[i] === '状态' || isReturnsView && columns[i] === '单据状态') ? <span className={`inventory-document-status inventory-document-status-${row.status}`}>{cell}</span> : isReturnsView && columns[i] === '退款状态' ? <span className={`inventory-document-status ${['已退款', '已结清', '无需退款'].includes(String(cell)) ? 'inventory-document-status-confirmed' : cell === '未生效' ? 'inventory-document-status-cancelled' : 'inventory-document-status-draft'}`}>{cell}</span> : isReturnsView && ['待退款', '待到账'].includes(columns[i]) && Number(cell) > 0 ? <span className="inventory-stock-warning">{cell}</span> : cell}</td>)}{view !== 'devices' && <td>{row.action}</td>}</tr>)}{!filtered.length && <tr><td colSpan={columns.length + (view === 'devices' ? 0 : 1)} className="inventory-empty">暂无记录</td></tr>}</tbody></table></ScrollableRecords>}
    <DashboardPagination total={filtered.length} page={currentPage} pageSize={pageSize} pageCount={pages} onPageChange={setPage} onPageSizeChange={setPageSize} /></>}
    {product && modal(product.id ? '编辑商品' : '新增商品', () => setProduct(null), <form
      onKeyDown={event => {
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement && !event.nativeEvent.isComposing) event.preventDefault();
      }}
      onSubmit={async event => {
        event.preventDefault();
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        const continueAdding = submitter instanceof HTMLButtonElement && submitter.value === 'continue';
        const saved = await command<Product>('product.save', product);
        if (saved) {
          if (productTargetLine !== null) {
            changeLine(productTargetLine, { productId: saved.id, quantity: '1', unitPrice: String((draft?.kind === 'dispatch' ? saved.salePrice : saved.purchasePrice) || 0), deviceIds: [], serials: [] });
            setProductTargetLine(null);
            setProduct(null);
            return;
          }
          setProduct(continueAdding ? blankProduct(product.category, product.unit, product.precision) : null);
        }
      }}
    >
      <div className="inventory-fields">
        {product.scanSerials?.length ? <label>建档序列号<input readOnly value={product.scanSerials.join('、')} /></label> : null}
        {[['code', '商品编号'], ['category', '分类'], ['name', '商品名称'], ['specification', '型号'], ['unit', '单位']].map(([key, label]) => key === 'category' ? field(label, <select required value={product.category || ''} onChange={event => setProduct({ ...product, category: event.target.value })}><option value="">请选择</option>{categories.map(item => <option key={item.id} value={item.name}>{item.name}</option>)}</select>) : <label key={key}>{label}<input required={['name', 'unit'].includes(key)} readOnly={key === 'code' && !product.id} value={key === 'code' && !product.id ? String(Math.max(0, ...data.products.filter(item => /^\d{1,4}$/.test(item.code)).map(item => Number(item.code))) + 1).padStart(4, '0') : String(product[key as keyof Product] || '')} onChange={event => setProduct({ ...product, [key]: event.target.value })} /></label>)}
        {field('数量精度', <select value={product.precision} onChange={event => setProduct({ ...product, precision: Number(event.target.value) })}>{[0, 1, 2, 3].map(value => <option key={value} value={value}>{value}</option>)}</select>)}
        {[['purchasePrice', '采购价', 'inventoryCost'], ['wholesalePrice', '批发价', 'inventorySaleEdit'], ['salePrice', '销售价', 'inventorySaleEdit'], ['warning', '预警值', 'inventoryProducts']].filter(([, , permission]) => can(permission)).map(([key, label]) => <label key={key}>{label}<input type="number" min="0" step={key === 'warning' ? '0.001' : '0.01'} value={String(product[key as keyof Product] ?? '')} onChange={event => setProduct({ ...product, [key]: event.target.value })} /></label>)}
        <label className="inventory-check"><input type="checkbox" checked={product.serialized || false} onChange={event => setProduct({ ...product, serialized: event.target.checked })} />序列号管理</label>
        <label className="inventory-check"><input type="checkbox" checked={product.enabled !== false} onChange={event => setProduct({ ...product, enabled: event.target.checked })} />启用</label>
      </div>
      <footer>{!product.id && <button type="submit" value="continue" disabled={busy}><Plus size={16} />保存并继续添加</button>}<button type="submit" disabled={busy}><Check size={16} />保存</button></footer>
    </form>)}
    {productImportOpen && modal('导入商品', () => setProductImportOpen(false), <ProductImport products={data.products} categories={categories} permissions={data.permissions} busy={busy} onImport={(rows, createCategories) => command<{ added: number; skipped: number }>('product.import', { rows, createCategories })} />)}
    {openingImportOpen && modal('期初库存批量导入', () => { if (!busy) setOpeningImportOpen(false); }, <OpeningImport data={data} busy={busy} onImport={async (date, note, lines) => { const saved = await command('document.save', { kind: 'opening', date, note, lines }); if (saved) { setOpeningImportOpen(false); setDraft(saved); } }} />)}
    {categoriesOpen && modal('分类管理', closeCategories, categoryDelete ? <>
      {categoryProductCount(categoryDelete.name) > 0 ? <>
        <p role="alert">“{categoryDelete.name}”下有 {categoryProductCount(categoryDelete.name)} 个商品，禁止删除。请先调整商品分类。</p>
        <footer><button onClick={() => { setCategoryDelete(null); setError(''); }}><Check size={16} />确定</button></footer>
      </> : <>
        <p>确认删除分类“{categoryDelete.name}”？</p>
        <footer><button disabled={busy} onClick={() => { setCategoryDelete(null); setError(''); }}>取消</button><button disabled={busy} onClick={async () => { if (await command('category.delete', categoryDelete)) setCategoryDelete(null); }}><Trash2 size={16} />确认删除</button></footer>
      </>}
    </> : <>
      <div className="inventory-commands"><button disabled={busy} onClick={() => { setCategoryEdit({ name: '' }); setError(''); }}><Plus size={16} />新增分类</button></div>
      {categoryEdit && <form onSubmit={async event => { event.preventDefault(); if (await command('category.save', categoryEdit)) setCategoryEdit(null); }}>
        <div className="inventory-fields">{field('分类名称', <input required maxLength={500} value={categoryEdit.name || ''} onChange={event => setCategoryEdit({ ...categoryEdit, name: event.target.value })} />)}</div>
        <footer><button type="button" disabled={busy} onClick={() => { setCategoryEdit(null); setError(''); }}>取消</button><button type="submit" disabled={busy}><Check size={16} />保存</button></footer>
      </form>}
      <div className="inventory-category-grid">
        {categories.map(item => <article className="inventory-category-card" aria-label={`分类${item.name}`} key={item.id}><h4>{item.name}</h4><div className="inventory-category-meta"><span>商品 <strong>{categoryProductCount(item.name)}</strong></span><div className="inventory-actions">
          {icon(`修改分类${item.name}`, () => { setCategoryEdit({ ...item }); setError(''); }, <Pencil size={16} />)}
          {icon(`删除分类${item.name}`, () => { setCategoryEdit(null); setCategoryDelete(item); setError(''); }, <Trash2 size={16} />)}
        </div></div></article>)}
        {!categories.length && <p className="inventory-empty">暂无分类</p>}
      </div>
    </>)}
    {supplier && modal('供应商', () => { setSupplier(null); setSupplierFromDraft(false); }, <form onSubmit={async e => { e.preventDefault(); const saved = await command<InventoryData['suppliers'][number]>('supplier.save', supplier); if (saved) { if (supplierFromDraft) setDraft(current => current ? { ...current, supplierId: saved.id } : current); setSupplier(null); setSupplierFromDraft(false); } }}><div className="inventory-fields">{[['name', '名称'], ['contact', '联系人'], ['phone', '电话']].map(([key, label]) => <label key={key}>{label}<input required={key === 'name'} value={supplier[key as 'name' | 'contact' | 'phone']} onChange={e => setSupplier({ ...supplier, [key]: e.target.value })} /></label>)}</div><footer><button disabled={busy}><Check size={16} />保存</button></footer></form>)}
    {draft && !product && !supplier && !clientAdding && modal(kinds[draft.kind || ''] || '单据', () => setDraft(null), <form onSubmit={saveDocumentDraft} onKeyDown={event => { if (event.key === 'Enter' && event.target instanceof HTMLElement && !event.target.closest('button, textarea')) event.preventDefault(); }}><div className="inventory-fields">
      {field('日期', <input required type="date" value={draft.date} onChange={e => setDraft({ ...draft, date: e.target.value })} />)}
      {['purchase', 'supplierReturn'].includes(draft.kind || '') && field('供应商', <InventorySearchPicker name="供应商" placeholder="请选择或输入供应商名称" options={eligibleSuppliers} defaultOptionIds={draft.kind === 'purchase' ? returnSuppliers(draft.lines).map(supplier => supplier.id) : undefined} autoOpenKey={draft.id ? '' : [...new Set(draft.lines?.map(line => line.productId).filter(Boolean))].sort().join(',')} value={draft.supplierId || ''} onChange={supplierId => setDraft(current => current ? { ...current, supplierId } : current)} onAdd={draft.kind === 'purchase' && can('inventorySupplierManage') ? name => { setError(''); setSupplierFromDraft(true); setSupplier({ name, contact: '', phone: '' }); } : undefined} />)}
      {draft.kind === 'dispatch' && <>{field('客户', <InventorySearchPicker name="客户" placeholder="请选择或输入客户名称" options={[...data.clients, ...addedClients.filter(item => !data.clients.some(existing => existing.id === item.id))].map(item => ({ id: item.id, name: item.company || item.id }))} value={draft.clientId || ''} onChange={clientId => setDraft(current => current ? { ...current, clientId, feeDocId: '' } : current)} onAdd={onAddClient ? name => { setClientAdding(true); onAddClient(name, client => { setAddedClients(current => [...current, client]); setDraft(current => current ? { ...current, clientId: client.id, feeDocId: '' } : current); setClientAdding(false); }, () => setClientAdding(false)); } : undefined} />)}{field('出库模式', <select value={draft.mode} onChange={e => setDraft({ ...draft, mode: e.target.value })}><option value="linked">关联费用单据</option>{can('inventorySaleEdit') && can('inventorySalePrice') && <option value="sale">独立商品销售</option>}</select>)}{draft.mode === 'linked' ? field('费用单据', <select required value={draft.feeDocId || ''} onChange={e => setDraft({ ...draft, feeDocId: e.target.value })}>{options(data.fees.filter(item => item.clientId === draft.clientId).map(item => ({ id: item.docId, name: `${item.feeType || '费用'} · ${money(item.fee)} · ${item.docId.slice(0, 8)}` })))}</select>) : field('业务经理', <select required value={draft.employee || ''} onChange={e => setDraft({ ...draft, employee: e.target.value })}><option value="">请选择业务经理</option>{draft.employee && !employees.includes(draft.employee) && <option value={draft.employee}>{draft.employee}</option>}{employees.map(employee => <option key={employee} value={employee}>{employee}</option>)}</select>)}</>}
      {draft.kind === 'customerReturn' && field('原出库单', <select required value={draft.sourceId || ''} onChange={e => sourceSelected(e.target.value)}>{options(returnSources(draft.lines).map(item => ({ id: item.id, name: `${item.date} · ${client(item.clientId)} · ${item.id}` })))}</select>)}
      {['customerReturn', 'scrap'].includes(draft.kind || '') && field('库存状态', <select value={draft.bucket} onChange={e => setDraft({ ...draft, bucket: e.target.value })}><option value="sellable">可售</option><option value="pending">待处理</option></select>)}
      {draft.kind === 'purchase' && can('inventoryCost') && field('运费', <input type="number" min="0" step="0.01" value={draft.freight || 0} onChange={e => setDraft({ ...draft, freight: Number(e.target.value) })} />)}
      {field('备注 / 原因', <input required={['count', 'repair', 'scrap'].includes(draft.kind || '')} value={draft.note} onChange={e => setDraft({ ...draft, note: e.target.value })} />)}
    </div><div className="inventory-lines">{draft.lines?.map((line, index) => {
      const item = data.products.find(row => row.id === line.productId), intake = ['purchase', 'opening'].includes(draft.kind || '');
      const selectableProducts = data.products;
      const source = data.documents.find(doc => doc.id === draft.sourceId);
      const availableDevices = data.devices.filter(device => device.productId === line.productId && (draft.kind === 'customerReturn' ? device.state === 'delivered' && device.dispatchId === source?.id : device.state === (draft.kind === 'repair' || draft.kind === 'scrap' && draft.bucket === 'pending' ? 'pending' : 'sellable')));
      const serialText = line.serials.map(serial => serial.serial + (serial.mac ? ',' + serial.mac : '')).join('\n');
      const serialInput = (label: string) => field(label, <textarea placeholder="可连续扫码；手动用逗号、斜杠或回车分隔" defaultValue={serialText} onChange={event => { const serials = parseSerialInput(event.target.value); changeLine(index, { serials, ...(draft.kind !== 'count' && serials.length > Number(line.quantity || 0) ? { quantity: String(serials.length) } : {}) }); }} />);
      const deviceOptions = (devices: typeof availableDevices) => <div className="inventory-device-options">{devices.map(device => <label className="inventory-check" key={device.id}><input type="checkbox" checked={line.deviceIds.includes(device.id)} onChange={event => { const deviceIds = event.target.checked ? [...line.deviceIds, device.id] : line.deviceIds.filter(id => id !== device.id); changeLine(index, { deviceIds, ...(draft.kind === 'dispatch' ? { quantity: String(deviceIds.length) } : {}) }); }} />{device.serial}{device.state === 'pending' ? ' · 待处理' : ''}</label>)}</div>;
const productPicker = ['purchase', 'dispatch', 'opening'].includes(draft.kind || '') ? <PurchaseProductPicker products={data.products} onScan={draft.kind === 'dispatch' ? code => scanDispatchProduct(index, code) : undefined} devices={draft.kind === 'dispatch' ? data.devices : undefined} value={line.productId} onChange={id => selectProduct(index, id)} onAdd={draft.kind !== 'opening' && can('inventoryProducts') ? query => { setError(''); setProductTargetLine(index); setProduct({ ...blankProduct(), name: query }); } : undefined} /> : <select required value={line.productId} onChange={e => selectProduct(index, e.target.value)}>{options(selectableProducts.map(row => ({ id: row.id, name: `${row.code} · ${row.name}` })))}</select>;
return <div className="inventory-line" key={index}><div className={`inventory-line-fields${draft.kind === 'purchase' ? ` inventory-line-fields-payment${(line.supplierPaymentStatus ?? draft.supplierPaymentStatus) === 'paid' ? ' has-payment-account' : ''}` : draft.kind === 'dispatch' && draft.mode === 'sale' ? ' inventory-line-fields-sale' : ''}`}>{field('商品', productPicker)}{draft.kind === 'count' ? <>{field('可售实数', <input required type="number" min="0" step={item?.precision === 0 ? '1' : '0.001'} value={line.sellable} onChange={e => changeLine(index, { sellable: e.target.value })} />)}{field('待处理实数', <input required type="number" min="0" step={item?.precision === 0 ? '1' : '0.001'} value={line.pending} onChange={e => changeLine(index, { pending: e.target.value })} />)}</> : field('数量', <input required type="number" min={item?.precision === 0 ? '1' : '0.001'} step={item?.precision === 0 ? '1' : '0.001'} value={line.quantity} onChange={e => changeLine(index, { quantity: e.target.value })} />)}{draft.kind === 'customerReturn' && can('inventorySalePrice') && field('应退金额', <input aria-label={`应退金额 ${index + 1}`} type="number" min="0" step="0.01" placeholder="自动计算" disabled={!can('inventorySaleEdit')} value={line.requestedRefundAmount ?? ''} onChange={e => changeLine(index, { requestedRefundAmount: e.target.value })} />)}{(intake || draft.kind === 'supplierReturn' || draft.kind === 'dispatch' && draft.mode === 'sale') && (can('inventoryCost') || draft.mode === 'sale') && field(draft.kind === 'supplierReturn' ? '退货价' : '单价', <input type="number" min="0" step="0.01" value={line.unitPrice || 0} onChange={e => changeLine(index, { unitPrice: e.target.value })} />)}{draft.kind === 'purchase' && field('付款状态', <select value={line.supplierPaymentStatus ?? draft.supplierPaymentStatus ?? (draft.id ? '' : 'onAccount')} onChange={e => changeLine(index, { supplierPaymentStatus: e.target.value as 'paid' | 'onAccount' })}>{draft.id && !line.supplierPaymentStatus && !draft.supplierPaymentStatus && <option value="" disabled>未设置</option>}<option value="onAccount">挂账</option><option value="paid">已支付</option></select>)}{draft.kind === 'purchase' && (line.supplierPaymentStatus ?? draft.supplierPaymentStatus) === 'paid' && field('付款账户', <PaymentAccountSelect label={`付款账户 ${index + 1}`} value={line.paymentMethod || ''} accountId={line.paymentAccountId || ''} onChange={(paymentMethod, paymentAccountId) => changeLine(index, { paymentMethod, paymentAccountId })} />)}{draft.kind === 'dispatch' && draft.mode === 'sale' && <>{field('付款状态', <select value={line.paymentStatus || 'unpaid'} onChange={e => changeLine(index, { paymentStatus: e.target.value as 'paid' | 'unpaid' })}><option value="unpaid">未支付</option><option value="paid">已支付</option></select>)}{line.paymentStatus !== 'paid' ? field('预计支付时间', <input type="date" value={line.expectedPaymentDate ?? draft.expectedPaymentDate ?? ''} onChange={e => changeLine(index, { expectedPaymentDate: e.target.value })} />) : field('支付方式', <PaymentAccountSelect label={`支付方式 ${index + 1}`} value={line.paymentMethod || ''} accountId={line.paymentAccountId || ''} onChange={(next, accountId) => changeLine(index, { paymentMethod: next, paymentAccountId: accountId })} />)}</>}{['purchase', 'dispatch'].includes(draft.kind || '') && field(draft.kind === 'purchase' ? '采购发票' : '客户发票', <select aria-label={`发票要求 ${index + 1}`} value={line.invoiceStatus || 'unknown'} onChange={e => changeLine(index, { invoiceStatus: e.target.value as InventoryLine['invoiceStatus'] })}>{(!line.invoiceStatus || line.invoiceStatus === 'unknown') && <option value="unknown" disabled>请选择</option>}{line.invoiceStatus === 'included' && <option value="included">含票（历史未分类）</option>}{line.invoiceStatus === 'required' && <option value="required">需要发票（历史未分类）</option>}{draft.kind === 'purchase' ? <>{Object.entries(invoiceTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}<option value="excluded">不含票</option></> : <>{Object.entries(invoiceTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}<option value="notRequired">无需发票</option></>}</select>)}{icon('删除明细', () => { setDraft({ ...draft, lines: draft.lines?.filter((_, i) => i !== index) }); }, <Trash2 size={16} />)}</div>
      {draft.kind === 'dispatch' && item && <PurchaseSourcePicker data={data} line={line} product={item} index={index} canCost={can('inventoryCost')} onChange={purchaseSources => changeLine(index, { purchaseSources })} />}
      {draft.kind === 'count' && line.productId && <InventoryCountPreview data={data} lines={[line]} editing />}
      {item?.serialized && draft.kind === 'count' && <>{deviceOptions(data.devices.filter(device => device.productId === line.productId && ['sellable', 'pending'].includes(device.state)))}{serialInput('盘盈序列号 / MAC')}</>}
      {item?.serialized && draft.kind !== 'count' && (intake ? serialInput('序列号 / MAC') : deviceOptions(draft.kind === 'dispatch' && scannedProductIds.includes(line.productId) ? availableDevices.filter(device => line.deviceIds.includes(device.id)) : availableDevices))}
      </div>;
    })}</div><button type="button" onClick={() => setDraft({ ...draft, lines: [...(draft.lines || []), blankLine()] })}><Plus size={16} />增加明细</button><div className="inventory-document-attachments"><strong>附件</strong><button type="button" className="secondary-btn" disabled={busy} onClick={() => documentFileInput.current?.click()}><Paperclip size={15} />{busy ? '上传中…' : '添加附件'}</button><input ref={documentFileInput} type="file" hidden multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt" disabled={busy} onChange={e => { const files = Array.from(e.target.files || []); e.target.value = ''; if (files.length) void upload(files); }} /><div className="inventory-document-attachment-list" aria-live="polite">{draft.attachments?.map(file => <span className="inventory-document-attachment" key={file.id}><a href={file.url} target="_blank" rel="noreferrer" title={`在线预览 ${file.name}`}>{file.name}</a>{icon(`移除附件${file.name}`, () => setDraft(current => current ? { ...current, attachments: current.attachments?.filter(row => row.id !== file.id) } : current), <X size={14} />)}</span>)}</div></div><footer><button disabled={busy || !draft.lines?.length}><Check size={16} />保存草稿</button></footer>{scanNoticeOpen && <dialog className="inventory-scan-notice" aria-label="序列号提示" ref={node => { if (node && !node.open) node.showModal(); }} onCancel={event => event.preventDefault()} onKeyDown={event => event.stopPropagation()}><h3>提示</h3><p>未找到该序列号商品，请先入库！</p><footer><button type="button" autoFocus onClick={event => { event.currentTarget.closest('dialog')?.close(); setScanNoticeOpen(false); }}><Check size={16} />确认</button></footer></dialog>}</form>, false)}
    {salePayment && modal('修改支付方式', () => { if (!busy) setSalePayment(null); }, <form onSubmit={async event => {
      event.preventDefault();
      const saved = await command('salePayment.account', { id: salePayment.document.id, version: salePayment.document.version, lineId: salePayment.line.id, reviewVersion: salePayment.line.receiptReviewVersion || 0, accountId: salePayment.accountId });
      if (saved) setSalePayment(null);
    }}><div className="inventory-fields"><label>商品<select value={salePayment.line.id} disabled={busy} onChange={event => { const line = salePayment.document.lines.find(item => item.id === event.target.value)!; setSalePayment({ ...salePayment, line, accountId: line.paymentAccountId || '', method: line.paymentMethod || '' }); }}>{salePayment.document.lines.filter(line => line.paymentStatus === 'paid').map(line => <option key={line.id} value={line.id}>{line.productName}</option>)}</select></label><label>支付方式<PaymentAccountSelect label="支付方式" value={salePayment.method} accountId={salePayment.accountId} disabled={busy} onChange={(method, accountId) => setSalePayment({ ...salePayment, method, accountId })} /></label></div><footer><button type="button" disabled={busy} onClick={() => setSalePayment(null)}>取消</button><button disabled={busy || !salePayment.accountId}><Check size={16} />保存</button></footer></form>)}
    {detail?.kind === 'dispatch' && !invoiceSource && !salePayment && modal('单据详情', () => setDetail(null), <DispatchDocumentDetails document={detail} data={data} can={can} busy={busy} operator={operator}
      onPayment={line => setSalePayment({ document: detail, line, accountId: line.paymentAccountId || '', method: line.paymentMethod || '' })}
      onInvoice={line => setInvoiceSource({ sourceType: 'dispatchLine', documentId: detail.id, sourceId: line.id! })}
      onClient={() => onClient(detail.clientId!, detail.feeDocId!)} onPrint={() => printDispatch(detail, data, documentOperator(detail), can('inventorySalePrice'))}
      onReverse={() => setDecision({ document: detail, action: 'reverse' })} actions={docActions(detail)} />, true, 'dispatch-sheet-dialog')}
    {purchasePayment && modal('修改付款账户', () => { if (!busy) setPurchasePayment(null); }, <form onSubmit={async event => {
      event.preventDefault();
      const saved = await command('purchasePayment.account', { id: purchasePayment.document.id, version: purchasePayment.document.version, lineId: purchasePayment.line.id, accountId: purchasePayment.accountId });
      if (saved) setPurchasePayment(null);
    }}><div className="inventory-fields"><label>商品<input readOnly value={purchasePayment.line.productName || name(purchasePayment.line.productId)} /></label><label>付款账户<PaymentAccountSelect label="付款账户" value={purchasePayment.method} accountId={purchasePayment.accountId} disabled={busy} onChange={(method, accountId) => setPurchasePayment({ ...purchasePayment, method, accountId })} /></label></div><footer><button type="button" disabled={busy} onClick={() => setPurchasePayment(null)}>取消</button><button disabled={busy || !purchasePayment.accountId}><Check size={16} />保存</button></footer></form>)}
    {detail?.kind === 'purchase' && !invoiceSource && !salePayment && !purchasePayment && modal('单据详情', () => setDetail(null), <PurchaseDocumentDetails document={detail} data={data} can={can} busy={busy} operator={operator}
      onPayment={line => setPurchasePayment({ document: detail, line, accountId: line.paymentAccountId || '', method: line.paymentMethod || '' })}
      onInvoice={line => setInvoiceSource({ sourceType: 'purchaseLine', documentId: detail.id, sourceId: line.id! })}
      onReverse={() => setDecision({ document: detail, action: 'reverse' })} actions={!['movements', 'profitLoss'].includes(view) ? docActions(detail) : undefined} />, true, 'dispatch-sheet-dialog')}
    {detail?.kind === 'customerReturn' && !invoiceSource && !salePayment && modal('单据详情', () => setDetail(null), <CustomerReturnDocumentDetails document={detail} data={data} can={can} busy={busy} operator={operator}
      onSource={() => setDetail(data.documents.find(item => item.id === detail.sourceId) || null)} onClient={() => onClient(detail.clientId!, detail.feeDocId!)}
      onReverse={() => setDecision({ document: detail, action: 'reverse' })} actions={!['movements', 'profitLoss'].includes(view) ? docActions(detail) : undefined} />, true, 'dispatch-sheet-dialog')}
    {expenseDetail && modal('费用单据详情', () => setExpenseDetail(null), <>
      <div className="inventory-fields">
        <p>费用单据：{recordNumber(expenseDetail)}</p>
        <p>供应商：{matchSupplierExpense(expenseDetail, data.suppliers).label}</p>
        <p>费用类型：{expenseDetail.costType || '—'}</p>
        <p>客户：{client(expenseDetail.clientId)}</p>
        <p>应付：{money(expenseDetail.amount)}　已付款：{money(supplierExpenseAmounts(expenseDetail).paid)}　未付款：{money(supplierExpenseAmounts(expenseDetail).remaining)}</p>
        <p>日期：{expenseDetail.createdAt.slice(0, 10)}{expenseDetail.reimburser ? `　报销人：${expenseDetail.reimburser}` : ''}</p>
      </div>
      <div className="inventory-detail-notes"><div><strong>附件</strong><RecordAttachmentLinks attachments={expenseDetail.attachments} iconOnly /></div><div><strong>备注</strong><span className={`fee-note-cell${expenseDetail.note?.trim() ? '' : ' record-empty-value'}`}>{expenseDetail.note?.trim() || '-'}</span></div></div>
    </>, false, 'supplier-expense-detail-dialog')}
    {detail && !['dispatch', 'purchase', 'customerReturn'].includes(detail.kind) && !invoiceSource && !salePayment && modal('单据详情', () => setDetail(null), <>
      {['purchase', 'dispatch'].includes(detail.kind) && <div className="inventory-fields">{detail.lines.map((line, index) => <p key={line.id || index}>{name(line.productId)} · 发票：{(invoiceTypes[line.invoiceStatus || 'unknown'] || ({ included: '含票', excluded: '不含票', required: '需要发票', notRequired: '无需发票', unknown: '请选择' } as Record<string, string>)[line.invoiceStatus || 'unknown'])}{line.id && can('invoiceLedgerView') && (detail.kind !== 'dispatch' || invoiceRequired(line.invoiceStatus)) && <button type="button" aria-label={`查看商品行发票 ${detail.id} ${line.id}`} onClick={() => setInvoiceSource({ sourceType: detail.kind === 'purchase' ? 'purchaseLine' : 'dispatchLine', documentId: detail.id, sourceId: line.id! })}><Eye size={16} />发票明细</button>}</p>)}</div>}
      {can('inventoryCost') && <SupplierOffsetRecords document={detail} operator={operator} />}
      <PurchaseSourceDetails data={data} lines={detail.lines} canCost={can('inventoryCost')} />
      <div className="inventory-fields"><p>版本：{detail.version}</p><p>操作员：{documentOperator(detail)}</p><p>创建人：{operator(detail.createdBy)}</p><p>确认人：{operator(detail.confirmedBy)}</p></div>
      <div className="inventory-fields"><p>{kinds[detail.kind]} · {statuses[detail.status]}</p><p>{detail.date} · {detail.supplierName || client(detail.clientId)}</p><p>单号：{recordNumber(detail)}</p></div>
      <ScrollableRecords className="inventory-table-wrap"><table><thead><tr><th>商品名称</th><th>商品型号</th><th>数量</th>{detail.kind === 'purchase' && can('inventoryCost') && <><th>采购单价</th><th>采购金额</th></>}{detail.kind === 'dispatch' && detail.mode === 'sale' && <><th>付款状态</th><th>支付方式 / 预计支付时间</th></>}{detail.kind === 'purchase' && <th>付款状态</th>}{detail.kind !== 'purchase' && can('inventoryCost') && <th>成本</th>}{detail.kind === 'dispatch' && detail.mode === 'sale' && can('inventorySalePrice') && <th>售价</th>}{detail.lines.some(line => data.products.find(item => item.id === line.productId)?.serialized) && <th>序列号 / MAC</th>}{detail.kind === 'dispatch' && detail.mode === 'sale' && detail.status === 'confirmed' && can('paymentEdit') && can('clients') && <th>操作</th>}</tr></thead><tbody>{detail.lines.map((line, i) => { const product = data.products.find(item => item.id === line.productId); return <tr key={i}><td>{name(line.productId)}</td><td>{product?.specification || '-'}</td><td>{detail.kind === 'count' ? `可售 ${(line.countedSellable || 0) / 1000} / 待处理 ${(line.countedPending || 0) / 1000}` : line.quantity}</td>{detail.kind === 'purchase' && can('inventoryCost') && <><td>{money(Number(line.unitPrice || 0))}</td><td>{money(Number(line.quantity) * Number(line.unitPrice || 0))}</td></>}{detail.kind === 'purchase' && <td>{(line.supplierPaymentStatus ?? detail.supplierPaymentStatus) === 'paid' ? '已支付' : (line.supplierPaymentStatus ?? detail.supplierPaymentStatus) === 'onAccount' ? '挂账' : '未设置'}</td>}{detail.kind === 'dispatch' && detail.mode === 'sale' && <><td>{line.paymentStatus === 'paid' ? '已支付' : '未支付'}</td><td>{line.paymentStatus === 'paid' ? line.paymentMethod || '未选择' : line.expectedPaymentDate ?? detail.expectedPaymentDate ?? '未设置'}</td></>}{detail.kind !== 'purchase' && can('inventoryCost') && <td>{money(line.cost === undefined ? undefined : line.cost / 100)}</td>}{detail.kind === 'dispatch' && detail.mode === 'sale' && can('inventorySalePrice') && <td>{line.unitPrice === undefined ? '-' : money(Number(line.unitPrice))}</td>}{detail.lines.some(item => data.products.find(product => product.id === item.productId)?.serialized) && <td>{product?.serialized ? line.serials.map(serial => serial.serial + (serial.mac ? ` / ${serial.mac}` : '')).join(', ') || '-' : '-'}</td>}{detail.kind === 'dispatch' && detail.mode === 'sale' && detail.status === 'confirmed' && can('paymentEdit') && can('clients') && <td>{line.paymentStatus === 'paid' ? <button type="button" disabled={busy} onClick={() => setSalePayment({ document: detail, line, accountId: line.paymentAccountId || '', method: line.paymentMethod || '' })}><Pencil size={16} />修改支付方式</button> : '-'}</td>}</tr>; })}</tbody></table></ScrollableRecords>
      <div className="inventory-detail-notes"><div><strong>附件</strong><RecordAttachmentLinks attachments={detail.attachments} iconOnly /></div><div><strong>备注</strong><span className={`fee-note-cell${detail.note?.trim() ? '' : ' record-empty-value'}`}>{detail.note?.trim() || '-'}</span></div></div>{detail.sourceId && <button onClick={() => setDetail(data.documents.find(item => item.id === detail.sourceId) || null)}><Eye size={16} />原出库单</button>}{detail.clientId && detail.feeDocId && <button onClick={() => onClient(detail.clientId!, detail.feeDocId!)}><Eye size={16} />客户费用单</button>}{!['movements', 'profitLoss'].includes(view) && docActions(detail)}</>)}
    {supplierPayment && (() => {
      const document = data.documents.find(item => item.id === supplierPayment.id);
      const settlement = document && purchaseSettlement(document);
      const payments = document?.supplierPayments || [];
      const historical = settlement?.paid === undefined ? undefined : Math.max(0, Math.round(settlement.paid * 100) - payments.reduce((sum, item) => sum + Math.round(item.amount * 100), 0)) / 100;
      return modal('付款明细', () => setSupplierPayment(null), <>
        <div className="inventory-fields"><p>采购单：{supplierPayment.id}</p><p>应付：{money(settlement?.payable)}　已付款：{money(settlement?.paid)}　未付款：{money(settlement?.debt)}</p></div>
        {document && <p>退货冲抵：{money(supplierOffsetAmount(document))}</p>}
        <SupplierOffsetRecords document={document} operator={operator} />
        {historical !== undefined && historical > 0 && <p>历史已付款：{money(historical)}</p>}
        <ScrollableRecords className="inventory-table-wrap"><table><thead><tr><th>付款日期</th><th>本次付款金额</th><th>付款方式</th><th>备注</th><th>附件</th><th>操作员</th>{can('supplierPaymentDelete') && !data.financeWorkflow?.enabled && <th>操作</th>}</tr></thead><tbody>{payments.map(item => <tr key={item.id}><td>{item.date}</td><td>{money(item.amount)}</td><td>{item.method}</td><td>{item.note}</td><td>{item.attachments?.length ? item.attachments.map(file => <p key={file.id}><a href={file.url} target="_blank" rel="noreferrer">{file.name}</a></p>) : <><span>未上传</span>{can('supplierPaymentCreate') && <label className="inventory-upload">补传附件<input aria-label={`补传付款附件 ${item.id}`} type="file" disabled={busy} onChange={event => { const file = event.target.files?.[0]; if (file) void upload(file, 'payment', item.id); event.target.value = ''; }} /></label>}</>}</td><td>{operator(item.createdBy)}</td>{can('supplierPaymentDelete') && !data.financeWorkflow?.enabled && <td>{!data.financeWorkflow?.enabled && <>{can('supplierPaymentCreate') && icon('修改付款记录', () => { setError(''); setFundsEdit({ purchase: document!, payment: item }); }, <Pencil size={16} />)}{icon('删除付款记录', () => { setError(''); setPaymentDelete({ paymentId: item.id, version: document!.version, amount: item.amount }); }, <Trash2 size={16} />)}</>}</td>}</tr>)}{!payments.length && <tr><td colSpan={can('supplierPaymentDelete') && !data.financeWorkflow?.enabled ? 7 : 6}>暂无逐笔付款记录</td></tr>}</tbody></table></ScrollableRecords>
        {paymentDelete && <div role="group" aria-label="删除付款确认"><p>确认删除这笔 {money(paymentDelete.amount)} 元付款？删除后将重新计算已付款和未付款金额。</p><footer><button disabled={busy} onClick={() => setPaymentDelete(null)}>取消删除</button><button disabled={busy} onClick={async () => { if (await command('supplierPayment.delete', { id: supplierPayment.id, version: paymentDelete.version, paymentId: paymentDelete.paymentId })) setPaymentDelete(null); }}><Trash2 size={16} />确认删除付款</button></footer></div>}
        {can('supplierPaymentCreate') && !data.financeWorkflow?.enabled && settlement?.debt !== undefined && settlement.debt > 0 && <footer><button disabled={busy} onClick={() => { setFundsPurchase(document!); setSupplierPayment(null); }}><Check size={16} />登记付款</button></footer>}
        {can('supplierPaymentCreate') && data.financeWorkflow?.enabled && settlement?.debt !== undefined && settlement.debt > 0 && <form onSubmit={async event => { event.preventDefault(); if (busy) return; if (!supplierPayment.attachments.length) { setError('请上传付款附件'); return; } const { payable: _payable, ...payment } = supplierPayment; if (await command('supplierPayment.add', { ...payment, version: document!.version })) setSupplierPayment(null); }}><div className="inventory-fields">
          {field('本次付款金额', <input required type="number" min="0.01" max={settlement.debt} step="0.01" value={supplierPayment.amount} onChange={event => setSupplierPayment({ ...supplierPayment, amount: event.target.value })} />)}
          {field('付款日期', <input required type="date" value={supplierPayment.date} onChange={event => setSupplierPayment({ ...supplierPayment, date: event.target.value })} />)}
          {field('付款方式', <PaymentAccountSelect value={supplierPayment.method} onChange={next => setSupplierPayment({ ...supplierPayment, method: next })} />)}
          {field('付款备注', <input value={supplierPayment.note} onChange={event => setSupplierPayment({ ...supplierPayment, note: event.target.value })} />)}
        </div><div className="record-attachments full">
          <div className="record-attachments-head"><div><strong>付款附件</strong></div><button type="button" className="secondary-btn" disabled={busy} onClick={() => paymentFileInput.current?.click()}><Paperclip size={15} />{busy ? '上传中…' : '添加附件'}</button><input ref={paymentFileInput} aria-label="付款附件" type="file" hidden multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt" disabled={busy} onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; if (files.length) void upload(files, 'payment'); }} /></div>
          <div className="attachment-list" aria-live="polite">{supplierPayment.attachments.map(file => <div className="attachment-item" key={file.id}><a href={file.url} target="_blank" rel="noreferrer" title={`在线预览 ${file.name}`}>{file.name}</a><button type="button" className="icon-btn danger" disabled={busy} aria-label={`移除付款附件${file.name}`} title={`移除付款附件${file.name}`} onClick={() => setSupplierPayment(current => current ? { ...current, attachments: current.attachments.filter(item => item.id !== file.id) } : current)}><Trash2 size={14} /></button></div>)}</div>
        </div>
        <footer><button disabled={busy}><Check size={16} />{data.financeWorkflow?.enabled ? '提交付款申请' : '登记付款'}</button></footer></form>}
        {settlement?.paid === undefined && <p>历史付款状态未设置，请先核实原采购单付款金额。</p>}
      </>);
    })()}
    {refund && (() => {
      const document = data.documents.find(item => item.id === refund.id);
      const customerDocument = data.documents.find(item => item.id === refund.sourceId);
      const settlement = data.settlements.find(item => item.docId === refund.docId && item.clientId === refund.clientId);
      const remaining = document ? supplierReturnRemaining(document) : customerDocument?.refundable;
      const records = refund.id ? data.refunds.filter(item => item.sourceId === refund.id && item.supplierId) : data.refunds.filter(item => !item.supplierId && item.docId === refund.docId && item.clientId === refund.clientId && (!item.sourceId || item.sourceId === refund.sourceId));
      return modal(refund.id ? '登记供应商退款到账' : '登记客户退款', () => setRefund(null), <>
        {refund.id && document && <><p>已冲抵：{money(supplierOffsetAmount(document))}　供应商待退款：{money(remaining)}</p><SupplierOffsetRecords document={document} operator={operator} /></>}
        {!refund.id && <><div className="inventory-fields"><p>退货单：{refund.sourceId}</p><p>费用单：{refund.docId}　待退款：{money(remaining)}</p><p>退货后应收：{money(settlement?.revenue)}　累计收款：{money(settlement?.collected)}　累计退款：{money(settlement?.refunded)}　待收款：{money(settlement?.debt)}</p></div><ScrollableRecords className="inventory-table-wrap"><table><thead><tr><th>退款日期</th><th>退款金额</th><th>方式</th><th>备注</th><th>附件</th><th>操作员</th><th>状态</th><th>操作</th></tr></thead><tbody>{records.map(item => <tr key={item.id}><td>{item.date}</td><td>{money(item.amount)}</td><td>{item.method}</td><td>{item.note || '-'}</td><td>{item.attachments?.length ? item.attachments.map(file => <a key={file.id} href={file.url} target="_blank" rel="noreferrer">{file.name}</a>) : '未上传'}</td><td>{operator(item.createdBy)}</td><td>{item.status === 'cancelled' ? '已撤销' : '已退款'}</td><td>{item.status !== 'cancelled' && can('customerRefundDelete') && icon('撤销退款', () => setRefundCancelId(item.id), <Undo2 size={16} />)}</td></tr>)}{!records.length && <tr><td colSpan={8}>暂无退款记录</td></tr>}</tbody></table></ScrollableRecords>{refundCancelId && <div role="alert"><p>确认撤销这笔退款？撤销后将恢复待退款余额。</p><button type="button" disabled={busy} onClick={async () => { if (await command('refund.cancel', { id: refundCancelId })) setRefundCancelId(null); }}>确认撤销退款</button><button type="button" disabled={busy} onClick={() => setRefundCancelId(null)}>取消</button></div>}</>}
        {refund.id && <><div className="inventory-fields"><p>退货单：{refund.id}</p><p>应退：{money(document?.receivable)}　已到账：{money(document?.received)}　未到账：{money(remaining)}</p></div><ScrollableRecords className="inventory-table-wrap"><table><thead><tr><th>退款日期</th><th>退款金额</th><th>到账方式</th><th>备注</th><th>附件</th><th>操作员</th><th>操作</th></tr></thead><tbody>{records.map(item => <tr key={item.id}><td>{item.date}</td><td>{money(item.amount)}</td><td>{item.method}</td><td>{item.note}</td><td>{item.attachments?.length ? item.attachments.map(file => <p key={file.id}><a href={file.url} target="_blank" rel="noreferrer">{file.name}</a></p>) : '未上传'}</td><td>{operator(item.createdBy)}</td><td>{can('inventoryCost') && document?.status === 'confirmed' && <>{can('supplierRefundCreate') && icon('修改退款记录', () => { setError(''); setRefundAccountId(item.fundsAccountId || item.accountId || ''); setRefund({ id: refund.id, refundId: item.id, version: item.version || 1, amount: String(item.amount), date: item.date, method: item.method, note: item.note || '', attachments: item.attachments || [] }); }, <Pencil size={16} />)}{can('supplierRefundDelete') && icon('删除退款记录', () => setRefundDelete({ id: item.id, amount: item.amount, version: item.version || 1 }), <Trash2 size={16} />)}</>}</td></tr>)}{!records.length && <tr><td colSpan={7}>暂无退款记录</td></tr>}</tbody></table></ScrollableRecords>{refundDelete && <div role="group" aria-label="删除退款确认"><p>确认删除这笔 {money(refundDelete.amount)} 元退款到账记录？删除后将恢复未到账余额。</p><footer><button type="button" disabled={busy} onClick={() => setRefundDelete(null)}>取消删除</button><button type="button" disabled={busy} onClick={async () => { if (await command('supplierRefund.delete', { id: refund.id, version: refundDelete.version, refundId: refundDelete.id })) setRefundDelete(null); }}><Trash2 size={16} />确认删除退款</button></footer></div>}</>}
        {(() => {
          const previous = refund.refundId ? (data?.refunds.find(item => item.id === refund.refundId)?.amount || 0) : 0;
          const limit = (remaining || 0) + previous;
          const allowed = refund.refundId ? can('supplierRefundCreate') : refund.id ? can('supplierRefundCreate') : can('customerRefundCreate');
          return allowed && (refund.refundId || remaining !== undefined && remaining > 0) && <form onSubmit={async e => { e.preventDefault(); if (busy) return; if (!refund.attachments.length) { setError('请上传退款附件'); return; } if (!refundAccountId) { setError('请选择退款账户'); return; } if (await command(refund.refundId ? 'supplierRefund.edit' : refund.id ? 'supplierRefund.save' : 'refund.save', { ...refund, accountId: refundAccountId })) setRefund(null); }}><div className="inventory-fields">{field('金额', <input required type="number" min="0.01" max={limit} step="0.01" value={refund.amount} onChange={e => setRefund({ ...refund, amount: e.target.value })} />)}{field('日期', <input required type="date" value={refund.date} onChange={e => setRefund({ ...refund, date: e.target.value })} />)}{field('方式', <PaymentAccountSelect label="退款方式" value={refund.method} accountId={refundAccountId} onChange={(next, id) => { setRefund({ ...refund, method: next }); setRefundAccountId(id); }} />)}{field('备注', <input value={refund.note} onChange={e => setRefund({ ...refund, note: e.target.value })} />)}</div>
          <div className="record-attachments full">
            <div className="record-attachments-head"><div><strong>退款附件（必填）</strong></div><button type="button" className="secondary-btn" disabled={busy} onClick={() => refundFileInput.current?.click()}><Paperclip size={15} />{busy ? '上传中…' : '添加附件'}</button><input ref={refundFileInput} aria-label="退款附件" type="file" hidden multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt" disabled={busy} onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; if (files.length) void upload(files, 'refund'); }} /></div>
            <div className="attachment-list" aria-live="polite">{refund.attachments.map(file => <div className="attachment-item" key={file.id}><a href={file.url} target="_blank" rel="noreferrer" title={`在线预览 ${file.name}`}>{file.name}</a><button type="button" className="icon-btn danger" disabled={busy} aria-label={`移除退款附件${file.name}`} title={`移除退款附件${file.name}`} onClick={() => setRefund(current => current ? { ...current, attachments: current.attachments.filter(item => item.id !== file.id) } : current)}><Trash2 size={14} /></button></div>)}</div>
          </div>
          <footer className="inventory-refund-actions"><button disabled={busy || !refund.amount || Number(refund.amount) <= 0}><Check size={16} />{refund.refundId ? '保存修改' : '登记'}</button></footer></form>;
        })()}
      </>);
    })()}
    {invoiceSource && <BusinessInvoiceDetails key={JSON.stringify(invoiceSource)} source={invoiceSource} onClose={() => { setInvoiceSource(null); void load(); }} />}
    {decision && modal(decision.action === 'confirm' ? '确认单据' : decision.action === 'reverse' ? '撤销单据' : decision.action === 'delete' ? '删除已取消单据' : '取消草稿', () => setDecision(null), <><p>{kinds[decision.document.kind]} · {recordNumber(decision.document)}</p>{decision.action === 'confirm' && <>{decision.document.kind === 'count' && <InventoryCountPreview data={data} lines={decision.document.lines} />}{decision.document.kind === 'opening' && <p>确认后增加期初库存及库存成本，请核对是否已通过采购或其他期初单入库，避免重复。</p>}{decision.document.kind === 'repair' && <p>确认后将待处理库存转为可售库存，库存总数量不变。</p>}{decision.document.kind === 'scrap' && <p className="inventory-error">确认报废后将减少{decision.document.bucket === 'pending' ? '待处理' : '可售'}库存，并登记报废损失。原因：{decision.document.note}</p>}</>}{decision.action === 'reverse' && <p>撤销将冲回本单库存及关联业务，请确认后继续。</p>}<footer><button disabled={busy} onClick={async () => { if (await command(`document.${decision.action}`, { id: decision.document.id, version: decision.document.version })) { setDecision(null); setDetail(null); } }}><Check size={16} />确认</button></footer></>)}
  </section>;
}
