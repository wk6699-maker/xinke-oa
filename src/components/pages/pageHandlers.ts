/**
 * 页面装配回调工厂：把 App 中原本内联在视图调用处的长回调收拢到独立模块，
 * App 只传依赖对象并引用工厂返回值，避免视图调用处再出现大段箭头函数。
 */
import { MAX_ATTACHMENT_SIZE, isSupportedAttachment, uploadAttachment } from '../../services/attachments';
import type { FundsSource } from '../../types/funds';
import type { BusinessInvoiceSource } from '../../services/businessInvoiceSources';
import type { OpenInvoiceCustomer } from '../InvoiceCustomerLink';
import type { InventoryData } from '../../types/inventory';

/**
 * 依赖对象：字段与 App 现有状态/方法同名，工厂内部解构使用。
 * 值为布尔/数组/数字文本等能精确的字段用精确类型；状态 setter 与回调保持宽松函数签名，
 * 具体参数类型由 App 侧的 Dispatch 与业务类型在编译期约束。
 */
type AnyFn = (...args: any[]) => any;

interface FundsHandlerDeps {
  canAccess: AnyFn;
  setCompanyExpensesExpanded: AnyFn;
  setFundsSourceFocus: AnyFn;
  setActive: AnyFn;
  canViewDailyExpenses: boolean;
  dailyExpenses: Array<{ id: string }>;
  setDailyExpenseSearch: AnyFn;
  setDailyExpenseFilters: AnyFn;
  setDailyExpensePage: AnyFn;
  canViewInventory: boolean;
  setInventoryView: AnyFn;
  setInventorySourceId: AnyFn;
  setInventorySourceAsList: AnyFn;
  canViewClients: boolean;
  canViewCost: boolean;
  canViewFee: boolean;
  canViewPayment: boolean;
  clients: Array<{ id: string }>;
  costs: Array<{ id: string; clientId?: string; docId?: string }>;
  records: Array<{ id: string; clientId?: string }>;
  payments: Array<{ id: string; clientId?: string; docId?: string }>;
  setSelectedId: AnyFn;
  setProfitDetailScope: AnyFn;
  setFeeRecordSearch: AnyFn;
  setDetailFeePage: AnyFn;
  setDetailPaymentPage: AnyFn;
  setDetailCostPage: AnyFn;
  setPendingCostRecordSelection: AnyFn;
  setPendingCostId: AnyFn;
  setCostRecordSelection: AnyFn;
  setRecordTab: AnyFn;
  /** 票 06：公司费用管理板块的准入键（台账容器）、容器二级视图与页签的写入入口。 */
  canViewCompanyExpenses: boolean;
  setCompanyExpenseView: AnyFn;
  setCompanyExpenseTab: AnyFn;
  /** 借款还款与退款管理仍留在财务组，仍写 financialView。 */
  setFinancialView: AnyFn;
  /** 票 04：退款管理板块的页签写入入口。 */
  setRefundTab: AnyFn;
}

interface InvoiceHandlerDeps {
  canAccess: AnyFn;
  canCreateClient: boolean;
  clients: Array<{ id: string }>;
  openClient: AnyFn;
  setFormClient: AnyFn;
  inventoryClientCreated: { current: AnyFn | null };
  inventoryClientClosed: { current: AnyFn | null };
  setSelectedId: AnyFn;
  setProfitDetailScope: AnyFn;
  setFeeRecordSearch: AnyFn;
  setDetailFeePage: AnyFn;
  setPendingCostRecordSelection: AnyFn;
  setPendingCostId: AnyFn;
  setCostRecordSelection: AnyFn;
  setRecordTab: AnyFn;
  setActive: AnyFn;
  setInventoryView: AnyFn;
  setInventorySourceId: AnyFn;
  setInventorySourceAsList: AnyFn;
  setDetailCostPage: AnyFn;
}

interface InventoryHandlerDeps {
  canAccess: AnyFn;
  canCreateClient: boolean;
  setInventorySourceId: AnyFn;
  setFinancialView: AnyFn;
  setInventoryView: AnyFn;
  setActive: AnyFn;
  openClient: AnyFn;
  setFormClient: AnyFn;
  inventoryClientCreated: { current: AnyFn | null };
  inventoryClientClosed: { current: AnyFn | null };
  setSelectedId: AnyFn;
  setProfitDetailScope: AnyFn;
  /** 票 04：退款管理板块的页签写入入口。 */
  setRefundTab: AnyFn;
}

interface PaymentsHandlerDeps {
  canEditCost: boolean;
  openCostModal: AnyFn;
  setProfitDetailScope: AnyFn;
  setFeeRecordSearch: AnyFn;
  setDetailFeePage: AnyFn;
  setDetailPaymentPage: AnyFn;
  setDetailCostPage: AnyFn;
  setPendingCostRecordSelection: AnyFn;
  setPendingCostId: AnyFn;
  setCostRecordSelection: AnyFn;
  setRecordTab: AnyFn;
  setSelectedId: AnyFn;
  setActive: AnyFn;
  apiFetch: AnyFn;
}

export function createFundsHandlers(deps: FundsHandlerDeps) {
  const {
    canAccess, setCompanyExpensesExpanded, setFundsSourceFocus, setActive,
    canViewDailyExpenses, dailyExpenses, setDailyExpenseSearch, setDailyExpenseFilters, setDailyExpensePage,
    canViewInventory, setInventoryView, setInventorySourceId, setInventorySourceAsList,
    canViewClients, canViewCost, canViewFee, canViewPayment, clients, costs, records, payments,
    setSelectedId, setProfitDetailScope, setFeeRecordSearch, setDetailFeePage, setDetailPaymentPage, setDetailCostPage,
    setPendingCostRecordSelection, setPendingCostId, setCostRecordSelection, setRecordTab,
    canViewCompanyExpenses, setCompanyExpenseView, setFinancialView, setCompanyExpenseTab, setRefundTab,
  } = deps;

  // 票 06：公司费用管理板块的准入与 usePermissionModule / pageAccess 同口径 ——
  // 台账容器把工资、工资条与日常费用三个旧入口收进来，四键并集即可进板块。
  const canViewCompanyExpenseBoard = () =>
    canViewCompanyExpenses ||
    canAccess('payroll') ||
    canAccess('payrollOwn') ||
    canViewDailyExpenses;

  function openFundsBusiness(source: FundsSource, target: FundsSource['records'][number]) {
    const denied = () => { throw new Error('来源记录不存在或无业务页面查看权限'); };
    if (source.type === 'borrowing') { if (!canAccess('borrowingView')) return denied(); setFundsSourceFocus({ type: source.type, id: target.id, keyword: target.sourceNumber || target.id }); setFinancialView('borrowing'); setActive('financial'); return; }
    // 票 06：两支都落到台账组容器里的「公司费用管理」（companyExpenseView='companyExpensePayments'）
    // 的对应页签，让用户在那儿把事办完。
    // 票 05：工资付款落的是「工资记录」页签（payrollRecords），不是「工资管理」页签。
    if (source.type === 'payrollPayment') {
      if (!canViewCompanyExpenseBoard() || !(canAccess('payroll') || canAccess('payrollOwn'))) return denied();
      setFundsSourceFocus({ type: source.type, id: target.id }); setCompanyExpenseTab('payrollRecords');
      setCompanyExpenseView('companyExpensePayments'); setCompanyExpensesExpanded(true); setActive('companyExpenses'); return;
    }
    if (source.type === 'dailyExpensePayment') {
      if (!canViewCompanyExpenseBoard() || !canViewDailyExpenses || !dailyExpenses.some((item: { id: string }) => item.id === target.id)) return denied();
      setDailyExpenseSearch(''); setDailyExpenseFilters({ startDate: '', endDate: '', expenseType: '', reimburser: '' }); setDailyExpensePage(1);
      setFundsSourceFocus({ type: source.type, id: target.id }); setCompanyExpenseTab('daily'); setCompanyExpensesExpanded(true);
      setCompanyExpenseView('companyExpensePayments'); setActive('companyExpenses'); return;
    }
    if (source.type === 'supplierPayment') {
      if (!canViewInventory || !canAccess('inventoryPurchaseView')) return denied();
      setInventoryView('purchase');
      setInventorySourceId(target.inventoryDocumentId || target.id);
      setInventorySourceAsList(true);
      setActive('inventory'); return;
    }
    // 票 04：两类退款的来源单据统一落到「退款管理」板块的对应页签，不再切到进销存视图。
    if (source.type === 'supplierRefund' || (target.inventoryDocumentId && source.type === 'customerRefund')) {
      if (source.type === 'supplierRefund') {
        if (!canViewInventory || !canAccess('inventoryCost') || !canAccess('supplierReturnView')) return denied();
      } else if (!canAccess('customerRefunds')) return denied();
      setFundsSourceFocus({ type: source.type, id: target.id, keyword: target.sourceNumber || target.id });
      setRefundTab(source.type === 'supplierRefund' ? 'supplier' : 'customer');
      setFinancialView('peerRefunds');
      setActive('financial'); return;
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

export function createInvoiceHandlers(deps: InvoiceHandlerDeps) {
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

export function createInventoryHandlers(deps: InventoryHandlerDeps) {
  const {
    canAccess, canCreateClient, setInventorySourceId, setFinancialView, setInventoryView, setActive,
    openClient, setFormClient, inventoryClientCreated, inventoryClientClosed,
    setSelectedId, setProfitDetailScope, setRefundTab,
  } = deps;

  return {
    onCustomerRefund: canAccess('customerRefunds') ? (id: string) => {
      setInventorySourceId(id);
      setRefundTab('customer');
      setFinancialView('peerRefunds');
      setActive('financial');
    } : undefined,
    onFinancialSettlement: (kind: 'purchase' | 'supplierReturn') => {
      if (kind === 'purchase') {
        setFinancialView('supplierPurchases');
        return;
      }
      setRefundTab('supplier');
      setFinancialView('peerRefunds');
    },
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

export function createPaymentsHandlers(deps: PaymentsHandlerDeps) {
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
