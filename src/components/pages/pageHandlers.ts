/**
 * 页面装配回调工厂：把 App 中原本内联在视图调用处的长回调收拢到独立模块，
 * App 只传依赖对象并引用工厂返回值，避免视图调用处再出现大段箭头函数。
 */
import { MAX_ATTACHMENT_SIZE, isSupportedAttachment, uploadAttachment } from '../../services/attachments';
import type { FundsSource } from '../../types/funds';
import type { BusinessInvoiceSource } from '../../services/businessInvoiceSources';
import type { OpenInvoiceCustomer } from '../InvoiceCustomerLink';
import type { InventoryData } from '../../types/inventory';

/** 依赖对象：字段与 App 现有状态/方法同名，工厂内部解构使用。 */
type Deps = Record<string, any>;

export function createFundsHandlers(deps: Deps) {
  const {
    canAccess, setCompanyExpensesExpanded, setFundsSourceFocus, setActive,
    canViewDailyExpenses, dailyExpenses, setDailyExpenseSearch, setDailyExpenseFilters, setDailyExpensePage,
    canViewInventory, setInventoryView, setInventorySourceId, setInventorySourceAsList,
    canViewClients, canViewCost, canViewFee, canViewPayment, clients, costs, records, payments,
    setSelectedId, setProfitDetailScope, setFeeRecordSearch, setDetailFeePage, setDetailPaymentPage, setDetailCostPage,
    setPendingCostRecordSelection, setPendingCostId, setCostRecordSelection, setRecordTab,
  } = deps;

  function openFundsBusiness(source: FundsSource, target: FundsSource['records'][number]) {
    const denied = () => { throw new Error('来源记录不存在或无业务页面查看权限'); };
    if (source.type === 'borrowing') { if (!canAccess('borrowingView')) return denied(); setCompanyExpensesExpanded(true); setFundsSourceFocus({ type: source.type, id: target.id, keyword: target.sourceNumber || target.id }); setActive('borrowing'); return; }
    if (source.type === 'payrollPayment') {
      if (!canAccess('payroll')) return denied();
      setFundsSourceFocus({ type: source.type, id: target.id }); setActive('payroll'); return;
    }
    if (source.type === 'dailyExpensePayment') {
      if (!canViewDailyExpenses || !dailyExpenses.some((item: { id: string }) => item.id === target.id)) return denied();
      setDailyExpenseSearch(''); setDailyExpenseFilters({ startDate: '', endDate: '', expenseType: '', reimburser: '' }); setDailyExpensePage(1);
      setFundsSourceFocus({ type: source.type, id: target.id }); setActive('dailyExpenses'); return;
    }
    if (source.type === 'supplierPayment' || source.type === 'supplierRefund' || (target.inventoryDocumentId && source.type === 'customerRefund')) {
      if (!canViewInventory || !canAccess(source.type === 'supplierPayment' ? 'inventoryPurchaseView' : source.type === 'supplierRefund' ? 'inventorySupplierReturns' : 'inventoryCustomerReturns')) return denied();
      setInventoryView(source.type === 'supplierPayment' ? 'purchase' : source.type === 'supplierRefund' ? 'supplierReturns' : 'customerReturns');
      setInventorySourceId(target.inventoryDocumentId || target.id);
      setInventorySourceAsList(true);
      setActive('inventory'); return;
    }
    const clientId = target.clientId;
    const cost = source.type === 'costPayment';
    const base = source.id.startsWith('base:');
    if (!['costPayment', 'customerReceipt', 'customerRefund'].includes(source.type) || !canViewClients || !(cost ? canViewCost : base ? canViewFee : canViewPayment) || !clientId || !clients.some((item: { id: string }) => item.id === clientId)) return denied();
    if (cost ? !costs.some((item: { id: string; clientId?: string; docId?: string }) => item.id === target.id && item.clientId === clientId && item.docId === target.documentId) : base ? !records.some((item: { id: string; clientId?: string }) => item.id === target.id && item.clientId === clientId) : !payments.some((item: { id: string; clientId?: string; docId?: string }) => item.id === target.id && item.clientId === clientId && item.docId === target.documentId)) return denied();
    setSelectedId(clientId);
    setProfitDetailScope({ clientId, docId: target.documentId, ...(cost ? { costId: target.id } : {}) });
    setFeeRecordSearch(''); setDetailFeePage(1); setDetailPaymentPage(1); setDetailCostPage(1);
    setPendingCostRecordSelection(cost ? { clientId, docId: target.documentId, costId: target.id } : null);
    setPendingCostId(null); setCostRecordSelection('');
    setFundsSourceFocus({ type: source.type, id: target.id });
    setRecordTab(cost ? 'cost' : base ? 'fee' : 'payment'); setActive('clients');
  }

  return { openSource: openFundsBusiness };
}

export function createInvoiceHandlers(deps: Deps) {
  const {
    canAccess, canCreateClient, clients, openClient, setFormClient,
    inventoryClientCreated, inventoryClientClosed,
    setSelectedId, setProfitDetailScope, setFeeRecordSearch, setDetailFeePage,
    setPendingCostRecordSelection, setPendingCostId, setCostRecordSelection, setRecordTab, setActive,
    setInventoryView, setInventorySourceId, setInventorySourceAsList, setDetailCostPage,
  } = deps;

  const onOpenClient: OpenInvoiceCustomer | undefined = canAccess('clients') ? (clientId, docId) => {
    if (!clients.some((client: { id: string }) => client.id === clientId)) return;
    setSelectedId(clientId);
    setProfitDetailScope(docId ? { clientId, docId } : null);
    setFeeRecordSearch('');
    setDetailFeePage(1);
    setPendingCostRecordSelection(null);
    setPendingCostId(null);
    setCostRecordSelection('');
    setRecordTab('fee');
    setActive('clients');
  } : undefined;

  const onOpenSource = (source: BusinessInvoiceSource, clientId?: string) => {
    if (source.sourceType === 'purchaseLine' || source.sourceType === 'dispatchLine') {
      setInventoryView(source.sourceType === 'purchaseLine' ? 'purchase' : 'dispatch');
      setInventorySourceId(source.documentId);
      setInventorySourceAsList(true);
      setActive('inventory');
    } else if (clientId && clients.some((client: { id: string }) => client.id === clientId)) {
      setSelectedId(clientId);
      setProfitDetailScope({ clientId, docId: source.documentId, ...(source.sourceType === 'cost' ? { costId: source.sourceId } : {}) });
      setFeeRecordSearch('');
      setDetailFeePage(1);
      setDetailCostPage(1);
      setPendingCostRecordSelection(source.sourceType === 'cost' ? { clientId, docId: source.documentId, costId: source.sourceId } : null);
      setPendingCostId(null);
      setCostRecordSelection('');
      setRecordTab(source.sourceType === 'cost' ? 'cost' : 'fee');
      setActive('clients');
    }
  };

  const onAddClient = canCreateClient ? (name: string, onCreated: (client: InventoryData['clients'][number]) => void, onClose: () => void) => {
    openClient('new');
    setFormClient((current: Record<string, any>) => ({ ...current, company: name }));
    inventoryClientCreated.current = onCreated;
    inventoryClientClosed.current = onClose;
  } : undefined;

  return { onOpenClient, onOpenSource, onAddClient };
}

export function createInventoryHandlers(deps: Deps) {
  const {
    canAccess, canCreateClient, setInventorySourceId, setFinancialView, setInventoryView, setActive,
    openClient, setFormClient, inventoryClientCreated, inventoryClientClosed,
    setSelectedId, setProfitDetailScope,
  } = deps;

  return {
    onCustomerRefund: canAccess('customerRefunds') ? (id: string) => {
      setInventorySourceId(id);
      setFinancialView('customerRefunds');
      setActive('financial');
    } : undefined,
    onFinancialSettlement: (kind: 'purchase' | 'supplierReturn') => setFinancialView(kind === 'purchase' ? 'supplierPurchases' : 'supplierReturns'),
    onViewChange: (view: string) => { setInventoryView(view); setActive('inventory'); },
    onAddClient: canCreateClient ? (name: string, onCreated: (client: InventoryData['clients'][number]) => void, onClose: () => void) => {
      openClient('new');
      setFormClient((current: Record<string, any>) => ({ ...current, company: name }));
      inventoryClientCreated.current = onCreated;
      inventoryClientClosed.current = onClose;
    } : undefined,
    onClient: (clientId: string, docId?: string) => {
      setSelectedId(clientId);
      setProfitDetailScope(docId ? { clientId, docId } : null);
      setActive('clients');
    },
  };
}

export function createPaymentsHandlers(deps: Deps) {
  const {
    canEditCost, openCostModal,
    setProfitDetailScope, setFeeRecordSearch, setDetailFeePage, setDetailPaymentPage,
    setDetailCostPage, setPendingCostRecordSelection, setPendingCostId, setCostRecordSelection,
    setRecordTab, setSelectedId, setActive,
  } = deps;

  return {
    onOpenClient: (clientId: string, docId?: string, costId?: string) => {
      setProfitDetailScope(docId ? { clientId, docId, costId } : null);
      setFeeRecordSearch('');
      setDetailFeePage(1);
      setDetailPaymentPage(1);
      setDetailCostPage(1);
      setPendingCostRecordSelection(docId && costId ? { clientId, docId, costId } : null);
      setPendingCostId(null);
      setCostRecordSelection('');
      setRecordTab(docId ? 'cost' : 'fee');
      setSelectedId(clientId);
      setActive('clients');
    },
    upload: async (file: File) => {
      if (!isSupportedAttachment(file)) throw new Error('不支持的附件类型');
      if (file.size > MAX_ATTACHMENT_SIZE) throw new Error('单个附件不能超过100 MB');
      return uploadAttachment(file);
    },
    removeUpload: async (id: string) => {
      await deps.apiFetch(`/api/uploads/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => null);
    },
    onEditCost: canEditCost ? (cost: { clientId?: string } & Record<string, any>) => {
      setSelectedId(cost.clientId);
      setActive('clients');
      setRecordTab('cost');
      openCostModal(cost);
    } : undefined,
  };
}
