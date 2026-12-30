/** 应用装配层：页面路由分发、导航与权限接线、页面渲染；集合状态在 useAppState，领域命令在 services/hooks；上限 3000 行。 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { randomUUID } from './services/uuid';
import { NavigationHistoryProvider, navigationRoute, useNavigationHistory, useNavigationSnapshot } from './hooks/useNavigationHistory';
import { DashboardPagination } from "./components/Common";
import { AppSidebar } from "./components/AppSidebar";
import { inventoryTabs } from './services/inventoryNavigation';
import type { SettlementJump } from './components/SupplierSettlementDetails';

import { CostRecordRow } from "./components/ModulePages";

import CustomerDirectoryPanel from "./components/CustomerDirectoryPanel";
import type { RecordDraft } from "./components/recordDraft";
import AppTopBar from "./components/AppTopBar";
import { payrollPermissions } from './types/payroll';

import { CostRecordGroup } from "./components/ModulePages";
import { buildCostRecordEntries, costRecordEntryIndex, costRecordIdForCost, type CostRecordEntry } from "./services/costRecordEntries";
import { useAppState } from "./hooks/useAppState";
import { useServerSync } from "./hooks/useServerSync";
import { usePermissionModule } from "./hooks/usePermissionModule";
import { useClientModule } from "./hooks/useClientModule";
import { useClientDomain, type ClientDomainCallbacks } from "./hooks/useClientDomain";
import { useRecordDomain, type RecordDomainCallbacks } from "./hooks/useRecordDomain";
import { useCostDomain, type CostDomainCallbacks } from "./hooks/useCostDomain";
import { useDailyExpenseDomain, type DailyExpenseDomainCallbacks } from "./hooks/useDailyExpenseDomain";
import { useTypeRegistryDomain, type TypeRegistryDomainCallbacks } from "./hooks/useTypeRegistryDomain";
import { useFeeModule } from "./hooks/useFeeModule";
import { useFeeOperations } from "./hooks/useFeeOperations";
import { usePaymentModule } from "./hooks/usePaymentModule";
import { usePaymentOperations } from "./hooks/usePaymentOperations";
import { useCostModule } from "./hooks/useCostModule";
import { useCostOperations } from "./hooks/useCostOperations";
import { useDailyExpenseOperations } from "./hooks/useDailyExpenseOperations";
import { useRecordIndexes } from "./hooks/useRecordIndexes";
import { calculateFeeSettlement } from "./services/feeSettlement";
import { useCustomerInfoModule } from "./hooks/useCustomerInfoModule";
import { useListPagination } from "./hooks/useListPagination";
import { useDetailPagination } from "./hooks/useDetailPagination";
import { usePaginationState } from "./hooks/usePaginationState";
import { useCompanyInfoModalState } from "./hooks/useCompanyInfoModalState";
import { useReceiptAccountState } from "./hooks/useReceiptAccountState";
import { useUiMenuState } from "./hooks/useUiMenuState";
import { useProfitAnalysis } from "./hooks/useProfitAnalysis";
import { useDashboardSummary } from "./hooks/useDashboardSummary";
import { useAuditSearch } from "./hooks/useAuditSearch";
import { useCollapsibleList } from "./hooks/useCollapsibleList";
import { useDebouncedValue } from "./hooks/useDebouncedValue";
import { useClientDirectoryUI } from "./hooks/useClientDirectoryUI";
import { useProfitFilters } from "./hooks/useProfitFilters";
import { useDashboardFilters } from "./hooks/useDashboardFilters";
import { useLoginSessionState } from "./hooks/useLoginSessionState";
import { useDirectoryCollapseState } from "./hooks/useDirectoryCollapseState";
import { useCostSelectionState } from "./hooks/useCostSelectionState";
import { useInventorySourceState } from "./hooks/useInventorySourceState";
import { permissionGroupSelection, updatePermissionSelection } from "./services/permissions";
import { usePermissionAdminDomain } from "./hooks/usePermissionAdminDomain";
import { canViewExpensePayments, canViewRefundManagement, companyExpensesParentToggle, resolveCompanyExpenseView, resolveExpensePaymentTab, resolvePageFallback, type CompanyExpenseView } from "./services/pageAccess";
import {
  allPermissions,
  clientSubPermissions,
  companyExpensePermissions,
  costSubPermissions,
  dailyExpenseSubPermissions,
  feeSubPermissions,
  infoSubPermissions,
  migrateClientLocation,
  migratePermissionGroup,
  normalizeSupplierDetails,
  paymentSubPermissions,
  readInitialCollections,
  readNavigationState,
  readStored,
  seedDailyExpenseTypes,
  seedEmailSchedule,
  seedReimbursers,
  companyInfoSubPermissions,
  companyExpenseSubPermissions,
  seedSuppliers,
  STORAGE_KEY,
  REGION_CATALOG_STORAGE_KEY,
  SESSION_STORAGE_KEY,
  SESSION_ACTIVITY_STORAGE_KEY,
  SESSION_IDLE_TIMEOUT_MS,
  NAVIGATION_STORAGE_KEY,
} from "./services/appBootstrap";
import { pageEyebrow as pageTitleEyebrow, pageTitle as pageTitleFor } from "./services/pageTitles";
import { useClientDirectoryFilters } from "./hooks/useClientDirectoryFilters";
import { useToastNotice } from "./hooks/useToastNotice";
import { useCompanyInfoSearch } from "./hooks/useCompanyInfoSearch";
import { sortUsersByAdminFirst } from "./services/userSort";
import { useEmailDomain } from "./hooks/useEmailDomain";
import ClientGroupTree from "./components/ClientGroupTree";
import { applyServerSnapshot } from "./services/appStateSnapshot";
import { withoutCompanyInfoPasswords, withPendingCompanyInfoPasswords, withoutUserPasswords, withPendingUserPasswords } from "./services/userCredentials";
import type { ClientGroup, Client, RecordItem, CostItem, CompanyInfoEntry, EmailServiceStatus, AuditAction, PermissionKey, User, StoredData } from "./types/domain";
import { apiFetch } from './services/apiClient';
import { normalizeAttachments } from './services/attachments';
import { formatClientCreatedAt, money, sortTextValues, toLocalDateTimeInputValue } from './services/formatters';
import { usePageAssembly } from "./components/PageAssembly";
import { FundsLedgerView } from './components/pages/FundsLedgerView';
import { RemindersView } from './components/pages/RemindersView';
import { InventoryView } from './components/pages/InventoryView';
import { RefundManagement } from './components/RefundManagement';
import { CompanyExpensePaymentPage } from './components/CompanyExpensePaymentPage';
import { DailyExpensesPanel } from './components/pages/DailyExpensesView';
import { ExpensePaymentPayrollPanel } from './components/pages/ExpensePaymentPayrollView';
import { createFundsHandlers, createInvoiceHandlers, createInventoryHandlers } from './components/pages/pageHandlers';

import {
  Check,
  CircleDollarSign,
  ExternalLink,
  FileText,
  ShieldCheck,
  Eye,
  EyeOff,
} from "lucide-react";


export default function App() {
  return <NavigationHistoryProvider><AppContent /></NavigationHistoryProvider>;
}

function AppContent() {
  const pageHistory = useNavigationHistory();
  const navigation = readNavigationState();
  const {
    session, setSession,
    login, setLogin,
    loginPasswordVisible, setLoginPasswordVisible,
    loginError, setLoginError,
    authChecking, setAuthChecking,
  } = useLoginSessionState();
  const {
    clients, setClients,
    regionCatalog, setRegionCatalog,
    clientGroups, setClientGroups,
    clientSubgroups, setClientSubgroups,
    records, setRecords,
    payments, setPayments,
    costs, setCosts,
    dailyExpenses, setDailyExpenses,
    companyInfoEntries, setCompanyInfoEntries,
    customerInfos, setCustomerInfos,
    permissionGroups, setPermissionGroups,
    feeTypes, setFeeTypes,
    employees, setEmployees,
    costTypes, setCostTypes,
    dailyExpenseTypes, setDailyExpenseTypes,
    reimbursers, setReimbursers,
    suppliers, setSuppliers,
    supplierDetails, setSupplierDetails,
    emailSchedule, setEmailSchedule,
    auditLogs, setAuditLogs,
    users, setUsers,
    deletedClientIds,
    registry,
  } = useAppState(readInitialCollections);
  const pendingCompanyInfoPasswords = useRef(new Map<string, string>());
  const {
    revealedCompanyInfoPasswords, setRevealedCompanyInfoPasswords,
    companyInfoModalOpen, setCompanyInfoModalOpen,
    editingCompanyInfoId, setEditingCompanyInfoId,
    companyInfoForm, setCompanyInfoForm,
    companyInfoPasswordConfirm, setCompanyInfoPasswordConfirm,
  } = useCompanyInfoModalState();
  const [companyInfoSearch, setCompanyInfoSearch] = useState("");
  const [emailRecipientsInput, setEmailRecipientsInput] = useState(() =>
    readStored("emailSchedule", seedEmailSchedule).recipients.join(", "),
  );
  const [emailServiceStatus, setEmailServiceStatus] =
    useState<EmailServiceStatus>({ configured: false, from: null });
  const pendingUserPasswords = useRef(new Map<string, string>());
  const [credentialRevision, setCredentialRevision] = useState(0);
  const {
    receiptRecoveryPending, setReceiptRecoveryPending,
    receiptAccounts, setReceiptAccounts,
    costAccountId, setCostAccountId,
    receiptAccountError, setReceiptAccountError,
    receiptAccountRevision, setReceiptAccountRevision,
    receiptSplits, setReceiptSplits,
  } = useReceiptAccountState();
  const attachmentUploadGeneration = useRef(0);
  // 「发票台账管理」已移入公司台账组（active='companyExpenses' + companyExpenseView='invoices'）：
  // 旧的独立持久键 `yunqiao-financial-view === 'invoices'` 在这里改写成台账组的落点。
  // 这个键在任何页面都会留着上一次财务二级视图，所以还要求「上次最后位置确实在财务组」，
  // 否则会把停在客户页的人强行送回发票台账。
  const legacyInvoiceLocation = navigation.active === 'financial' && (() => {
    try { return localStorage.getItem('yunqiao-financial-view') === 'invoices'; } catch { return false; }
  })();
  // 票 06：公司费用管理从财务组的二级视图挪进台账组容器。与发票同一套兜底：
  // 专属键在任何页面都留着上次的财务二级视图，所以还要求「最后位置确实在财务组」。
  const legacyCompanyExpenseBoardLocation = navigation.active === 'financial' && (() => {
    try { return localStorage.getItem('yunqiao-financial-view') === 'companyExpensePayments'; } catch { return false; }
  })();
  const [active, setActive] = useState<
    "dashboard" | "clients" | "inventory" | "financial" | "companyExpenses" | "companyInfo" | "users"
  >(() => legacyInvoiceLocation || legacyCompanyExpenseBoardLocation ? "companyExpenses" : navigation.active);
  const [dashboardSettlementJump, setDashboardSettlementJump] = useState<SettlementJump | null>(null);
  const [financialView, setFinancialView] = useState<'funds' | 'profit' | 'suppliers' | 'supplierPurchases' | 'reminders' | 'peerRefunds' | 'borrowing' | 'expensePayments'>(() => {
    // 修复轮：导航快照是最后位置的唯一真源。快照记了二级视图就整体按它恢复 ——
    // 'companyExpensePayments' / 'borrowing' 直通，旧退款值与其它合法值已由 readNavigationState
    // 收敛；此时不读 localStorage，残留旧值不得越权改写。
    if (navigation.financialView) {
      return navigation.financialView;
    }
    // 只有快照没记二级视图（旧格式）时才回落到旧持久键，并做旧值迁移与合法性收紧。
    try {
      const stored = localStorage.getItem('yunqiao-financial-view');
      // 票 04：两个旧二级值读回时改写成合并后的板块值。
      const view = stored === 'customerRefunds' || stored === 'supplierReturns' ? 'peerRefunds' : stored;
      // 票 06：旧的 companyExpensePayments 已迁进台账组容器（见 legacyCompanyExpenseBoardLocation），
      // 财务组只剩五个二级板块，任何旧值都收敛到白名单内。
      return view === 'funds' || view === 'peerRefunds' || view === 'profit' || view === 'reminders' || view === 'supplierPurchases' || view === 'borrowing' || view === 'expensePayments' ? view : 'suppliers';
    } catch { return 'suppliers'; }
  });
  // 票 04：退款管理板块的页签（客户/上下游）；旧持久值决定首次落在哪个页签。
  const [refundTab, setRefundTab] = useState<'customer' | 'supplier'>(() => {
    if (navigation.refundTab) return navigation.refundTab;
    try {
      return localStorage.getItem('yunqiao-financial-view') === 'supplierReturns' ? 'supplier' : 'customer';
    } catch { return 'customer'; }
  });
  useEffect(() => { try { localStorage.setItem('yunqiao-financial-view', financialView); } catch { /* Storage may be unavailable. */ } }, [financialView]);
  // 票 01：公司费用付款管理板块的两个页签（日常费用登记付款 / 工资登记付款），提升到 App 并进导航快照。
  // 默认 daily；权限收敛（只剩 payrollPay 时落到 payroll）由下面的回退 effect 完成。
  const [expensePaymentTab, setExpensePaymentTab] = useState<'daily' | 'payroll'>(
    () => navigation.expensePaymentTab ?? 'daily',
  );
  // 台账组容器的二级视图：与 financialView 同构，决定容器里实际显示哪一页。
  const [companyExpenseView, setCompanyExpenseView] = useState<CompanyExpenseView>(() => {
    // 旧持久值里的子视图已由 readNavigationState 收敛；否则回落到专属键，任何非法值都收敛到默认子视图。
    if (navigation.companyExpenseView) return navigation.companyExpenseView;
    if (legacyInvoiceLocation) return 'invoices';
    if (legacyCompanyExpenseBoardLocation) return 'companyExpensePayments';
    try {
      return resolveCompanyExpenseView(localStorage.getItem('yunqiao-company-expense-view'));
    } catch {
      return resolveCompanyExpenseView(undefined);
    }
  });
  useEffect(() => { try { localStorage.setItem('yunqiao-company-expense-view', companyExpenseView); } catch { /* Storage may be unavailable. */ } }, [companyExpenseView]);
  const {
    clientsExpanded,
    setClientsExpanded,
    expandedGroups,
    setExpandedGroups,
    expandedSubgroups,
    setExpandedSubgroups,
    previousClientsExpanded,
  } = useClientDirectoryUI();
  const {
    directoryCollapsedGroups, setDirectoryCollapsedGroups,
    directoryCollapsedSubgroups, setDirectoryCollapsedSubgroups,
    expandedRegionLevels, setExpandedRegionLevels,
  } = useDirectoryCollapseState();
  const [selectedId, setSelectedId] = useState(navigation.selectedId);
  const [profitDetailScope, setProfitDetailScope] = useState<{ clientId: string; docId: string; costId?: string } | null>(null);
  useEffect(() => {
    if (profitDetailScope && (selectedId !== profitDetailScope.clientId || active !== "clients")) {
      setProfitDetailScope(null);
    }
  }, [selectedId, active, profitDetailScope]);
  const [search, setSearch] = useState("");
  const [feeRecordSearch, setFeeRecordSearch] = useState("");
  const [feeStartDescending, setFeeStartDescending] = useState(true);
  const [costStartDescending, setCostStartDescending] = useState(true);
  const registryDomainCallbacks = useRef<TypeRegistryDomainCallbacks>({
    notify: () => {},
    recordAudit: () => {},
    getCanManageFeeTypes: () => false,
    getCanManageEmployees: () => false,
    getCanManageCostTypes: () => false,
    getCanManageCostSuppliers: () => false,
    getCanManageDailyExpenseTypes: () => false,
    getCanManageActiveReimbursers: () => false,
  });
  const {
    feeTypeModalOpen, setFeeTypeModalOpen, employeeModalOpen, setEmployeeModalOpen,
    costTypeModalOpen, setCostTypeModalOpen, supplierModalOpen, setSupplierModalOpen,
    supplierManagerSearch, setSupplierManagerSearch, setSupplierManagerPage,
    supplierManagerPageSize, setSupplierManagerPageSize, feeTypeName, setFeeTypeName,
    editingFeeType, setEditingFeeType, employeeName, setEmployeeName,
    editingEmployee, setEditingEmployee, costTypeName, setCostTypeName,
    editingCostType, setEditingCostType, supplierName, setSupplierName,
    supplierContact, setSupplierContact, supplierPhone, setSupplierPhone,
    editingSupplier, setEditingSupplier, dailyExpenseTypeName, setDailyExpenseTypeName,
    editingDailyExpenseType, setEditingDailyExpenseType, dailyExpenseTypeManagerOpen,
    reimburserName, setReimburserName, editingReimburser, setEditingReimburser,
    reimburserManagerOpen, setReimburserManagerOpen, reimburserManagerScope, setReimburserManagerScope,
    closeDailyExpenseTypeManager, closeReimburserManager, addFeeType, saveFeeTypeEdit,
    removeFeeType, addEmployee, saveEmployeeEdit, removeEmployee,
    addCostType, saveCostTypeEdit, removeCostType, addSupplier,
    saveSupplierEdit, removeSupplier, saveDailyExpenseListValue, removeDailyExpenseListValue,
    supplierManagerMatches, supplierManagerPageCount, supplierManagerCurrentPage, supplierManagerEntries,
    openDailyExpenseTypeManager, openDailyExpenseReimburserManager,
  } = useTypeRegistryDomain({
    feeTypes, employees, costTypes, suppliers, supplierDetails,
    dailyExpenseTypes, reimbursers, records, costs, dailyExpenses,
    setFeeTypes, setEmployees, setCostTypes, setSuppliers, setSupplierDetails,
    setDailyExpenseTypes, setReimbursers, setRecords, setCosts,
    callbacks: registryDomainCallbacks,
  });
  const {
    accountMenuOpen, setAccountMenuOpen,
    accountMenuPinned, setAccountMenuPinned,
    mobileNavOpen, setMobileNavOpen,
    usersSectionCollapsed, setUsersSectionCollapsed,
  } = useUiMenuState();
  const { collapsed: emailScheduleCollapsed, setCollapsed: setEmailScheduleCollapsed } = useCollapsibleList(true);
  const { collapsed: auditLogCollapsed, setCollapsed: setAuditLogCollapsed } = useCollapsibleList(false);
  const { page: auditPage, setPage: setAuditPage, pageSize: auditPageSize, setPageSize: setAuditPageSize } = usePaginationState();
  const [auditSearch, setAuditSearch] = useState("");
  const { collapsed: recentClientsCollapsed, setCollapsed: setRecentClientsCollapsed } = useCollapsibleList(true);
  const { collapsed: remindersCollapsed, setCollapsed: setRemindersCollapsed } = useCollapsibleList(false);
  const { collapsed: profitAnalysisCollapsed, setCollapsed: setProfitAnalysisCollapsed } = useCollapsibleList(false);
  const [profitSearch, setProfitSearch] = useState("");
  const {
    profitArrearsOnly,
    setProfitArrearsOnly,
    profitZeroCostOnly,
    setProfitZeroCostOnly,
    profitFilters,
    setProfitFilters,
  } = useProfitFilters();
  const { page: profitAnalysisPage, setPage: setProfitAnalysisPage, pageSize: profitAnalysisPageSize, setPageSize: setProfitAnalysisPageSize } = usePaginationState();
  const { page: recentClientsPage, setPage: setRecentClientsPage, pageSize: recentClientsPageSize, setPageSize: setRecentClientsPageSize } = usePaginationState();
  const { page: remindersPage, setPage: setRemindersPage, pageSize: remindersPageSize, setPageSize: setRemindersPageSize } = usePaginationState();
  const {
    fee: { page: detailFeePage, setPage: setDetailFeePage, pageSize: detailFeePageSize, setPageSize: setDetailFeePageSize },
    payment: { page: detailPaymentPage, setPage: setDetailPaymentPage, pageSize: detailPaymentPageSize, setPageSize: setDetailPaymentPageSize },
    cost: { page: detailCostPage, setPage: setDetailCostPage, pageSize: detailCostPageSize, setPageSize: setDetailCostPageSize },
    info: { page: detailInfoPage, setPage: setDetailInfoPage, pageSize: detailInfoPageSize, setPageSize: setDetailInfoPageSize },
  } = useDetailPagination();
  const { collapsed: arrearsCollapsed, setCollapsed: setArrearsCollapsed } = useCollapsibleList(true);
  const costDomainCallbacks = useRef<CostDomainCallbacks>({
    notify: () => {},
    recordAudit: () => {},
    getSelected: () => undefined,
    getSelectedRecords: () => [],
    getRecords: () => [],
    getClients: () => [],
    getSelectedCostRecords: () => [],
    getSelectedCostItems: () => [],
    getServerSync: () => ({ payCosts: async () => {} }),
    getCostOperations: () => ({ addCost: () => {}, updateCost: () => {}, removeCost: () => {} }),
    getCanEditCostPayment: () => false,
    getCanDeleteCost: () => false,
    getAttachmentHelpers: () => ({ collectPendingAttachments: () => [], uploadSelectedAttachments: () => {} }),
  });
  const {
    costAttachmentInput, costSaveRequest, costModal, setCostModal,
    directCostPaymentId, setDirectCostPaymentId, directCostPaymentEditId, setDirectCostPaymentEditId, rejectedCostPayment, businessInvoiceSource,
    setBusinessInvoiceSource, paymentInvoiceSources, setPaymentInvoiceSources, setInvoiceSuppliers,
    formCost, setFormCost, pendingCostAttachments, savedCostAttachments,
    setSavedCostAttachments, costSaving, openCostModal, closeCostModal,
    handleCostAttachments, removePendingCostAttachment, removeSavedCostAttachment, saveCost,
    removeCost,
  } = useCostDomain({
    costs, suppliers, reimbursers, costTypes, session,
    costAccountId, setCostAccountId, receiptAccounts, receiptAccountError,
    setReceiptAccountRevision, setSelectedId, attachmentUploadGeneration,
    callbacks: costDomainCallbacks,
  });
  // 资金来源定位要在日常费用域之前拿到：它按值传给 useDailyExpenseDomain 参与当轮渲染，
  // 走 callbacks 的话清除定位后列表要等一次无关重渲染才恢复（票 06）。
  const {
    inventorySourceAsList, setInventorySourceAsList,
    inventorySourceId, setInventorySourceId, updateInventorySourceId,
    fundsSourceFocus, setFundsSourceFocus,
  } = useInventorySourceState();
  const dailyExpenseDomainCallbacks = useRef<DailyExpenseDomainCallbacks>({
    notify: () => {},
    recordAudit: () => {},
    getCanCreateDailyExpense: () => false,
    getCanEditDailyExpense: () => false,
    getCanDeleteDailyExpense: () => false,
    getDailyExpenseOperations: () => ({ addExpense: () => {}, updateExpense: () => {}, removeExpense: () => {} }),
    getServerSync: () => ({ pollNow: async () => {} }),
    getCanViewDailyExpenses: () => false,
    isPageRestoring: () => false,
  });
  const {
    dailyExpenseModal, formDailyExpense, setFormDailyExpense,
    dailyExpenseSaving, dailyExpensePayment,
    setDailyExpensePayment, openDailyExpenseModal, closeDailyExpenseModal,
    dailyExpensePageSize, setDailyExpensePageSize, dailyExpensePage, setDailyExpensePage,
    dailyExpenseSearch, setDailyExpenseSearch, dailyExpenseFilters, setDailyExpenseFilters,
    dailyExpenseFilterOpen, setDailyExpenseFilterOpen, dailyExpenseDateDescending, setDailyExpenseDateDescending,
    dailyExpenseRows, exportDailyExpenses, dailyExpensePageCount, dailyExpensePageEntries, toggleDailyExpenseDateSort,
    saveDailyExpense, removeDailyExpense,
  } = useDailyExpenseDomain({
    dailyExpenses, dailyExpenseTypes, reimbursers,
    fundsSourceFocus,
    callbacks: dailyExpenseDomainCallbacks,
  });
  // 台账组公司费用管理的页签进导航快照：切走再回来不会跳回日常费用。
  // 票 03：工资记录页签迁到财务组「公司费用付款管理」，这里只剩日常费用、工资管理两值。
  const [companyExpenseTab, setCompanyExpenseTab] = useState<'daily' | 'payroll'>(() => navigation.companyExpenseTab ?? 'daily');
  const {
    dashboardDateRange,
    setDashboardDateRange,
    dashboardFilterOpen,
    setDashboardFilterOpen,
  } = useDashboardFilters();
  const [companyExpensesExpanded, setCompanyExpensesExpanded] = useState(false);
  const { page: companyInfoPage, setPage: setCompanyInfoPage, pageSize: companyInfoPageSize, setPageSize: setCompanyInfoPageSize } = usePaginationState();
  const {
    costRecordSelection, setCostRecordSelection,
    pendingCostRecordSelection, setPendingCostRecordSelection,
    pendingCostId, setPendingCostId,
    expandedCostGroups, setExpandedCostGroups,
  } = useCostSelectionState();
  const infoAttachmentInput = useRef<HTMLInputElement>(null);
  const { toast, notify } = useToastNotice();
  useEffect(() => {
    if (!costModal) return;
    let active = true;
    setInvoiceSuppliers([]);
    apiFetch('/api/customer-invoice-suppliers')
      .then(response => {
        if (!response.ok) throw new Error('无法加载收票上下游');
        return response.json();
      })
      .then(items => { if (active) setInvoiceSuppliers(items); })
      .catch(() => { if (active) notify('无法加载收票上下游，请关闭后重试'); });
    return () => { active = false; };
  }, [costModal, notify, setInvoiceSuppliers]);
  const [supplierAddBusy, setSupplierAddBusy] = useState(false);
  const supplierAddRequest = useRef<string | null>(null);
  const { canViewCostPaymentStatistics, canCreateCostPayment, canEditCostPayment, canDeleteCostPayment, sessionPermissionGroup, canAccess, canManageClientGroups, canManageClientProvince, canManageClientCity, canManageClientDistrict, canCreateClient, canEditClient, canDeleteClient, canViewDashboard, canViewClients, canViewClientProfitAnalysis, canViewRecentClients, canViewCompanyExpenses, canViewDailyExpenses, canViewCompanyInfo, canCreateCompanyInfo, canEditCompanyInfo, canDeleteCompanyInfo, canViewCompanyInfoPassword, canManageDailyExpenseTypes, canManageDailyExpenseReimbursers, canCreateDailyExpense, canEditDailyExpense, canDeleteDailyExpense, canViewUsers, canViewFee, canViewPayment, canViewInfo, canManageFeeTypes, canManageEmployees, canManageCostTypes, canManageCostReimbursers, canManageCostSuppliers, canManageActiveReimbursers, canCreateFee, canEditFee, canEditFeePayment, canDeleteFee, canCreatePayment, canEditPaymentRecord, canDeletePayment, canViewCost, canCreateCost, canEditCost, canDeleteCost, canCreateInfo, canEditInfoRecord, canDeleteInfo } = usePermissionModule(session, permissionGroups, reimburserManagerScope);
  // 成本弹窗上下游字段的「+ 新增上下游」：与上游管理走同一条 supplier.save 命令，成功后刷新名录。
  const addCostSupplier = async (input: { name: string; contact: string; phone: string }): Promise<boolean> => {
    const trimmed = input.name.trim();
    if (!trimmed || supplierAddBusy) return false;
    if (!canManageCostSuppliers) { notify('当前角色没有上下游管理权限'); return false; }
    if (suppliers.includes(trimmed)) return true;
    const operationId = supplierAddRequest.current ?? crypto.randomUUID();
    supplierAddRequest.current = operationId;
    setSupplierAddBusy(true);
    try {
      const response = await apiFetch('/api/inventory/commands', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'supplier.save', data: { name: trimmed, contact: input.contact.trim(), phone: input.phone.trim() }, operationId }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || '新增上下游失败');
      supplierAddRequest.current = null;
      const saved = body?.result;
      const savedName = saved?.name || trimmed;
      setSuppliers(current => sortTextValues([...current, savedName]));
      setSupplierDetails(current => ({ ...current, [savedName]: { contact: saved?.contact || '', phone: saved?.phone || '' } }));
      notify('上下游已添加');
      void serverSync.pollNow();
      return true;
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : '新增上下游失败');
      return false;
    } finally {
      setSupplierAddBusy(false);
    }
  };
  const recordDomainCallbacks = useRef<RecordDomainCallbacks>({
    notify: () => {},
    recordAudit: () => {},
    getSelected: () => undefined,
    getSelectedRecords: () => [],
    getPaidFor: () => 0,
    getServerSync: () => ({
      restoreSavedPayment: async () => {},
      receivePayment: async () => {},
      deletePayment: async () => {},
      savePayment: async () => {},
      flushSave: async () => false,
    }),
    getFeeOperations: () => ({
      addRecord: () => {},
      updateRecord: () => {},
      removeRecordAndRelated: () => {},
    }),
    getPaymentOperations: () => ({ removePayment: () => {} }),
  });
  const {
    recordAttachmentInput, recordDateInput, recordPaymentDateInput, paymentAttachmentInput,
    paymentSaveUnconfirmed,
    legacyPaymentPending,
    recordModal, paymentModal, editingPaymentId,
    recordTab, setRecordTab, formRecord, setFormRecord, pendingAttachments,
    savedAttachments,
    recordSaving, formPayment, setFormPayment, pendingPaymentAttachments,
    savedPaymentAttachments,
    paymentSaving,
    paymentError, collectPendingAttachments, uploadSelectedAttachments,
    openRecord, closeRecordModal, handleRecordAttachments, removePendingAttachment, removeSavedAttachment,
    saveRecord, openPaymentModal, openPaymentEdit, closePaymentModal, handlePaymentAttachments,
    removePendingPaymentAttachment, removeSavedPaymentAttachment, keepServerSavedPayment, savePayment,
    removePayment, removeRecord,
  } = useRecordDomain({
    records, payments, costs, clients, feeTypes, employees, session, isServerHydrated: () => serverSync.hydrated,
    initialRecordTab: navigation.recordTab,
    setSelectedId, setActive, setBusinessInvoiceSource, setPaymentInvoiceSources,
    canViewClients, canViewPayment, canDeleteFee, canCreatePayment, canEditPaymentRecord, canAccess,
    receiptAccounts, setReceiptAccounts, receiptAccountError, receiptSplits, setReceiptSplits,
    setReceiptRecoveryPending, setReceiptAccountRevision, attachmentUploadGeneration,
    callbacks: recordDomainCallbacks,
  });
  /**
   * 费用明细弹窗的输入状态由弹窗自己持有（票 01），父层只在保存时拿到最终草稿：
   * 先把草稿写回 hook 的 formRecord（saveRecord 读的就是它），再等包含这份草稿的
   * 那次渲染跑完，在 effect 里触发 saveRecord —— 否则 saveRecord 闭包里还是点保存
   * 之前那一版 formRecord。请求号只用来区分「哪次提交」，StrictMode 双跑也不会重复保存。
   */
  const [recordSaveRequest, setRecordSaveRequest] = useState(0);
  const handledRecordSaveRequest = useRef(0);
  const commitRecordDraft = useCallback((draft: RecordDraft) => {
    setFormRecord(draft);
    setRecordSaveRequest((request) => request + 1);
  }, [setFormRecord]);
  useEffect(() => {
    if (recordSaveRequest === handledRecordSaveRequest.current) return;
    handledRecordSaveRequest.current = recordSaveRequest;
    void saveRecord();
  }, [recordSaveRequest, saveRecord]);
  const canViewInventory = canAccess('inventory');
  // 票 04：退款管理板块的可见性是「客户退款」与「上下游退款」两套权限的并集。
  const refundManagementVisible = canViewRefundManagement({ canAccess, canViewInventory });
  // 票 01：公司费用付款管理板块的可见性 = dailyExpensePay || payrollPay（不新增权限键）。
  const expensePaymentsVisible = canViewExpensePayments({ canAccess });
  const [inventoryView, setInventoryView] = useState(navigation.inventoryView);
  const [inventoryExpanded, setInventoryExpanded] = useState(navigation.active === 'inventory');
  const clientDomainCallbacks = useRef<ClientDomainCallbacks>({
    notify: () => {},
    recordAudit: () => {},
    deleteOnServer: async () => ({ cleanupPending: false }),
    onCreated: () => {},
    getSelected: () => undefined,
    getSession: () => null,
    getCustomerInfos: () => [],
  });
  const {
    regionFilters, setRegionFilters,
    clientModal, setClientModal,
    regionManager, setRegionManager,
    regionName, setRegionName,
    editingRegionName, setEditingRegionName,
    groupModalOpen, setGroupModalOpen,
    clientDirectoryCollapsed, setClientDirectoryCollapsed,
    clientPageSize, setClientPageSize,
    clientPage, setClientPage,
    formClient, setFormClient,
    groupName, setGroupName,
    editingGroupId, setEditingGroupId,
    canManageRegionLevel,
    regionLevelLabels,
    saveClient, removeClient,
    openClient, addGroup, saveGroupEdit, openGroupManager, removeGroup,
    openRegionManager, getManagedRegionItems, updateRegionManagerParent,
    saveRegionCategory, removeRegionCategory,
    customerInfoModal,
    editingCustomerInfoId,
    formCustomerInfo, setFormCustomerInfo,
    infoAttachments, setInfoAttachments,
    infoPendingAttachments, setInfoPendingAttachments,
    infoUploadIds, infoPendingIds,
    openCustomerInfoModal, openCustomerInfoEdit, closeCustomerInfoModal,
    handleInfoAttachments, saveCustomerInfo, removeCustomerInfo,
  } = useClientDomain({
    clients, clientGroups, clientSubgroups,
    setClients, setClientGroups, setClientSubgroups, setRegionCatalog, regionCatalog, setCustomerInfos, setSelectedId,
    canCreateClient, canEditClient, canDeleteClient,
    canManageClientGroups, canManageClientProvince, canManageClientCity, canManageClientDistrict,
    callbacks: clientDomainCallbacks,
  });
  const pageSnapshot = useNavigationSnapshot('app', {
    active: [active, setActive], financialView: [financialView, setFinancialView],
    selectedId: [selectedId, setSelectedId], recordTab: [recordTab, setRecordTab],
    inventoryView: [inventoryView, setInventoryView], inventorySourceId: [inventorySourceId, updateInventorySourceId],
    inventorySourceAsList: [inventorySourceAsList, setInventorySourceAsList],
    profitDetailScope: [profitDetailScope, setProfitDetailScope],
    fundsSourceFocus: [fundsSourceFocus, setFundsSourceFocus],
    search: [search, setSearch], regionFilters: [regionFilters, setRegionFilters],
    feeRecordSearch: [feeRecordSearch, setFeeRecordSearch],
    feeStartDescending: [feeStartDescending, setFeeStartDescending], costStartDescending: [costStartDescending, setCostStartDescending],
    clientPage: [clientPage, setClientPage], clientPageSize: [clientPageSize, setClientPageSize],
    clientsExpanded: [clientsExpanded, setClientsExpanded], expandedGroups: [expandedGroups, setExpandedGroups],
    expandedSubgroups: [expandedSubgroups, setExpandedSubgroups],
    directoryCollapsedGroups: [directoryCollapsedGroups, setDirectoryCollapsedGroups],
    directoryCollapsedSubgroups: [directoryCollapsedSubgroups, setDirectoryCollapsedSubgroups],
    expandedRegionLevels: [expandedRegionLevels, setExpandedRegionLevels], clientDirectoryCollapsed: [clientDirectoryCollapsed, setClientDirectoryCollapsed],
    detailFeePage: [detailFeePage, setDetailFeePage], detailFeePageSize: [detailFeePageSize, setDetailFeePageSize],
    detailPaymentPage: [detailPaymentPage, setDetailPaymentPage], detailPaymentPageSize: [detailPaymentPageSize, setDetailPaymentPageSize],
    detailCostPage: [detailCostPage, setDetailCostPage], detailCostPageSize: [detailCostPageSize, setDetailCostPageSize],
    detailInfoPage: [detailInfoPage, setDetailInfoPage], detailInfoPageSize: [detailInfoPageSize, setDetailInfoPageSize],
    costRecordSelection: [costRecordSelection, setCostRecordSelection], pendingCostId: [pendingCostId, setPendingCostId],
    expandedCostGroups: [expandedCostGroups, setExpandedCostGroups],
    profitSearch: [profitSearch, setProfitSearch], profitFilters: [profitFilters, setProfitFilters],
    profitArrearsOnly: [profitArrearsOnly, setProfitArrearsOnly], profitZeroCostOnly: [profitZeroCostOnly, setProfitZeroCostOnly],
    profitAnalysisPage: [profitAnalysisPage, setProfitAnalysisPage], profitAnalysisPageSize: [profitAnalysisPageSize, setProfitAnalysisPageSize],
    profitAnalysisCollapsed: [profitAnalysisCollapsed, setProfitAnalysisCollapsed],
    recentClientsPage: [recentClientsPage, setRecentClientsPage], recentClientsPageSize: [recentClientsPageSize, setRecentClientsPageSize],
    recentClientsCollapsed: [recentClientsCollapsed, setRecentClientsCollapsed],
    remindersPage: [remindersPage, setRemindersPage], remindersPageSize: [remindersPageSize, setRemindersPageSize],
    remindersCollapsed: [remindersCollapsed, setRemindersCollapsed], dashboardDateRange: [dashboardDateRange, setDashboardDateRange],
    companyExpenseTab: [companyExpenseTab, setCompanyExpenseTab], companyExpensesExpanded: [companyExpensesExpanded, setCompanyExpensesExpanded], companyExpenseView: [companyExpenseView, setCompanyExpenseView], expensePaymentTab: [expensePaymentTab, setExpensePaymentTab],
    dailyExpenseSearch: [dailyExpenseSearch, setDailyExpenseSearch], dailyExpenseDateDescending: [dailyExpenseDateDescending, setDailyExpenseDateDescending],
    dailyExpenseFilters: [dailyExpenseFilters, setDailyExpenseFilters],
    dailyExpensePage: [dailyExpensePage, setDailyExpensePage], dailyExpensePageSize: [dailyExpensePageSize, setDailyExpensePageSize],
    companyInfoSearch: [companyInfoSearch, setCompanyInfoSearch], companyInfoPage: [companyInfoPage, setCompanyInfoPage], companyInfoPageSize: [companyInfoPageSize, setCompanyInfoPageSize],
    auditSearch: [auditSearch, setAuditSearch], auditPage: [auditPage, setAuditPage], auditPageSize: [auditPageSize, setAuditPageSize],
    usersSectionCollapsed: [usersSectionCollapsed, setUsersSectionCollapsed], emailScheduleCollapsed: [emailScheduleCollapsed, setEmailScheduleCollapsed],
    auditLogCollapsed: [auditLogCollapsed, setAuditLogCollapsed], inventoryExpanded: [inventoryExpanded, setInventoryExpanded],
  });
  useEffect(() => {
    if (active === 'inventory') setInventoryExpanded(true);
  }, [active]);
  const preferredRecordTab: "fee" | "payment" | "cost" | "info" = canViewFee
    ? "fee"
    : canViewPayment
      ? "payment"
      : canViewCost
        ? "cost"
        : "info";
  const visibleRecordTab =
    recordTab === "fee"
      ? canViewFee
        ? recordTab
        : preferredRecordTab
      : recordTab === "payment"
        ? canViewPayment
          ? recordTab
          : preferredRecordTab
        : recordTab === "cost"
          ? canViewCost
            ? recordTab
            : preferredRecordTab
          : canViewInfo
            ? recordTab
            : preferredRecordTab;
  const clientModule = useClientModule(clients, clientGroups, selectedId, search);
  const selected = clientModule.selected;
  const { clientsById, paymentsByDocId, costsByDocId } = useRecordIndexes(clients, payments, costs);
  const detailDocId = profitDetailScope?.clientId === selected?.id ? profitDetailScope?.docId : undefined;
  const detailRecords = useMemo(() => detailDocId ? records.filter((record) => record.docId === detailDocId) : records, [records, detailDocId]);
  const detailCosts = useMemo(() => detailDocId ? costs.filter((cost) => cost.docId === detailDocId) : costs, [costs, detailDocId]);
  const detailPayments = useMemo(() => detailDocId ? payments.filter((payment) => payment.docId === detailDocId) : payments, [payments, detailDocId]);
  const feeModule = useFeeModule(detailRecords, detailPayments, selected?.id, feeRecordSearch, feeStartDescending);
  const selectedRecords = feeModule.entries;
  const filteredDetailFeeRecords = feeModule.filtered;
  const costModule = useCostModule(detailCosts, detailRecords, selected?.id, costRecordSelection, costStartDescending);
  const selectedCostRecords = costModule.selectedRecords;
  const selectedCostItems = costModule.selectedCosts;
  const costRecordKey = selectedRecords.map((record) => record.docId).sort().join("|");
  const selectedCustomerInfos = useCustomerInfoModule(customerInfos, selected?.id);
  const selectedPayments = usePaymentModule(detailPayments, selected?.id).entries;
  const selectedCostRows = useMemo(
    () => buildCostRecordEntries(selectedCostRecords, selectedCostItems, expandedCostGroups),
    [selectedCostRecords, selectedCostItems, expandedCostGroups],
  );
  const { pageCount: detailFeePageCount, entries: detailFeePageEntries } = useListPagination(filteredDetailFeeRecords, detailFeePage, setDetailFeePage, detailFeePageSize);
  const { pageCount: detailPaymentPageCount, entries: detailPaymentPageEntries } = useListPagination(selectedPayments, detailPaymentPage, setDetailPaymentPage, detailPaymentPageSize);
  const { pageCount: detailCostPageCount, entries: detailCostPageItems } = useListPagination(selectedCostRows, detailCostPage, setDetailCostPage, detailCostPageSize);
  const detailCostPageEntries = renderCostPage(detailCostPageItems);
  const { pageCount: detailInfoPageCount, entries: detailInfoPageEntries } = useListPagination(selectedCustomerInfos, detailInfoPage, setDetailInfoPage, detailInfoPageSize);
  useEffect(() => {
    if (pageSnapshot.restoring) return;
    setCostRecordSelection("");
    setExpandedCostGroups([]);
  }, [selected?.id, costRecordKey, pageSnapshot.restoring, setCostRecordSelection, setExpandedCostGroups]);
  useEffect(() => {
    if (!pendingCostRecordSelection || selected?.id !== pendingCostRecordSelection.clientId) return;
    if (!selectedRecords.some((record) => record.docId === pendingCostRecordSelection.docId)) return;
    setRecordTab("cost");
    setCostRecordSelection(pendingCostRecordSelection.docId);
    setPendingCostId(pendingCostRecordSelection.costId);
    setPendingCostRecordSelection(null);
  }, [pendingCostRecordSelection, selected?.id, selectedRecords, setRecordTab, setCostRecordSelection, setPendingCostId, setPendingCostRecordSelection]);
  const paidFor = useCallback((record: RecordItem) => calculateFeeSettlement(record, paymentsByDocId.get(record.docId) || []).received, [paymentsByDocId]);
  const refundedFor = (record: RecordItem) => (paymentsByDocId.get(record.docId) || []).filter(item => item.clientId === record.clientId && item.amount < 0).reduce((sum, item) => sum - item.amount, 0);
  const { dashboardDailyExpenses, dashboardCosts, totals, reminderRecords, latestClients } =
    useDashboardSummary({
      records,
      dailyExpenses,
      costs,
      clients,
      dateRange: dashboardDateRange,
      paymentsByDocId,
    });
  const { pageCount: recentClientsPageCount, entries: recentClientsPageEntries } = useListPagination(latestClients, recentClientsPage, setRecentClientsPage, recentClientsPageSize);
  const { pageCount: remindersPageCount, entries: remindersPageEntries } = useListPagination(reminderRecords, remindersPage, setRemindersPage, remindersPageSize);
  const {
    employees: profitAnalysisEmployees,
    clients: profitAnalysisClients,
    rows: profitAnalysisRows,
    summary: profitAnalysisSummary,
    pageCount: profitAnalysisPageCount,
    entries: profitAnalysisPageEntries,
  } = useProfitAnalysis({
    records,
    clients,
    clientsById,
    paymentsByDocId,
    costsByDocId,
    filters: profitFilters,
    search: profitSearch,
    arrearsOnly: profitArrearsOnly,
    zeroCostOnly: profitZeroCostOnly,
    page: profitAnalysisPage,
    pageSize: profitAnalysisPageSize,
  });

  useEffect(() => {
    if (pageSnapshot.restoring) return;
    setProfitAnalysisPage(1);
  }, [profitFilters, profitSearch, profitArrearsOnly, profitZeroCostOnly, pageSnapshot.restoring, setProfitAnalysisPage]);
  useEffect(() => {
    setProfitAnalysisPage((current) =>
      Math.min(current, profitAnalysisPageCount),
    );
  }, [profitAnalysisPageCount, setProfitAnalysisPage]);
  const {
    filtered: filteredCompanyInfoEntries,
    pageCount: companyInfoPageCount,
    pageEntries: companyInfoPageEntries,
  } = useCompanyInfoSearch({
    entries: companyInfoEntries,
    search: companyInfoSearch,
    page: companyInfoPage,
    pageSize: companyInfoPageSize,
    setPage: setCompanyInfoPage,
    snapshotRestoring: pageSnapshot.restoring,
  });
  const searchActive = search.trim().length > 0;
  const {
    filteredClients,
    sortedClientRows,
    regionProvinceOptions,
    regionCityOptions,
    regionDistrictOptions,
    regionTypeOptions,
  } = useClientDirectoryFilters({
    clients: clientModule.filtered,
    regionFilters,
    regionCatalog,
    clientGroups,
  });
  const managedRegionItems = getManagedRegionItems(regionManager);
  const { pageCount: clientPageCount, entries: clientPageEntries } = useListPagination(sortedClientRows, clientPage, setClientPage, clientPageSize);
  const openCompanyInfoCreate = () => {
    setCompanyInfoForm({ name: "", username: "", password: "", url: "", note: "" });
    setCompanyInfoPasswordConfirm("");
    setEditingCompanyInfoId(null);
    setCompanyInfoModalOpen(true);
  };
  const openCompanyInfoEdit = (entry: CompanyInfoEntry) => {
    setEditingCompanyInfoId(entry.id);
    setCompanyInfoForm({ name: entry.name, username: entry.username, password: "", url: entry.url, note: entry.note });
    setCompanyInfoPasswordConfirm("");
    setCompanyInfoModalOpen(true);
  };
  const removeCompanyInfo = (id: string) => {
    pendingCompanyInfoPasswords.current.delete(id);
    const next = companyInfoEntries.filter((item) => item.id !== id);
    setCompanyInfoEntries(next);
  };
  const saveCompanyInfo = () => {
    const name = companyInfoForm.name.trim();
    if (!name) return notify("请填写名称");
    if (companyInfoForm.password && companyInfoForm.password !== companyInfoPasswordConfirm) return notify("两次密码输入不一致");
    if (!editingCompanyInfoId && companyInfoForm.password !== companyInfoPasswordConfirm) return notify("请确认密码");
    const { password, ...fields } = companyInfoForm;
    const entry = { id: editingCompanyInfoId || randomUUID(), ...fields, password: "", name };
    if (password) pendingCompanyInfoPasswords.current.set(entry.id, password);
    const next = editingCompanyInfoId
      ? companyInfoEntries.map((item) => item.id === editingCompanyInfoId ? entry : item)
      : [...companyInfoEntries, entry];
    setCompanyInfoEntries(next);
    setCredentialRevision((revision) => revision + 1);
    setCompanyInfoModalOpen(false);
    setEditingCompanyInfoId(null);
    setCompanyInfoPasswordConfirm("");
  };
  const updateDashboardStart = (value: string) =>
    setDashboardDateRange((current) => ({ ...current, start: value }));
  const updateDashboardEnd = (value: string) =>
    setDashboardDateRange((current) => ({ ...current, end: value }));
  const updateCompanyInfoField = (field: keyof CompanyInfoEntry, value: string) =>
    setCompanyInfoForm((current) => ({ ...current, [field]: value }));
  const closeCompanyInfoModal = () => {
    setCompanyInfoModalOpen(false);
    setEditingCompanyInfoId(null);
    setCompanyInfoPasswordConfirm("");
  };
  const recordAudit = (
    action: AuditAction,
    entity: string,
    summary: string,
    entityId?: string,
  ) => {
    if (!session) return;
    setAuditLogs((current) =>
      [
        {
          id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          userId: session.id,
          username: session.username || session.name,
          action,
          entity,
          entityId,
          summary,
          createdAt: new Date().toISOString(),
        },
        ...current,
      ].slice(0, 1000),
    );
  };
  const {
    userModal, setUserModal,
    passwordModal, setPasswordModal,
    mustChangeOnFirstLogin, setMustChangeOnFirstLogin,
    newPassword, setNewPassword,
    confirmPassword, setConfirmPassword,
    permissionGroupModal, setPermissionGroupModal,
    permissionRolesCollapsed, setPermissionRolesCollapsed,
    permissionChecksCollapsed, setPermissionChecksCollapsed,
    permissionSaveConfirmOpen, setPermissionSaveConfirmOpen,
    formUser, setFormUser,
    permissionGroupName, setPermissionGroupName,
    editingPermissionGroupId, setEditingPermissionGroupId,
    permissionGroupPermissions, setPermissionGroupPermissions,
    addPermissionGroup, openPermissionGroupEdit, savePermissionGroupEdit,
    completePermissionGroupModal, confirmPermissionGroupSave, removePermissionGroup,
    openUserEdit, saveUser, saveOwnPassword, resetUserPassword,
    toggleUserStatus, removeUser,
  } = usePermissionAdminDomain({
    users, setUsers,
    permissionGroups, setPermissionGroups,
    session, setSession,
    allPermissions,
    pendingUserPasswords,
    onCredentialsChanged: () => setCredentialRevision((revision) => revision + 1),
    notify,
    recordAudit,
  });
  const permissionGroupCards = useMemo(
    () =>
      permissionGroups.map((group) => ({
        ...group,
        permissionCount: permissionGroupSelection(
          group,
          users,
          allPermissions.map((item) => item.key),
        ).length,
      })),
    [permissionGroups, users],
  );
  const inventoryClientClosed = useRef<(() => void) | null>(null);
  const inventoryClientCreated = useRef<((client: Client) => void) | null>(null);
  const feeOperations = useFeeOperations({ setRecords, setPayments, setCosts, actor: session });
  const paymentOperations = usePaymentOperations({ setRecords, setPayments });
  const costOperations = useCostOperations(setCosts);
  const dailyExpenseOperations = useDailyExpenseOperations(setDailyExpenses);
  const getDataSnapshot = (): StoredData =>
    registry.snapshot({ deletedClientIds: deletedClientIds.current });
  const applyServerData = (data: Partial<StoredData>) =>
    applyServerSnapshot(
      data,
      registry.setters,
      {
        currentClientGroups: () => clientGroups,
        currentClientSubgroups: () => clientSubgroups,
        migrateClientLocation,
        normalizeAttachments,
        migratePermissionGroup,
        normalizeSupplierDetails,
        seedDailyExpenseTypes,
        seedReimbursers,
        seedSuppliers,
        setDeletedClientIds: (ids) => {
          deletedClientIds.current = ids;
        },
        setEmailRecipientsInput,
      },
    );
  const serverSync = useServerSync({
    apiFetch,
    sessionId: session?.id,
    data: getDataSnapshot(),
    apply: applyServerData,
    notify,
    pendingRevision: credentialRevision,
    hasPending: pendingUserPasswords.current.size > 0 || pendingCompanyInfoPasswords.current.size > 0,
    preparePayload: (candidate) => withPendingCompanyInfoPasswords(withPendingUserPasswords(candidate, pendingUserPasswords.current), pendingCompanyInfoPasswords.current),
    onSaved: (sent) => {
      for (const user of sent.users) {
        if (user.password && pendingUserPasswords.current.get(user.id) === user.password)
          pendingUserPasswords.current.delete(user.id);
      }
      for (const entry of sent.companyInfoEntries) {
        if (entry.password && pendingCompanyInfoPasswords.current.get(entry.id) === entry.password)
          pendingCompanyInfoPasswords.current.delete(entry.id);
      }
      setCredentialRevision((revision) => revision + 1);
    },
  });
  useEffect(() => {
    recordDomainCallbacks.current = {
      notify,
      recordAudit,
      getSelected: () => selected,
      getSelectedRecords: () => selectedRecords,
      getPaidFor: (record: RecordItem) => paidFor(record),
      getServerSync: () => serverSync,
      getFeeOperations: () => feeOperations,
      getPaymentOperations: () => paymentOperations,
    };
  });
  useEffect(() => {
    clientDomainCallbacks.current = {
      notify,
      recordAudit,
      deleteOnServer: (id) => serverSync.deleteCustomer(id),
      onCreated: (client) => {
        inventoryClientCreated.current?.(client);
        inventoryClientCreated.current = null;
        inventoryClientClosed.current = null;
      },
      getSelected: () => selected,
      getSession: () => session,
      getCustomerInfos: () => customerInfos,
    };
  });
  useEffect(() => {
    costDomainCallbacks.current = {
      notify,
      recordAudit,
      getSelected: () => selected,
      getSelectedRecords: () => selectedRecords,
      getRecords: () => records,
      getClients: () => clients,
      getSelectedCostRecords: () => selectedCostRecords,
      getSelectedCostItems: () => selectedCostItems,
      getServerSync: () => serverSync,
      getCostOperations: () => costOperations,
      getCanEditCostPayment: () => canEditCostPayment,
      getCanDeleteCost: () => canDeleteCost,
      getAttachmentHelpers: () => ({ collectPendingAttachments, uploadSelectedAttachments }),
    };
  });
  useEffect(() => {
    dailyExpenseDomainCallbacks.current = {
      notify,
      recordAudit,
      getCanCreateDailyExpense: () => canCreateDailyExpense,
      getCanEditDailyExpense: () => canEditDailyExpense,
      getCanDeleteDailyExpense: () => canDeleteDailyExpense,
      getDailyExpenseOperations: () => dailyExpenseOperations,
      getServerSync: () => serverSync,
      getCanViewDailyExpenses: () => canViewDailyExpenses,
      isPageRestoring: () => pageSnapshot.restoring,
    };
  });
  useEffect(() => {
    registryDomainCallbacks.current = {
      notify,
      recordAudit,
      getCanManageFeeTypes: () => canManageFeeTypes,
      getCanManageEmployees: () => canManageEmployees,
      getCanManageCostTypes: () => canManageCostTypes,
      getCanManageCostSuppliers: () => canManageCostSuppliers,
      getCanManageDailyExpenseTypes: () => canManageDailyExpenseTypes,
      getCanManageActiveReimbursers: () => canManageActiveReimbursers,
    };
  });
  const serverHydrated = serverSync.hydrated;
  useEffect(() => {
    if (!serverHydrated || !session?.id || costSaveRequest.current) return;
    const raw = sessionStorage.getItem(`yunqiao-paid-cost:${session.id}`);
    if (!raw) return;
    try {
      const command = JSON.parse(raw) as import('./types/costPayment').CostPaymentCommand;
      if (!command.cost || !command.operationId || !command.costIds?.includes(command.cost.id) || !command.funds) throw new Error('恢复数据不完整');
      costSaveRequest.current = command;
      setSelectedId(command.cost.clientId);
      const cost = command.cost;
      setFormCost({ clientId: cost.clientId || '', invoiceStatus: cost.invoiceRequirement?.status === 'required' ? cost.invoiceRequirement.invoiceType || 'required' : cost.invoiceRequirement?.status || 'unknown', invoiceSupplierId: cost.invoiceSupplierId || '', docId: cost.docId, supplier: cost.supplier || '', reimburser: cost.reimburser || '', costType: cost.costType || '', amount: String(cost.amount), paymentStatus: cost.paymentStatus || '', note: cost.note, createdAt: toLocalDateTimeInputValue(cost.createdAt).slice(0, 10) });
      setCostModal(command.expectedCost || 'new');
      setCostAccountId(command.funds.splits[0]?.accountId || '');
      setSavedCostAttachments(command.attachments);
      notify('有成本保存结果尚未确认，请点击保存成本费用重试原请求');
    } catch { notify('成本保存恢复信息异常，请先核对记录，勿重复登记'); }
  }, [serverHydrated, session?.id, costSaveRequest, notify, setCostModal, setFormCost, setSavedCostAttachments, setCostAccountId]);
  useEffect(() => {
    if (!paymentModal && !costModal) return;
    let active = true;
    setReceiptAccounts(null);
    setReceiptAccountError('');
    void apiFetch('/api/funds/accounts').then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || '无法加载资金账户');
      if (active) setReceiptAccounts(body);
    }).catch(error => { if (active) setReceiptAccountError(error instanceof Error ? error.message : '无法加载资金账户'); });
    return () => { active = false; };
  }, [paymentModal, costModal, editingPaymentId, receiptAccountRevision, session?.id, setReceiptAccounts, setReceiptAccountError]);
  const currentRoute = navigationRoute(active, selectedId, recordTab, inventoryView, financialView, inventorySourceId, profitDetailScope?.docId, companyExpenseView);
  useLayoutEffect(() => {
    if (authChecking || (session && !serverHydrated)) return;
    const timer = setTimeout(() => pageHistory?.commit(session?.id || '', currentRoute), 0);
    return () => clearTimeout(timer);
  });
  const { openReminderDraft, saveEmailSchedule } = useEmailDomain({
    emailRecipientsInput,
    setEmailRecipientsInput,
    emailSchedule,
    setEmailSchedule,
    notify,
    recordAudit,
  });
  const setPermissionEnabled = (permission: PermissionKey, enabled: boolean) =>
    setPermissionGroupPermissions((current) => {
      return updatePermissionSelection(current, permission, enabled, {
        clientSubPermissions, feeSubPermissions, paymentSubPermissions,
        costSubPermissions, infoSubPermissions, companyExpensePermissions,
        dailyExpenseSubPermissions, companyInfoSubPermissions,
      });
    });
  const closeAccountMenu = () => {
    setAccountMenuOpen(false);
    setAccountMenuPinned(false);
  };
  const handleAccountMenuEnter = () => {
    if (!accountMenuPinned) setAccountMenuOpen(true);
  };
  const handleAccountMenuLeave = () => {
    if (!accountMenuPinned) setAccountMenuOpen(false);
  };
  const toggleAccountMenu = () => {
    if (accountMenuPinned) {
      closeAccountMenu();
      return;
    }
    setAccountMenuOpen(true);
    setAccountMenuPinned(true);
  };
  const logout = useCallback(() => {
    void apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    pendingUserPasswords.current.clear();
    pendingCompanyInfoPasswords.current.clear();
    setSession(null);
  }, [setSession]);

  useEffect(() => {
    const handleAuthExpired = () => {
      attachmentUploadGeneration.current += 1;
      pendingUserPasswords.current.clear();
      pendingCompanyInfoPasswords.current.clear();
      setSession(null);
      setAuthChecking(false);
    };
    window.addEventListener("xinke-auth-expired", handleAuthExpired);
    return () =>
      window.removeEventListener("xinke-auth-expired", handleAuthExpired);
  }, [setAuthChecking, setSession]);

  useEffect(() => {
    let cancelled = false;
    apiFetch("/api/auth/me", { headers: { accept: "application/json" } })
      .then(async (response) => {
        if (!response.ok) throw new Error("unauthenticated");
        return response.json() as Promise<{ user: User }>;
      })
      .then((result) => {
        if (!cancelled) setSession(result.user);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setAuthChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [setAuthChecking, setSession]);

  useEffect(() => {
    apiFetch("/api/email/status", { headers: { accept: "application/json" } })
      .then((response) => (response.ok ? response.json() : null))
      .then((status) => {
        if (status?.configured !== undefined)
          setEmailServiceStatus(status as EmailServiceStatus);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    try {
      const data: StoredData = {
        clients,
        clientGroups,
        clientSubgroups,
        records,
        payments,
        costs,
        companyInfoEntries: withoutCompanyInfoPasswords(companyInfoEntries),
        dailyExpenses,
        customerInfos,
        permissionGroups,
        feeTypes,
        employees,
        costTypes,
        dailyExpenseTypes,
        reimbursers,
        suppliers,
        supplierDetails,
        emailSchedule,
        auditLogs,
        users: withoutUserPasswords(users),
        regionCatalog,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      window.localStorage.removeItem("companyInfoEntries");
    } catch {
      // Storage can be unavailable in private browsing or when quota is exceeded.
    }
  }, [
    clients,
    clientGroups,
    clientSubgroups,
    records,
    payments,
    costs,
    companyInfoEntries,
    dailyExpenses,
    customerInfos,
    permissionGroups,
    feeTypes,
    employees,
    costTypes,
    dailyExpenseTypes,
    reimbursers,
    suppliers,
    supplierDetails,
    emailSchedule,
    auditLogs,
    users,
    regionCatalog,
  ]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        REGION_CATALOG_STORAGE_KEY,
        JSON.stringify(regionCatalog),
      );
    } catch {
      // Region categories remain available for the current session when storage is unavailable.
    }
  }, [regionCatalog]);

  useEffect(() => {
    setClients((current) => {
      const migrated = current.map((client) =>
        migrateClientLocation(client, clientGroups, clientSubgroups),
      );
      return migrated.some(
        (client, index) =>
          JSON.stringify(client) !== JSON.stringify(current[index]),
      )
        ? migrated
        : current;
    });
  }, [clientGroups, clientSubgroups, setClients]);

  useEffect(() => {
    setDirectoryCollapsedGroups((current) => [
      ...new Set([...current, ...clientGroups.map((group) => group.id)]),
    ]);
  }, [clientGroups, setDirectoryCollapsedGroups]);

  useEffect(() => {
    setDirectoryCollapsedSubgroups((current) => [
      ...new Set([
        ...current,
        ...clientSubgroups.map((subgroup) => subgroup.id),
      ]),
    ]);
  }, [clientSubgroups, setDirectoryCollapsedSubgroups]);

  useEffect(() => {
    if (!serverHydrated) return;
    if (!session) {
      void apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
      window.localStorage.removeItem(SESSION_ACTIVITY_STORAGE_KEY);
      return;
    }
    const currentUser = users.find((user) => user.id === session.id);
    if (!currentUser || currentUser.status === "停用") {
      setSession(null);
      return;
    }
    window.localStorage.setItem(
      SESSION_STORAGE_KEY,
      JSON.stringify(currentUser),
    );
    if (!window.localStorage.getItem(SESSION_ACTIVITY_STORAGE_KEY))
      window.localStorage.setItem(
        SESSION_ACTIVITY_STORAGE_KEY,
        String(Date.now()),
      );
    // State hydration creates fresh user objects on every response. Compare the
    // user data instead of object identity so hydration does not restart in a
    // loop and prevent local edits from reaching the server.
    if (JSON.stringify(currentUser) !== JSON.stringify(session))
      setSession(currentUser);
  }, [session, users, serverHydrated, setSession]);

  useEffect(() => {
    if (!session) return;
    let lastRecordedActivity =
      Number(window.localStorage.getItem(SESSION_ACTIVITY_STORAGE_KEY)) ||
      Date.now();
    let idleTimer: number | null = null;
    const logoutForIdle = () => {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
      window.localStorage.removeItem(SESSION_ACTIVITY_STORAGE_KEY);
      logout();
      notify("登录已超时，请重新登录");
    };
    const scheduleLogout = () => {
      if (idleTimer !== null) window.clearTimeout(idleTimer);
      const elapsed = Date.now() - lastRecordedActivity;
      if (elapsed >= SESSION_IDLE_TIMEOUT_MS) logoutForIdle();
      else
        idleTimer = window.setTimeout(
          logoutForIdle,
          SESSION_IDLE_TIMEOUT_MS - elapsed,
        );
    };
    const recordActivity = () => {
      const now = Date.now();
      if (now - lastRecordedActivity < 1000) return;
      lastRecordedActivity = now;
      window.localStorage.setItem(SESSION_ACTIVITY_STORAGE_KEY, String(now));
      scheduleLogout();
    };
    const activityEvents: Array<keyof WindowEventMap> = [
      "pointerdown",
      "keydown",
      "touchstart",
      "scroll",
      "mousemove",
    ];
    activityEvents.forEach((event) =>
      window.addEventListener(event, recordActivity, { passive: true }),
    );
    const syncActivity = () => {
      const storedActivity = Number(
        window.localStorage.getItem(SESSION_ACTIVITY_STORAGE_KEY),
      );
      if (
        Number.isFinite(storedActivity) &&
        storedActivity > lastRecordedActivity
      ) {
        lastRecordedActivity = storedActivity;
        scheduleLogout();
      }
    };
    window.addEventListener("storage", syncActivity);
    scheduleLogout();
    return () => {
      if (idleTimer !== null) window.clearTimeout(idleTimer);
      activityEvents.forEach((event) =>
        window.removeEventListener(event, recordActivity),
      );
      window.removeEventListener("storage", syncActivity);
    };
  }, [session?.id, session, notify, logout]);

  useEffect(() => {
    if (session?.mustChangePassword) setPasswordModal(true);
  }, [session?.id, session?.mustChangePassword, setPasswordModal]);

  useEffect(() => {
    if (userModal === "new") setMustChangeOnFirstLogin(true);
  }, [userModal, setMustChangeOnFirstLogin]);

  useEffect(() => {
    if (pageSnapshot.restoring) return;
    setClientPage(1);
  }, [search, regionFilters, clientPageSize, pageSnapshot.restoring, setClientPage]);

  useEffect(() => {
    if (pageSnapshot.restoring) return;
    setDetailFeePage(1);
    setDetailPaymentPage(1);
    setDetailCostPage(1);
    setDetailInfoPage(1);
  }, [selected?.id, feeRecordSearch, pageSnapshot.restoring, setDetailFeePage, setDetailPaymentPage, setDetailCostPage, setDetailInfoPage]);

  const focusedPaymentIds = selectedPayments.map(item => item.id).join('|');
  useEffect(() => {
    if (pageSnapshot.restoring || fundsSourceFocus?.type !== 'customerReceipt' && fundsSourceFocus?.type !== 'customerRefund') return;
    const index = selectedPayments.findIndex(item => item.id === fundsSourceFocus.id);
    if (index >= 0) setDetailPaymentPage(Math.floor(index / detailPaymentPageSize) + 1);
  }, [fundsSourceFocus?.type, fundsSourceFocus?.id, focusedPaymentIds, detailPaymentPageSize, selected?.id, feeRecordSearch, pageSnapshot.restoring, selectedPayments, setDetailPaymentPage]);

  useEffect(() => {
    if (pageSnapshot.restoring) return;
    setFeeRecordSearch("");
  }, [selected?.id, pageSnapshot.restoring]);

  useEffect(() => {
    if (pageSnapshot.restoring) return;
    setDetailCostPage(1);
  }, [costRecordSelection, pageSnapshot.restoring, setDetailCostPage]);

  useEffect(() => {
    if (pageSnapshot.restoring) return;
    setDetailFeePage(1);
  }, [feeStartDescending, pageSnapshot.restoring, setDetailFeePage]);

  useEffect(() => {
    if (pageSnapshot.restoring) return;
    setDetailCostPage(1);
  }, [costStartDescending, pageSnapshot.restoring, setDetailCostPage]);

  const locatedCostId = useRef<string | null>(null);
  const expandedTargetId = useRef<string | null>(null);
  useEffect(() => {
    if (!pendingCostId) { expandedTargetId.current = null; return; }
    if (pageSnapshot.restoring || expandedTargetId.current === pendingCostId) return;
    const recordId = costRecordIdForCost(selectedCostRecords, selectedCostItems, pendingCostId);
    if (!recordId) return;
    expandedTargetId.current = pendingCostId;
    setExpandedCostGroups(current => current.includes(recordId) ? current : [...current, recordId]);
  }, [pendingCostId, selectedCostRecords, selectedCostItems, pageSnapshot.restoring, setExpandedCostGroups]);

  useEffect(() => {
    if (!pendingCostId) { locatedCostId.current = null; return; }
    if (pageSnapshot.restoring || locatedCostId.current === pendingCostId) return;
    const index = costRecordEntryIndex(selectedCostRows, pendingCostId);
    if (index < 0) return;
    locatedCostId.current = pendingCostId;
    setDetailCostPage(Math.floor(index / detailCostPageSize) + 1);
  }, [pendingCostId, selectedCostRows, detailCostPageSize, pageSnapshot.restoring, setDetailCostPage]);

  useEffect(() => {
    if (!pendingCostId || pageSnapshot.restoring) return;
    const index = costRecordEntryIndex(selectedCostRows, pendingCostId);
    if (index < 0 || Math.floor(index / detailCostPageSize) + 1 !== detailCostPage) return;
    let target: HTMLElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    let tries = 0;
    const locate = () => {
      target = document.getElementById(`cost-record-${pendingCostId}`);
      if (!target) {
        // 定位可能要先翻页、展开后才挂载，等页面稳定前继续找。
        if (++tries < 120) frame = requestAnimationFrame(locate);
        return;
      }
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      target.classList.add("cost-record-target");
      timer = setTimeout(() => target?.classList.remove("cost-record-target"), 3000);
    };
    frame = requestAnimationFrame(locate);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      target?.classList.remove("cost-record-target");
    };
  }, [pendingCostId, selectedCostRows, detailCostPage, detailCostPageSize, pageSnapshot.restoring]);

  useEffect(() => {
    if (!session || !serverHydrated) return;
    if (
      (recordTab === "fee" && !canViewFee) ||
      (recordTab === "payment" && !canViewPayment) ||
      (recordTab === "cost" && !canViewCost) ||
      (recordTab === "info" && !canViewInfo)
    )
      setRecordTab(preferredRecordTab);
  }, [session, serverHydrated, recordTab, canViewFee, canViewPayment, canViewCost, canViewInfo, preferredRecordTab, setRecordTab]);

  useEffect(() => {
    if (!session) return;
    // 票 01：停在付款管理板块但当前页签没权限（权限变化 / 旧快照）时，收敛到有权限的第一个页签。
    if (active === 'financial' && financialView === 'expensePayments') {
      const resolvedTab = resolveExpensePaymentTab({ canAccess }, expensePaymentTab);
      if (resolvedTab !== expensePaymentTab) { setExpensePaymentTab(resolvedTab); return; }
    }
    const fallback = resolvePageFallback(active, financialView, {
      canAccess,
      canViewDashboard,
      canViewClients,
      canViewInventory,
      canViewCompanyExpenses,
      canViewDailyExpenses,
      canViewCompanyInfo,
      canViewUsers,
      canViewClientProfitAnalysis,
      canViewCostPaymentStatistics,
    }, companyExpenseView, expensePaymentTab);
    if (fallback) {
      setFinancialView(fallback.financialView);
      // 台账组容器逐子视图判权：落在容器里时回退目标会指名一个仍可停留的子视图。
      if (fallback.companyExpenseView) setCompanyExpenseView(fallback.companyExpenseView);
      // 票 01：付款管理板块按 dailyExpensePay / payrollPay 收敛页签。
      if (fallback.expensePaymentTab) setExpensePaymentTab(fallback.expensePaymentTab);
      setActive(fallback.page);
    }
  }, [
    session,
    session?.id,
    session?.permissionGroupId,
    permissionGroups,
    active,
    financialView,
    companyExpenseView,
    expensePaymentTab,
    canViewClientProfitAnalysis,
    canViewCostPaymentStatistics,
    canViewDashboard,
    canViewClients,
    canViewInventory,
    canViewCompanyExpenses,
    canViewDailyExpenses,
    canViewUsers,
    canViewCompanyInfo,
    canAccess,
  ]);

  useEffect(() => {
    if (!session) return;
    setClientsExpanded(false);
    setCompanyExpensesExpanded(false);
  }, [session?.id, session, setClientsExpanded]);

  // 认证恢复完成后重置导航折叠状态，避免刷新时沿用旧页面状态。
  useEffect(() => {
    if (!authChecking && session) {
      setClientsExpanded(false);
      setCompanyExpensesExpanded(false);
    }
  }, [authChecking, session?.id, session, setClientsExpanded]);

  useEffect(() => {
    if (!paymentModal || !formPayment.docId) return;
    const record = selectedRecords.find(
      (item) => item.docId === formPayment.docId,
    );
    if (record && !formPayment.expectedPaymentDate) {
      setFormPayment((current) => ({
        ...current,
        expectedPaymentDate: record.paymentDate || "",
      }));
    }
  }, [
    paymentModal,
    formPayment.docId,
    selectedRecords,
    formPayment.expectedPaymentDate,
    setFormPayment,
  ]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        NAVIGATION_STORAGE_KEY,
        // 修复轮：二级视图一并在快照里记下，读回时它就是最后位置的唯一真源；
        // 单独存的 `yunqiao-financial-view` 只在旧格式快照（没有二级键）时兜底。
        JSON.stringify({ active, selectedId, recordTab, inventoryView, companyExpenseView, financialView, expensePaymentTab }),
      );
    } catch {
      // Navigation restoration is optional when browser storage is unavailable.
    }
  }, [active, selectedId, recordTab, inventoryView, companyExpenseView, financialView, expensePaymentTab]);

  useEffect(() => {
    if (pageSnapshot.restoring) { previousClientsExpanded.current = clientsExpanded; return; }
    if (
      active !== "clients" ||
      clientsExpanded !== previousClientsExpanded.current
    )
      setSelectedId("");
    if (!clientsExpanded) {
      setExpandedGroups([]);
      setExpandedSubgroups([]);
    }
    previousClientsExpanded.current = clientsExpanded;
  }, [active, clientsExpanded, pageSnapshot.restoring, previousClientsExpanded, setExpandedGroups, setExpandedSubgroups]);

  useEffect(() => {
    const permissionClasses = [
      "no-permission-dashboard",
      "no-permission-clients",
      "no-permission-users",
      "no-permission-fee",
      "no-permission-payment",
      "no-permission-cost",
      "no-permission-info",
    ];
    permissionClasses.forEach((className) =>
      document.body.classList.remove(className),
    );
    if (session) {
      if (!canViewDashboard)
        document.body.classList.add("no-permission-dashboard");
      if (!canViewClients) document.body.classList.add("no-permission-clients");
      if (!canViewUsers) document.body.classList.add("no-permission-users");
      if (!canViewFee) document.body.classList.add("no-permission-fee");
      if (!canViewPayment) document.body.classList.add("no-permission-payment");
      if (!canViewCost) document.body.classList.add("no-permission-cost");
    }
    return () =>
      permissionClasses.forEach((className) =>
        document.body.classList.remove(className),
      );
  }, [
    session?.id,
    session,
    canViewDashboard,
    canViewClients,
    canViewUsers,
    canViewFee,
    canViewPayment,
    canViewCost,
    canViewInfo,
  ]);

  const auditSearchDebounced = useDebouncedValue(auditSearch, 300);
  const auditSearchEntries = useAuditSearch({ logs: auditLogs, search: auditSearchDebounced });
  const { pageCount: auditPageCount, entries: auditPageEntries } = useListPagination(auditSearchEntries, auditPage, setAuditPage, auditPageSize);
  const auditPagination = (
    <DashboardPagination
      total={auditSearchEntries.length}
      page={auditPage}
      pageSize={auditPageSize}
      pageCount={auditPageCount}
      onPageChange={setAuditPage}
      onPageSizeChange={setAuditPageSize}
    />
  );

  const regionDirectoryPanel = (
    <CustomerDirectoryPanel
      collapsed={clientDirectoryCollapsed}
      onToggleCollapsed={() => setClientDirectoryCollapsed((current) => !current)}
      search={search}
      onSearchChange={setSearch}
      clientCount={filteredClients.length}
      canCreateClient={canCreateClient}
      onCreateClient={() => openClient("new")}
      filters={regionFilters}
      onFiltersChange={setRegionFilters}
      provinceOptions={regionProvinceOptions}
      cityOptions={regionCityOptions}
      districtOptions={regionDistrictOptions}
      typeOptions={regionTypeOptions}
      canManageRegionLevel={canManageRegionLevel}
      onOpenRegionManager={openRegionManager}
      canManageClientGroups={canManageClientGroups}
      onOpenGroupManager={openGroupManager}
      entries={clientPageEntries}
      clientGroups={clientGroups}
      canEditClient={canEditClient}
      canDeleteClient={canDeleteClient}
      deletingCustomer={serverSync.deletingCustomer}
      onOpenClient={openClient}
      onRemoveClient={removeClient}
      onSelectClient={(client) => {
        setSelectedId(client.id);
        setActive("clients");
      }}
      page={clientPage}
      pageSize={clientPageSize}
      pageCount={clientPageCount}
      onPageChange={setClientPage}
      onPageSizeChange={setClientPageSize}
    />
  );
  const sortedUsers = sortUsersByAdminFirst(users);
  const fundsHandlers = createFundsHandlers({ canAccess, setFundsSourceFocus, setActive, canViewDailyExpenses, dailyExpenses, setDailyExpenseSearch, setDailyExpenseFilters, setDailyExpensePage, canViewInventory, setInventoryView, setInventorySourceId, setInventorySourceAsList, canViewClients, canViewCost, canViewFee, canViewPayment, clients, costs, records, payments, setSelectedId, setProfitDetailScope, setFeeRecordSearch, setDetailFeePage, setDetailPaymentPage, setDetailCostPage, setPendingCostRecordSelection, setPendingCostId, setCostRecordSelection, setRecordTab, setFinancialView, setExpensePaymentTab, setRefundTab });
  const invoiceHandlers = createInvoiceHandlers({ canAccess, canCreateClient, clients, openClient, setFormClient, inventoryClientCreated, inventoryClientClosed, setSelectedId, setProfitDetailScope, setFeeRecordSearch, setDetailFeePage, setPendingCostRecordSelection, setPendingCostId, setCostRecordSelection, setRecordTab, setActive, setInventoryView, setInventorySourceId, setInventorySourceAsList, setDetailCostPage });
  const inventoryHandlers = createInventoryHandlers({ canAccess, canCreateClient, setInventorySourceId, setFinancialView, setInventoryView, setActive, openClient, setFormClient, inventoryClientCreated, inventoryClientClosed, setSelectedId, setProfitDetailScope, setRefundTab });
  const pageContext = {
    active, financialView, companyExpenseView, invoiceHandlers, session, canAccess, apiFetch, notify, money, formatClientCreatedAt, serverSync,
    totals, dashboardFilterOpen, dashboardDateRange, setDashboardFilterOpen, setDashboardDateRange, updateDashboardStart, updateDashboardEnd,
    dashboardDailyExpenses, dashboardCosts, setDashboardSettlementJump,
    canViewCost, canViewClientProfitAnalysis, canViewInventory, canViewCostPaymentStatistics,
    recentClientsPageEntries, clients, recentClientsCollapsed, recentClientsPage, recentClientsPageSize, recentClientsPageCount,
    setRecentClientsCollapsed, setSelectedId, setRecentClientsPage, setRecentClientsPageSize,
    setActive, setFinancialView, setInventoryView,
    fundsSourceFocus, setFundsSourceFocus,
    canViewCompanyExpenses, companyExpenseTab, setCompanyExpenseTab,
    payrollPermissions,
    // profit
    profitAnalysisCollapsed, setProfitAnalysisCollapsed, profitSearch, setProfitSearch, profitArrearsOnly, setProfitArrearsOnly,
    profitZeroCostOnly, setProfitZeroCostOnly, profitFilters, setProfitFilters,
    profitAnalysisEmployees, profitAnalysisClients, clientGroups, feeTypes,
    profitAnalysisPageEntries, profitAnalysisRows, profitAnalysisSummary,
    profitAnalysisPage, profitAnalysisPageSize, profitAnalysisPageCount, setProfitAnalysisPage, setProfitAnalysisPageSize,
    setProfitDetailScope, setFeeRecordSearch, setDetailFeePage, setDetailPaymentPage, setDetailCostPage, setRecordTab,
    // clients
    selected, canViewRecentClients, search, canCreateClient, setSearch, openClient, regionDirectoryPanel, pageHistory,
    visibleRecordTab, canViewInfo, feeRecordSearch, canManageEmployees, setEditingEmployee, setEmployeeName, setEmployeeModalOpen,
    feeStartDescending, setFeeStartDescending, costStartDescending, setCostStartDescending,
    canManageFeeTypes, setEditingFeeType, setFeeTypeName, setFeeTypeModalOpen, canCreateFee, openRecord, filteredDetailFeeRecords,
    detailFeePageEntries, paidFor, refundedFor, setBusinessInvoiceSource, setInventorySourceId, canEditFee, canEditFeePayment, canDeleteFee,
    openPaymentModal, removeRecord, auditLogs, users, detailFeePage, detailFeePageSize, detailFeePageCount, setDetailFeePageSize,
    paymentSaveUnconfirmed, canCreatePayment, arrearsCollapsed, setArrearsCollapsed, selectedRecords, records, selectedPayments,
    detailPaymentPageEntries, setPaymentInvoiceSources, canEditPaymentRecord, canDeletePayment, openPaymentEdit, removePayment,
    detailPaymentPage, detailPaymentPageSize, detailPaymentPageCount, setDetailPaymentPageSize,
    canManageCostReimbursers, setEditingReimburser, setReimburserName, setReimburserManagerScope, setReimburserManagerOpen,
    canManageCostSuppliers, setEditingSupplier, setSupplierName, setSupplierModalOpen,
    canManageCostTypes, setEditingCostType, setCostTypeName, setCostTypeModalOpen, canCreateCost, openCostModal, selectedCostRecords, selectedCostItems, costRecordSelection,
    setCostRecordSelection, setPendingCostId, detailDocId, setPendingCostRecordSelection, detailCostPageEntries, selectedCostRows,
    detailCostPage, detailCostPageSize, detailCostPageCount, setDetailCostPageSize,
    canCreateInfo, openCustomerInfoModal, detailInfoPageEntries, selectedCustomerInfos, canEditInfoRecord, canDeleteInfo, openCustomerInfoEdit, removeCustomerInfo,
    detailInfoPage, detailInfoPageSize, detailInfoPageCount, setDetailInfoPage, setDetailInfoPageSize,
    regionManager, managedRegionItems, regionCatalog, regionLevelLabels, regionName, editingRegionName, canManageRegionLevel,
    setRegionManager, setRegionName, setEditingRegionName, updateRegionManagerParent, removeRegionCategory, saveRegionCategory,
    // users
    usersSectionCollapsed, setUsersSectionCollapsed, sortedUsers, openUserEdit, resetUserPassword, toggleUserStatus, removeUser,
    setEditingPermissionGroupId, setPermissionGroupName, setPermissionGroupPermissions, setPermissionGroupModal,
    setFormUser, setUserModal,
    emailScheduleCollapsed, setEmailScheduleCollapsed, emailSchedule, setEmailSchedule, emailRecipientsInput, setEmailRecipientsInput,
    emailServiceStatus, saveEmailSchedule, openReminderDraft,
    auditLogCollapsed, setAuditLogCollapsed, auditSearch, setAuditSearch, auditPageEntries, auditSearchEntries, auditPagination, setAuditPage,
    canViewCompanyInfo, filteredCompanyInfoEntries, companyInfoPageEntries, companyInfoSearch, setCompanyInfoSearch,
    companyInfoPage, companyInfoPageSize, companyInfoPageCount, setCompanyInfoPage, setCompanyInfoPageSize,
    canCreateCompanyInfo, canEditCompanyInfo, canDeleteCompanyInfo, canViewCompanyInfoPassword,
    revealedCompanyInfoPasswords, setRevealedCompanyInfoPasswords, pendingCompanyInfoPasswords,
    openCompanyInfoCreate, openCompanyInfoEdit, removeCompanyInfo,
    companyInfoModalOpen, editingCompanyInfoId, companyInfoForm, companyInfoPasswordConfirm, setCompanyInfoPasswordConfirm,
    updateCompanyInfoField, closeCompanyInfoModal, saveCompanyInfo,
    canViewDailyExpenses, dailyExpenseFilterOpen, setDailyExpenseFilterOpen,
    dailyExpenseFilters, setDailyExpenseFilters, dailyExpenseSearch, setDailyExpenseSearch,
    dailyExpenses, dailyExpenseRows, exportDailyExpenses, dailyExpenseTypes, reimbursers,
    canManageDailyExpenseTypes, openDailyExpenseTypeManager, canManageDailyExpenseReimbursers, openDailyExpenseReimburserManager,
    canCreateDailyExpense, openDailyExpenseModal, dailyExpensePageEntries, canEditDailyExpense, canDeleteDailyExpense,
    dailyExpenseDateDescending, toggleDailyExpenseDateSort, dailyExpensePayment, setDailyExpensePayment, removeDailyExpense,
    dailyExpensePage, dailyExpensePageSize, dailyExpensePageCount, setDailyExpensePage, setDailyExpensePageSize,
    // modals
    clientModal, setClientModal, formClient, setFormClient, inventoryClientClosed, inventoryClientCreated, saveClient,
    groupModalOpen, setGroupModalOpen, canManageClientGroups, editingGroupId, groupName, setEditingGroupId, setGroupName, removeGroup, saveGroupEdit, addGroup,
    feeTypeModalOpen, editingFeeType, feeTypeName, removeFeeType, saveFeeTypeEdit, addFeeType,
    employeeModalOpen, employees, editingEmployee, employeeName, removeEmployee, saveEmployeeEdit, addEmployee,
    supplierModalOpen, suppliers, supplierDetails, editingSupplier, supplierName, supplierManagerSearch, setSupplierManagerSearch, supplierManagerPageSize, supplierManagerEntries, supplierManagerMatches, supplierManagerCurrentPage, supplierManagerPageCount, setSupplierManagerPage, setSupplierManagerPageSize, supplierContact, setSupplierContact, supplierPhone, setSupplierPhone, removeSupplier, saveSupplierEdit, addSupplier, addCostSupplier,
    costTypeModalOpen, costTypes, editingCostType, costTypeName, removeCostType, saveCostTypeEdit, addCostType,
    recordModal, recordDraftSeed: formRecord, recordDateInput, recordPaymentDateInput, recordAttachmentInput, savedAttachments, pendingAttachments, handleRecordAttachments, removeSavedAttachment, removePendingAttachment, recordSaving, closeRecordModal, commitRecordDraft, saveRecord,
    dailyExpenseTypeManagerOpen, editingDailyExpenseType, dailyExpenseTypeName, setEditingDailyExpenseType, setDailyExpenseTypeName, removeDailyExpenseListValue, saveDailyExpenseListValue, closeDailyExpenseTypeManager,
    reimburserManagerOpen, canManageActiveReimbursers, editingReimburser, reimburserName, closeReimburserManager,
    dailyExpenseModal, formDailyExpense, setFormDailyExpense, dailyExpenseSaving, closeDailyExpenseModal, saveDailyExpense,
    paymentModal, legacyPaymentPending, editingPaymentId, formPayment, setFormPayment, payments, receiptAccounts, receiptSplits, setReceiptSplits, receiptAccountError, paymentError, paymentSaving, receiptRecoveryPending, paymentAttachmentInput, savedPaymentAttachments, pendingPaymentAttachments, handlePaymentAttachments, removeSavedPaymentAttachment, removePendingPaymentAttachment, keepServerSavedPayment, closePaymentModal, savePayment,
    businessInvoiceSource, paymentInvoiceSources, directCostPaymentId, directCostPaymentEditId, setDirectCostPaymentEditId, costs, canCreateCostPayment, canEditCostPayment, canDeleteCostPayment,
    costModal, formCost, setFormCost, costAccountId, setCostAccountId, costAttachmentInput, savedCostAttachments, pendingCostAttachments, handleCostAttachments, removeSavedCostAttachment, removePendingCostAttachment, setDirectCostPaymentId, closeCostModal, costSaving, costSaveRequest, saveCost, rejectedCostPayment, canEditCost,
    customerInfoModal, editingCustomerInfoId, formCustomerInfo, setFormCustomerInfo, closeCustomerInfoModal, saveCustomerInfo, infoAttachmentInput, infoAttachments, setInfoAttachments, infoPendingAttachments, setInfoPendingAttachments, infoUploadIds, infoPendingIds, handleInfoAttachments,
    permissionGroupModal, permissionGroupCards, permissionRolesCollapsed, setPermissionRolesCollapsed, permissionChecksCollapsed, setPermissionChecksCollapsed, permissionGroupName, editingPermissionGroupId, permissionGroupPermissions, feeSubPermissions, paymentSubPermissions, costSubPermissions, infoSubPermissions, companyExpenseSubPermissions, companyInfoSubPermissions, dailyExpenseSubPermissions, allPermissions, setPermissionEnabled, openPermissionGroupEdit, removePermissionGroup, addPermissionGroup, savePermissionGroupEdit, completePermissionGroupModal,
    permissionSaveConfirmOpen, setPermissionSaveConfirmOpen, confirmPermissionGroupSave,
    userModal, formUser, permissionGroups, mustChangeOnFirstLogin, setMustChangeOnFirstLogin, saveUser,
    passwordModal, newPassword, setNewPassword, confirmPassword, setConfirmPassword, saveOwnPassword,
  };
  const pages = usePageAssembly(pageContext);

  if (authChecking) return null;

  if (!session)
    return (
      <div className="login-page">
        <div className="login-panel">
          <div className="login-brand">
            <div className="brand-mark">
              <CircleDollarSign size={22} />
            </div>
            <div>
              <strong>OA帮</strong>
              <span>费用客户管理系统</span>
            </div>
          </div>
          <div className="login-copy">
            <p className="eyebrow">SECURE WORKSPACE</p>
            <h1>
              让每一笔维护费
              <br />
              <em>清晰可追溯</em>
            </h1>
            <p>集中管理客户、服务周期与收款记录，实时掌握应收余额。</p>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const response = await apiFetch("/api/auth/login", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    identifier: login.identifier,
                    password: login.password,
                  }),
                });
                const result = (await response.json()) as {
                  user?: User;
                  error?: string;
                };
                if (!response.ok || !result.user) {
                  setLoginError("登录信息或密码不正确");
                  return;
                }
                setLoginError("");
                setLogin({ identifier: "", password: "" });
                pageHistory?.reset();
                setActive("dashboard");
                setSelectedId("");
                setClientsExpanded(false);
                setCompanyExpensesExpanded(false);
                setInventoryExpanded(false);
                setExpandedGroups([]);
                setExpandedSubgroups([]);
                setMobileNavOpen(false);
                closeAccountMenu();
                setSession(result.user);
              } catch {
                setLoginError("登录服务暂时不可用");
              }
            }}
          >
            <label>
              用户名
              <input
                type="text"
                value={login.identifier}
                placeholder="用户名 / 邮箱 / 手机号"
                autoComplete="username"
                onChange={(e) => {
                  setLogin({ ...login, identifier: e.target.value });
                  setLoginError("");
                }}
              />
            </label>
            <label>
              登录密码
              <div className="login-password-field">
                <input
                  type={loginPasswordVisible ? "text" : "password"}
                  value={login.password}
                  autoComplete="current-password"
                  onChange={(e) => {
                    setLogin({ ...login, password: e.target.value });
                    setLoginError("");
                  }}
                />
                <button
                  type="button"
                  className="login-password-toggle"
                  onClick={() => setLoginPasswordVisible((current) => !current)}
                  aria-label={loginPasswordVisible ? "隐藏密码" : "显示密码"}
                  title={loginPasswordVisible ? "隐藏密码" : "显示密码"}
                >
                  {loginPasswordVisible ? (
                    <EyeOff size={17} />
                  ) : (
                    <Eye size={17} />
                  )}
                </button>
              </div>
            </label>
            {loginError && (
              <div className="login-error" role="alert">
                {loginError}
              </div>
            )}
            <button className="primary-btn login-btn">
              <ShieldCheck size={17} />
              进入工作台
            </button>
          </form>
          <div className="login-foot">支持使用用户名、邮箱或手机号登录</div>
        </div>
        <div className="login-aside" aria-hidden="true" />
      </div>
    );

  const toggleClientGroup = (groupId: string, expanded: boolean, subgroupIds: string[]) => {
    setExpandedGroups((current) =>
      expanded ? current.filter((id) => id !== groupId) : [...current, groupId],
    );
    if (expanded) {
      setExpandedSubgroups((current) =>
        current.filter((id) => !subgroupIds.includes(id)),
      );
    }
  };
  const toggleClientSubgroup = (subgroupId: string, expanded: boolean) => {
    setExpandedSubgroups((current) =>
      expanded ? current.filter((id) => id !== subgroupId) : [...current, subgroupId],
    );
  };
  const renderClientGroup = (group: ClientGroup) => (
    <ClientGroupTree
      group={group}
      clients={filteredClients}
      subgroups={clientSubgroups}
      selectedId={selected?.id}
      active={active}
      searchActive={searchActive}
      expandedGroups={expandedGroups}
      expandedSubgroups={expandedSubgroups}
      onToggleGroup={toggleClientGroup}
      onToggleSubgroup={toggleClientSubgroup}
      onSelectClient={(clientId) => {
        setSelectedId(clientId);
        setActive("clients");
        setMobileNavOpen(false);
      }}
    />
  );
  function renderCostEntry(entry: Extract<CostRecordEntry, { kind: "cost" }>) {
    const { record, cost, index, previousCost } = entry;
    const invoiceAction = canAccess('invoiceLedgerView') ? <button type="button" className="icon-btn" title="发票明细" aria-label={`查看成本发票 ${cost.id}`} onClick={() => setBusinessInvoiceSource({ sourceType: 'cost', sourceId: cost.id, documentId: cost.docId })}><FileText size={15} /></button> : null;
    return <div id={`cost-record-${cost.id}`} key={cost.id}><CostRecordRow invoiceAction={invoiceAction} record={record} cost={cost} previousCost={previousCost} index={index} showCreate={false} formatMoney={money} canEdit={canEditCost && !cost.sourceId} canDelete={canDeleteCost && !cost.sourceId} canCreate={canCreateCost} onEdit={(item) => openCostModal(item as CostItem)} onDelete={(item) => removeCost(item.id)} onCreate={(docId) => openCostModal("new", docId)} />{cost.sourceId && canViewInventory && <button type="button" className="fee-source-link" onClick={() => { setInventorySourceId(cost.sourceId); setActive('inventory'); }}><ExternalLink size={12} />来源单据</button>}</div>;
  }

  /** 当前页的条目：每张单据的汇总行是一组，展开后它的子成本行紧跟其后；跨页时续页直接续子行。 */
  function renderCostPage(entries: CostRecordEntry[]) {
    const nodes: ReactNode[] = [];
    let cursor = 0;
    while (cursor < entries.length) {
      const entry = entries[cursor];
      const children: ReactNode[] = [];
      let next = cursor + 1;
      if (entry.kind === "summary") {
        let hasTarget = false;
        while (next < entries.length && entries[next].kind === "cost") {
          const child = entries[next] as Extract<CostRecordEntry, { kind: "cost" }>;
          if (child.cost.id === pendingCostId) hasTarget = true;
          children.push(renderCostEntry(child));
          next++;
        }
        const record = entry.record;
        nodes.push(<CostRecordGroup key={entry.key} record={record} costs={entry.costs} expanded={expandedCostGroups.includes(record.id)} targetCostId={hasTarget ? pendingCostId! : undefined} onToggle={() => setExpandedCostGroups(current => current.includes(record.id) ? current.filter(id => id !== record.id) : [...current, record.id])} formatMoney={money} canCreate={canCreateCost} onCreate={(docId) => openCostModal("new", docId)}>{children}</CostRecordGroup>);
      } else {
        children.push(renderCostEntry(entry as Extract<CostRecordEntry, { kind: "cost" }>));
        while (next < entries.length && entries[next].kind === "cost") {
          children.push(renderCostEntry(entries[next] as Extract<CostRecordEntry, { kind: "cost" }>));
          next++;
        }
        nodes.push(<div key={`continued-${entry.record.id}-${entry.key}`} className="cost-record-group is-expanded is-continued">{children}</div>);
      }
      cursor = next;
    }
    return nodes;
  }


  return (
    <div className={"app-shell " + (mobileNavOpen ? "mobile-nav-open" : "")}>
      <button
        className="mobile-nav-backdrop"
        type="button"
        aria-label="关闭菜单"
        onClick={() => setMobileNavOpen(false)}
      />
      <AppSidebar
        active={active} session={session} canViewDashboard={canViewDashboard} canViewClients={canViewClients} canViewInventory={canViewInventory} canViewUsers={canViewUsers}
        canViewCompanyExpenses={canViewCompanyExpenses} canViewCompanyInfo={canViewCompanyInfo}
        canViewBorrowing={canAccess('borrowingView')}
        clientsExpanded={clientsExpanded} companyExpensesExpanded={companyExpensesExpanded} clientGroups={clientGroups}
        hasFilteredClients={filteredClients.length > 0} renderClientGroup={renderClientGroup}
        onDashboard={() => { setActive("dashboard"); setMobileNavOpen(false); }}
        canViewInventoryPage={key => canAccess(key as PermissionKey)} canViewSupplierAccounting={canAccess('financialSupplierAccounting')} canViewSupplierPurchases={canAccess('supplierPurchaseView')} financialView={financialView} canViewRefundManagement={refundManagementVisible} canViewFunds={canAccess('fundsView')} canViewInvoices={canAccess('invoiceLedgerView')} canViewFinancial={canAccess('fundsView') || refundManagementVisible || canAccess('financial') || canViewCostPaymentStatistics || canAccess('supplierPurchaseView') || canAccess('borrowingView') || expensePaymentsVisible} canViewExpensePayments={expensePaymentsVisible} canViewReminders={canAccess('financialCustomerReminders')} canViewClientProfitAnalysis={canViewClientProfitAnalysis}
        onFinancial={view => { setFinancialView(view); setInventorySourceId(undefined); setActive('financial'); setMobileNavOpen(false); }}
        inventoryView={inventoryView} inventoryExpanded={inventoryExpanded} canViewInventoryCost={session?.role === '管理员' || Boolean(sessionPermissionGroup?.permissions.includes('inventoryCost'))}
        onInventoryView={view => { setInventorySourceId(undefined); setInventoryView(view); setActive('inventory'); setMobileNavOpen(false); }}
        onInventory={() => {
          if (inventoryExpanded) {
            setInventoryExpanded(false);
            return;
          }
          setInventoryExpanded(true);
          setInventorySourceId(undefined);
          setInventoryView('summary');
          setActive('inventory');
        }}
        onClients={() => {
          const alreadyOnClients = active === "clients";
          setActive("clients");
          setClientsExpanded((current) => alreadyOnClients ? !current : false);
          if (!alreadyOnClients) setMobileNavOpen(false);
        }}
        companyExpenseView={companyExpenseView}
        onCompanyExpenseView={(view) => { setCompanyExpenseView(view); setActive('companyExpenses'); setCompanyExpensesExpanded(true); setMobileNavOpen(false); }}
        onCompanyExpenses={() => {
          // 票 04 的语义：台账组父级按钮只负责展开/收起子菜单，不替用户跳页。
          const next = companyExpensesParentToggle(companyExpensesExpanded, active, companyExpenseView);
          setCompanyExpensesExpanded(next.expanded);
          setMobileNavOpen(false);
        }}
        onCompanyInfo={() => { setCompanyExpenseView('companyInfo'); setActive('companyExpenses'); setCompanyExpensesExpanded(true); setMobileNavOpen(false); }}
        onUsers={() => { setActive("users"); setMobileNavOpen(false); }} onLogout={logout}
      />
      <main className="main">
        <AppTopBar
          canBack={Boolean(pageHistory?.canBack)} canForward={Boolean(pageHistory?.canForward)}
          clientsDetail={active === 'clients' && Boolean(selectedId)}
          onBack={() => { if (pageHistory?.canBack) pageHistory.back(); else if (!pageHistory?.blocked()) setSelectedId(''); }}
          onForward={() => pageHistory?.forward()}
          mobileNavOpen={mobileNavOpen} onToggleMobileNav={() => setMobileNavOpen((current) => !current)}
          eyebrow={pageTitleEyebrow(active, companyExpenseView)}
          title={pageTitleFor(active, { selected: Boolean(selected), financialView, inventoryView, inventoryTabs, companyExpenseView })}
          inventoryActive={active === 'inventory'} inventoryView={inventoryView}
          session={session}
          accountMenuOpen={accountMenuOpen}
          onAccountMenuEnter={handleAccountMenuEnter} onAccountMenuLeave={handleAccountMenuLeave}
          onToggleAccountMenu={toggleAccountMenu}
          onOpenPasswordModal={() => { setNewPassword(""); setConfirmPassword(""); closeAccountMenu(); setPasswordModal(true); }}
          onLogout={() => { closeAccountMenu(); logout(); }}
        />
        {pages}

        {active === 'financial' && financialView === 'funds' && canAccess('fundsView') && session && <FundsLedgerView session={session} users={users} permissions={sessionPermissionGroup?.permissions || []} onOpenSource={fundsHandlers.openSource} />}
        {active === "financial" && financialView === 'reminders' && canAccess('financialCustomerReminders') && <RemindersView
          collapsed={remindersCollapsed}
          onToggle={() => setRemindersCollapsed((current) => !current)}
          records={reminderRecords}
          entries={remindersPageEntries}
          clients={clients}
          paidFor={paidFor}
          formatMoney={money}
          page={remindersPage}
          pageSize={remindersPageSize}
          pageCount={remindersPageCount}
          onPageChange={setRemindersPage}
          onPageSizeChange={setRemindersPageSize}
        />}
        {(active === "inventory" || active === "financial" && ['suppliers', 'supplierPurchases'].includes(financialView) && canAccess('inventoryCost') && canAccess(financialView === 'supplierPurchases' ? 'supplierPurchaseView' : 'financialSupplierAccounting')) && canViewInventory && <InventoryView incomingSettlementJump={dashboardSettlementJump} onSettlementJumpConsumed={() => setDashboardSettlementJump(null)} onCustomerRefund={inventoryHandlers.onCustomerRefund} employees={employees} view={active === 'financial' ? financialView === 'supplierPurchases' ? 'financialPurchase' : 'financial' : inventoryView} onFinancialSettlement={inventoryHandlers.onFinancialSettlement} onViewChange={inventoryHandlers.onViewChange} sourceId={inventorySourceId} sourceAsList={inventorySourceAsList} onChanged={() => { void serverSync.pollNow(); }} onAddClient={inventoryHandlers.onAddClient} onClient={inventoryHandlers.onClient} onOpenSource={invoiceHandlers.onOpenSource} canCreateCostPayment={canCreateCostPayment} canEditCostPayment={canEditCostPayment} canDeleteCostPayment={canDeleteCostPayment} onPayCosts={serverSync.payCosts} directCostPaymentId={directCostPaymentId} onDirectCostPayment={(costId, paymentId) => { setDirectCostPaymentId(costId); setDirectCostPaymentEditId(paymentId || null); }} />}
        {active === 'financial' && financialView === 'expensePayments' && expensePaymentsVisible && <CompanyExpensePaymentPage tab={expensePaymentTab} onTabChange={setExpensePaymentTab} canViewDailyExpensePay={canAccess('dailyExpensePay')} canViewPayrollPay={canAccess('payrollPay')} dailyContent={<DailyExpensesPanel ctx={pageContext} heading="日常费用登记付款" paymentOnly />} payrollContent={<ExpensePaymentPayrollPanel ctx={pageContext} />} />}
        {active === 'financial' && financialView === 'peerRefunds' && refundManagementVisible && <RefundManagement tab={refundTab} onTabChange={setRefundTab} canViewCustomerRefunds={canAccess('customerRefunds')} canViewSupplierRefunds={canViewInventory && canAccess('inventoryCost') && canAccess('supplierReturnView')} sourceId={inventorySourceId} onChanged={() => { void serverSync.pollNow(); }} incomingSettlementJump={dashboardSettlementJump} onSettlementJumpConsumed={() => setDashboardSettlementJump(null)} onCustomerRefund={inventoryHandlers.onCustomerRefund} employees={employees} onFinancialSettlement={inventoryHandlers.onFinancialSettlement} onViewChange={inventoryHandlers.onViewChange} sourceAsList={inventorySourceAsList} onAddClient={inventoryHandlers.onAddClient} onClient={inventoryHandlers.onClient} />}

      </main>
      {toast && (
        <div className="toast">
          <Check size={16} />
          {toast}
        </div>
      )}
    </div>
  );
}
