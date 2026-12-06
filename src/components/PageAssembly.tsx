import { lazy, type ReactNode } from "react";
import type { PermissionKey } from "../types/domain";
import OverviewPage from "../components/OverviewPage";
import BorrowingPage from "../components/BorrowingPage";
import CompanyExpensePage from "../components/CompanyExpensePage";
import { CompanyInfoPanel } from "../components/CompanyInfoPanel";
import CompanyInfoEditModal from "../components/CompanyInfoEditModal";
import DailyExpensesPage from "../components/DailyExpensesPage";
import { DailyExpensePayment } from "../components/DailyExpensePayment";
import { DeferredModule } from "../components/DeferredModule";
import { ProfitAnalysisPanel } from "../components/ProfitAnalysisPanel";
import PermissionAdminPage from "../components/PermissionAdminPage";
import EmailSchedulePage from "../components/EmailSchedulePage";
import AuditLogPanel from "../components/AuditLogPanel";
import { ClientManagementPage, FeeDetailPage, RecentClientsPanel, CustomerDetailHeader, ClientListToolbar } from "../components/ModulePages";
import { RegionManagerModal } from "../components/RegionManagerModal";
import CustomerFeeTab from "../components/CustomerFeeTab";
import CustomerPaymentTab from "../components/CustomerPaymentTab";
import CustomerCostTab from "../components/CustomerCostTab";
import CustomerInfoTab from "../components/CustomerInfoTab";
import ClientFormModal from "../components/ClientFormModal";
import ClientTypeManagerModal from "../components/ClientTypeManagerModal";
import FeeTypeManagerModal from "../components/FeeTypeManagerModal";
import EmployeeManagerModal from "../components/EmployeeManagerModal";
import SupplierManagerModal from "../components/SupplierManagerModal";
import CostTypeManagerModal from "../components/CostTypeManagerModal";
import RecordModal from "../components/RecordModal";
import DailyExpenseTypeManagerModal from "../components/DailyExpenseTypeManagerModal";
import ReimburserManagerModal from "../components/ReimburserManagerModal";
import DailyExpenseModal from "../components/DailyExpenseModal";
import PaymentModal from "../components/PaymentModal";
import PermissionGroupModal from "../components/PermissionGroupModal";
import PermissionSaveConfirmModal from "../components/PermissionSaveConfirmModal";
import UserModal from "../components/UserModal";
import PasswordModal from "../components/PasswordModal";
import { BusinessInvoiceDetails } from "../components/BusinessInvoiceDetails";
import { UnpaidCostsPanel } from "../components/UnpaidCostsPanel";
import { CostEditModal } from "../components/modals/CostEditModal";
import { CustomerInfoEditor } from "../components/modals/CustomerInfoEditor";
import { PaymentInvoiceSourcePicker } from "../components/modals/PaymentInvoiceSourcePicker";
import { isSupportedAttachment, MAX_ATTACHMENT_SIZE, uploadAttachment } from "../services/attachments";
import type { PaymentItem, RecordItem } from "../types/domain";

const PayrollPanel = lazy(() => import("../components/PayrollPanel").then((module) => ({ default: module.PayrollPanel })));

export type PageAssemblyContext = {
  active: string;
  financialView: string;
  session: any;
  canAccess: (permission: PermissionKey) => boolean;
  apiFetch: (input: URL | RequestInfo, init?: RequestInit) => Promise<Response>;
  notify: (message: string) => void;
  money: (value: number, options?: { decimals?: number }) => string;
  formatClientCreatedAt: (createdAt: string) => string;
  [key: string]: any;
};

export function usePageAssembly(ctx: PageAssemblyContext): ReactNode {
  const session = ctx.session;
  if (!session) return null;
  const {
    clientModal, setClientModal, formClient, setFormClient, regionCatalog, clients, clientGroups, inventoryClientClosed, inventoryClientCreated, saveClient,
    groupModalOpen, setGroupModalOpen, canManageClientGroups, editingGroupId, groupName, setEditingGroupId, setGroupName, removeGroup, saveGroupEdit, addGroup, notify,
    feeTypeModalOpen, setFeeTypeModalOpen, feeTypes, canManageFeeTypes, editingFeeType, feeTypeName, setEditingFeeType, setFeeTypeName, removeFeeType, saveFeeTypeEdit, addFeeType,
    employeeModalOpen, setEmployeeModalOpen, employees, canManageEmployees, editingEmployee, employeeName, setEditingEmployee, setEmployeeName, removeEmployee, saveEmployeeEdit, addEmployee,
    supplierModalOpen, setSupplierModalOpen, suppliers, supplierDetails, canManageCostSuppliers, supplierManagerSearch, setSupplierManagerSearch, supplierManagerPageSize, supplierManagerEntries, supplierManagerMatches, supplierManagerCurrentPage, supplierManagerPageCount, setSupplierManagerPage, setSupplierManagerPageSize, editingSupplier, setEditingSupplier, supplierName, setSupplierName, supplierContact, setSupplierContact, supplierPhone, setSupplierPhone, removeSupplier, saveSupplierEdit, addSupplier,
    costTypeModalOpen, setCostTypeModalOpen, costTypes, canManageCostTypes, editingCostType, costTypeName, setEditingCostType, setCostTypeName, removeCostType, saveCostTypeEdit, addCostType,
    recordModal, selected, formRecord, setFormRecord, records, recordDateInput, recordPaymentDateInput, recordAttachmentInput, savedAttachments, pendingAttachments, handleRecordAttachments, removeSavedAttachment, removePendingAttachment, recordSaving, canCreateFee, canEditFee, closeRecordModal, saveRecord,
    dailyExpenseTypeManagerOpen, dailyExpenseTypes, editingDailyExpenseType, dailyExpenseTypeName, setEditingDailyExpenseType, setDailyExpenseTypeName, removeDailyExpenseListValue, saveDailyExpenseListValue, closeDailyExpenseTypeManager,
    reimburserManagerOpen, reimbursers, canManageActiveReimbursers, editingReimburser, reimburserName, setEditingReimburser, setReimburserName, closeReimburserManager,
    dailyExpenseModal, formDailyExpense, setFormDailyExpense, dailyExpenseAttachmentInput, savedDailyExpenseAttachments, pendingDailyExpenseAttachments, handleDailyExpenseAttachments, removeSavedDailyExpenseAttachment, removePendingDailyExpenseAttachment, dailyExpenseSaving, closeDailyExpenseModal, saveDailyExpense,
    paymentModal, paymentSaveUnconfirmed, legacyPaymentPending, editingPaymentId, formPayment, setFormPayment, selectedRecords, paidFor, payments, receiptAccounts, receiptSplits, setReceiptSplits, receiptAccountError, paymentError, paymentSaving, receiptRecoveryPending, canEditPaymentRecord, canCreatePayment, paymentAttachmentInput, savedPaymentAttachments, pendingPaymentAttachments, handlePaymentAttachments, removeSavedPaymentAttachment, removePendingPaymentAttachment, keepServerSavedPayment, closePaymentModal, savePayment,
    canAccess, businessInvoiceSource, setBusinessInvoiceSource, paymentInvoiceSources, setPaymentInvoiceSources, directCostPaymentId, costs, money, canCreateCostPayment, canEditCostPayment, canDeleteCostPayment, apiFetch, serverSync,
    costModal, formCost, setFormCost, costAccountId, setCostAccountId, costAttachmentInput, savedCostAttachments, pendingCostAttachments, handleCostAttachments, removeSavedCostAttachment, removePendingCostAttachment, setDirectCostPaymentId, closeCostModal, costSaving, costSaveRequest, saveCost, rejectedCostPayment, canEditCost, canCreateCost,
    customerInfoModal, editingCustomerInfoId, formCustomerInfo, setFormCustomerInfo, closeCustomerInfoModal, saveCustomerInfo, canEditInfoRecord, canCreateInfo, infoAttachmentInput, infoAttachments, setInfoAttachments, infoPendingAttachments, setInfoPendingAttachments, infoUploadIds, infoPendingIds, handleInfoAttachments,
    permissionGroupModal, setPermissionGroupModal, permissionGroupCards, permissionRolesCollapsed, setPermissionRolesCollapsed, permissionChecksCollapsed, setPermissionChecksCollapsed, permissionGroupName, setPermissionGroupName, editingPermissionGroupId, setEditingPermissionGroupId, permissionGroupPermissions, feeSubPermissions, paymentSubPermissions, costSubPermissions, infoSubPermissions, companyExpenseSubPermissions, companyInfoSubPermissions, dailyExpenseSubPermissions, allPermissions, setPermissionEnabled, openPermissionGroupEdit, removePermissionGroup, addPermissionGroup, savePermissionGroupEdit, completePermissionGroupModal,
    permissionSaveConfirmOpen, setPermissionSaveConfirmOpen, confirmPermissionGroupSave,
    userModal, setUserModal, formUser, setFormUser, permissionGroups, mustChangeOnFirstLogin, setMustChangeOnFirstLogin, saveUser,
    passwordModal, setPasswordModal, newPassword, setNewPassword, confirmPassword, setConfirmPassword, saveOwnPassword,
  } = ctx;
  return (
    <>
      {/* dashboard */}
      {ctx.active === "dashboard" && (
        <OverviewPage
          sessionName={session.name}
          totals={ctx.totals}
          filterOpen={ctx.dashboardFilterOpen}
          dateRange={ctx.dashboardDateRange}
          onFilterOpenChange={ctx.setDashboardFilterOpen}
          onStartChange={ctx.updateDashboardStart}
          onEndChange={ctx.updateDashboardEnd}
          onClearFilter={() => {
            ctx.setDashboardDateRange({ start: "", end: "" });
            ctx.setDashboardFilterOpen(false);
          }}
          dailyExpenses={ctx.dashboardDailyExpenses}
          costs={ctx.dashboardCosts}
          canViewCosts={ctx.canViewCost || ctx.canViewClientProfitAnalysis}
          canViewPayroll={ctx.canAccess("payroll")}
          userId={session.id}
          canViewSupplier={ctx.canViewInventory && ctx.canAccess("inventoryCost") && (ctx.canAccess("supplierPurchaseView") || ctx.canAccess("financialSupplierAccounting"))}
          canViewStock={ctx.canViewInventory && ctx.canAccess("inventoryCost") && ctx.canAccess("inventoryStockView")}
          canViewPayments={ctx.canViewCostPaymentStatistics}
          financeActions={{
            onSupplierAmount: ctx.canAccess("supplierPurchaseView")
              ? (metric: string) => {
                  ctx.setDashboardSettlementJump({ kind: "purchase", supplierId: "", unknown: false, amountFilter: metric === "total" ? undefined : metric, start: ctx.dashboardDateRange.start, end: ctx.dashboardDateRange.end });
                  ctx.setFinancialView("supplierPurchases");
                  ctx.setActive("financial");
                }
              : undefined,
            onCostAmount: ctx.canViewCostPaymentStatistics
              ? (metric: string) => {
                  ctx.setDashboardUnknownCostFilter({ start: ctx.dashboardDateRange.start, end: ctx.dashboardDateRange.end, metric });
                  ctx.setFinancialView("customerPayments");
                  ctx.setActive("financial");
                }
              : undefined,
            onStockValue: () => {
              ctx.setInventoryView("stock");
              ctx.setActive("inventory");
            },
            onSupplierOffsets: ctx.canAccess("supplierPurchaseView")
              ? () => {
                  ctx.setDashboardSettlementJump({ kind: "purchase", supplierId: "", unknown: false, offsetOnly: true, start: ctx.dashboardDateRange.start, end: ctx.dashboardDateRange.end });
                  ctx.setFinancialView("supplierPurchases");
                  ctx.setActive("financial");
                }
              : undefined,
            onUnknownCostPayments: ctx.canViewCostPaymentStatistics
              ? () => {
                  ctx.setDashboardUnknownCostFilter({ start: ctx.dashboardDateRange.start, end: ctx.dashboardDateRange.end });
                  ctx.setFinancialView("customerPayments");
                  ctx.setActive("financial");
                }
              : undefined,
            onUnknownPayments: ctx.canAccess("supplierPurchaseView")
              ? () => {
                  ctx.setDashboardSettlementJump({ kind: "purchase", supplierId: "", unknown: true, start: ctx.dashboardDateRange.start, end: ctx.dashboardDateRange.end });
                  ctx.setFinancialView("supplierPurchases");
                  ctx.setActive("financial");
                }
              : undefined,
          }}
          recentClients={{
            entries: ctx.recentClientsPageEntries,
            totalClients: ctx.clients.length,
            collapsed: ctx.recentClientsCollapsed,
            page: ctx.recentClientsPage,
            pageSize: ctx.recentClientsPageSize,
            pageCount: ctx.recentClientsPageCount,
            onToggle: () => ctx.setRecentClientsCollapsed((current: boolean) => !current),
            onSelect: (id: string) => {
              ctx.setSelectedId(id);
              ctx.setActive("clients");
            },
            onViewAll: () => ctx.setActive("clients"),
            onPageChange: ctx.setRecentClientsPage,
            onPageSizeChange: ctx.setRecentClientsPageSize,
            formatCreatedAt: ctx.formatClientCreatedAt,
          }}
          formatMoney={ctx.money}
        />
      )}

      {/* borrowing */}
      {ctx.active === "borrowing" && ctx.canAccess("borrowingView") && (
        <BorrowingPage
          canEdit={ctx.canAccess("borrowingEdit")}
          canExport={ctx.canAccess("fundsExport")}
          apiFetch={ctx.apiFetch}
          initialKeyword={ctx.fundsSourceFocus?.type === "borrowing" ? ctx.fundsSourceFocus.keyword : undefined}
        />
      )}

      {/* companyExpenses */}
      {ctx.active === "companyExpenses" && ctx.canViewCompanyExpenses && (
        <CompanyExpensePage
          collapsed={ctx.companyExpenseCollapsed}
          onToggleCollapse={() => ctx.setCompanyExpenseCollapsed((current: boolean) => !current)}
          search={ctx.companyExpenseSearch}
          onSearchChange={ctx.setCompanyExpenseSearch}
          rows={ctx.companyExpenseRows}
          filters={ctx.companyExpenseFilters}
          onFiltersChange={ctx.setCompanyExpenseFilters}
          expenseTypes={ctx.dailyExpenseTypes}
          reimbursers={ctx.reimbursers}
          total={ctx.companyExpenseTotal}
          dateDescending={ctx.companyExpenseDateDescending}
          onToggleDateSort={() => ctx.setCompanyExpenseDateDescending((current: boolean) => !current)}
          pageEntries={ctx.companyExpensePageEntries}
          page={ctx.companyExpensePage}
          pageSize={ctx.companyExpensePageSize}
          pageCount={ctx.companyExpensePageCount}
          onPageChange={ctx.setCompanyExpensePage}
          onPageSizeChange={ctx.setCompanyExpensePageSize}
          formatMoney={ctx.money}
          canViewPayroll={ctx.canAccess("payroll")}
          apiFetch={ctx.apiFetch}
        />
      )}

      {/* payroll */}
      {ctx.active === "payroll" && (ctx.canAccess("payroll") || ctx.canAccess("payrollOwn")) && (
        <DeferredModule name="工资管理">
          <PayrollPanel
            key={`${session.id}:${ctx.payrollPermissions.map((permission: { key: PermissionKey }) => (ctx.canAccess(permission.key) ? "1" : "0")).join("")}`}
            sourceId={ctx.fundsSourceFocus?.type === "payrollPayment" ? ctx.fundsSourceFocus.id : undefined}
            onClearSource={() => ctx.setFundsSourceFocus(null)}
            apiFetch={ctx.apiFetch}
            canAccess={ctx.canAccess}
            userId={session.id}
            readOnly={session.role === "查看者"}
            onChanged={() => {
              void ctx.serverSync.pollNow();
            }}
          />
        </DeferredModule>
      )}

      {/* companyInfo */}
      {ctx.active === "companyInfo" && ctx.canViewCompanyInfo && (
        <CompanyInfoPanel
          entries={ctx.filteredCompanyInfoEntries}
          pageEntries={ctx.companyInfoPageEntries}
          search={ctx.companyInfoSearch}
          onSearchChange={ctx.setCompanyInfoSearch}
          page={ctx.companyInfoPage}
          pageSize={ctx.companyInfoPageSize}
          pageCount={ctx.companyInfoPageCount}
          onPageChange={ctx.setCompanyInfoPage}
          onPageSizeChange={ctx.setCompanyInfoPageSize}
          canCreate={!!ctx.canCreateCompanyInfo}
          canEdit={!!ctx.canEditCompanyInfo}
          canDelete={!!ctx.canDeleteCompanyInfo}
          canViewPassword={!!ctx.canViewCompanyInfoPassword}
          revealedPasswords={ctx.revealedCompanyInfoPasswords}
          onReveal={async (id: string) => {
            for (let attempt = 0; ctx.pendingCompanyInfoPasswords.current.has(id) && attempt < 50; attempt += 1)
              await new Promise((resolve) => window.setTimeout(resolve, 100));
            if (ctx.pendingCompanyInfoPasswords.current.has(id)) return ctx.notify("信息尚未保存，请稍后重试");
            try {
              const response = await ctx.apiFetch(`/api/company-info/${encodeURIComponent(id)}/password`);
              if (!response.ok) return ctx.notify("无权查看或密码读取失败");
              const result = (await response.json()) as { password: string };
              ctx.setRevealedCompanyInfoPasswords((current: Record<string, string>) => ({ ...current, [id]: result.password }));
            } catch {
              ctx.notify("密码读取失败，请稍后重试");
            }
          }}
          onAdd={ctx.openCompanyInfoCreate}
          onEdit={ctx.openCompanyInfoEdit}
          onDelete={ctx.removeCompanyInfo}
        />
      )}
      <CompanyInfoEditModal
        open={ctx.companyInfoModalOpen}
        editingId={ctx.editingCompanyInfoId}
        form={ctx.companyInfoForm}
        passwordConfirm={ctx.companyInfoPasswordConfirm}
        setPasswordConfirm={ctx.setCompanyInfoPasswordConfirm}
        onUpdateField={ctx.updateCompanyInfoField}
        onClose={ctx.closeCompanyInfoModal}
        onSave={ctx.saveCompanyInfo}
      />

      {/* dailyExpenses */}
      {ctx.active === "dailyExpenses" && ctx.canViewDailyExpenses && (
        <DailyExpensesPage
          filterOpen={ctx.dailyExpenseFilterOpen}
          onFilterOpenChange={ctx.setDailyExpenseFilterOpen}
          filters={ctx.dailyExpenseFilters}
          onFiltersChange={ctx.setDailyExpenseFilters}
          search={ctx.dailyExpenseSearch}
          onSearchChange={ctx.setDailyExpenseSearch}
          expenseTypes={ctx.dailyExpenseTypes}
          allExpenses={ctx.dailyExpenses}
          reimbursers={ctx.reimbursers}
          exportEnabled={Boolean(ctx.dailyExpenseRows.length)}
          onExport={ctx.exportDailyExpenses}
          fundsSourceFiltered={ctx.fundsSourceFocus?.type === "dailyExpensePayment"}
          onClearFundsSource={() => ctx.setFundsSourceFocus(null)}
          canManageExpenseTypes={ctx.canManageDailyExpenseTypes}
          onOpenExpenseTypeManager={ctx.openDailyExpenseTypeManager}
          canManageReimbursers={ctx.canManageDailyExpenseReimbursers}
          onOpenReimburserManager={ctx.openDailyExpenseReimburserManager}
          canCreate={ctx.canCreateDailyExpense}
          onCreate={() => ctx.openDailyExpenseModal("new")}
          pageEntries={ctx.dailyExpensePageEntries}
          canPay={ctx.canAccess("dailyExpensePay") && session.role !== "查看者"}
          canEdit={ctx.canEditDailyExpense}
          canDelete={ctx.canDeleteDailyExpense}
          dateDescending={ctx.dailyExpenseDateDescending}
          onToggleDateSort={ctx.toggleDailyExpenseDateSort}
          onPay={ctx.setDailyExpensePayment}
          onEdit={ctx.openDailyExpenseModal}
          onDelete={ctx.removeDailyExpense}
          totalRows={ctx.dailyExpenseRows.length}
          page={ctx.dailyExpensePage}
          pageSize={ctx.dailyExpensePageSize}
          pageCount={ctx.dailyExpensePageCount}
          onPageChange={ctx.setDailyExpensePage}
          onPageSizeChange={ctx.setDailyExpensePageSize}
        />
      )}
      {ctx.active === "dailyExpenses" && ctx.canAccess("dailyExpenses") && (
        <DailyExpensePayment
          expense={ctx.dailyExpensePayment}
          onClose={() => ctx.setDailyExpensePayment(null)}
          onSaved={() => {
            void ctx.serverSync.pollNow();
          }}
        />
      )}
      {ctx.active === "financial" && ctx.financialView === 'profit' && ctx.canViewClientProfitAnalysis && (
        <div className="clients-profit-analysis">
          <ProfitAnalysisPanel
            collapsed={ctx.profitAnalysisCollapsed}
            onToggleCollapsed={() => ctx.setProfitAnalysisCollapsed((current: boolean) => !current)}
            search={ctx.profitSearch}
            onSearchChange={ctx.setProfitSearch}
            arrearsOnly={ctx.profitArrearsOnly}
            onToggleArrearsOnly={() => ctx.setProfitArrearsOnly((current: boolean) => !current)}
            zeroCostOnly={ctx.profitZeroCostOnly}
            onToggleZeroCostOnly={() => ctx.setProfitZeroCostOnly((current: boolean) => !current)}
            filters={ctx.profitFilters}
            onFiltersChange={(update: any) => ctx.setProfitFilters(update)}
            employees={ctx.profitAnalysisEmployees}
            clients={ctx.profitAnalysisClients}
            customerTypes={ctx.clientGroups}
            feeTypes={ctx.feeTypes}
            rows={ctx.profitAnalysisPageEntries}
            exportRows={ctx.profitAnalysisRows}
            totalRows={ctx.profitAnalysisRows.length}
            summary={ctx.profitAnalysisSummary}
            page={ctx.profitAnalysisPage}
            pageSize={ctx.profitAnalysisPageSize}
            pageCount={ctx.profitAnalysisPageCount}
            onPageChange={ctx.setProfitAnalysisPage}
            onPageSizeChange={ctx.setProfitAnalysisPageSize}
            onReset={() => {
              ctx.setProfitFilters({ startDate: "", endDate: "", employee: "", customerTypeId: "", feeType: "" });
              ctx.setProfitSearch("");
              ctx.setProfitArrearsOnly(false);
              ctx.setProfitZeroCostOnly(false);
            }}
            formatMoney={ctx.money}
            onOpenClient={(clientId: string, docId?: string) => {
              ctx.setProfitDetailScope({ clientId, docId });
              ctx.setFeeRecordSearch("");
              ctx.setDetailFeePage(1);
              ctx.setDetailPaymentPage(1);
              ctx.setDetailCostPage(1);
              ctx.setRecordTab("fee");
              ctx.setSelectedId(clientId);
              ctx.setActive("clients");
            }}
          />
        </div>
      )}
      {ctx.active === "clients" && (
        <ClientManagementPage>
          {!ctx.selected && ctx.canViewRecentClients && (
            <RecentClientsPanel
              entries={ctx.recentClientsPageEntries}
              totalClients={ctx.clients.length}
              collapsed={ctx.recentClientsCollapsed}
              page={ctx.recentClientsPage}
              pageSize={ctx.recentClientsPageSize}
              pageCount={ctx.recentClientsPageCount}
              onToggle={() => ctx.setRecentClientsCollapsed((current: boolean) => !current)}
              onSelect={ctx.setSelectedId}
              onPageChange={ctx.setRecentClientsPage}
              onPageSizeChange={ctx.setRecentClientsPageSize}
              formatCreatedAt={ctx.formatClientCreatedAt}
            />
          )}
          {!ctx.selected && (
            <ClientListToolbar search={ctx.search} canCreate={ctx.canCreateClient} onSearchChange={ctx.setSearch} onAdd={() => ctx.openClient("new")} />
          )}
          {!ctx.selected && ctx.regionDirectoryPanel}
          {ctx.selected && (
            <FeeDetailPage>
              <CustomerDetailHeader
                company={ctx.selected.company}
                name={ctx.selected.name}
                createdAt={ctx.selected.createdAt}
                phone={ctx.selected.phone}
                email={ctx.selected.email}
                onBack={() => { if (ctx.pageHistory?.canBack) ctx.pageHistory.back(); else if (!ctx.pageHistory?.blocked()) ctx.setSelectedId(''); }}
              />
              {ctx.visibleRecordTab === "fee" ? (
                <CustomerFeeTab
                  canViewCost={ctx.canViewCost} canViewInfo={ctx.canViewInfo} onTabChange={ctx.setRecordTab}
                  search={ctx.feeRecordSearch} onSearchChange={ctx.setFeeRecordSearch}
                  canManageEmployees={ctx.canManageEmployees}
                  onOpenEmployeeManager={() => { ctx.setEditingEmployee(null); ctx.setEmployeeName(""); ctx.setEmployeeModalOpen(true); }}
                  canManageFeeTypes={ctx.canManageFeeTypes}
                  onOpenFeeTypeManager={() => { ctx.setEditingFeeType(null); ctx.setFeeTypeName(""); ctx.setFeeTypeModalOpen(true); }}
                  canCreateFee={ctx.canCreateFee} onOpenRecord={() => ctx.openRecord("new")}
                  rows={ctx.filteredDetailFeeRecords} pageEntries={ctx.detailFeePageEntries}
                  paidFor={ctx.paidFor} refundedFor={ctx.refundedFor}
                  canViewInvoiceLedger={ctx.canAccess('invoiceLedgerView')}
                  onViewInvoices={(r: RecordItem) => ctx.setBusinessInvoiceSource({ sourceType: 'fee', sourceId: r.id, documentId: r.docId })}
                  canViewInventory={ctx.canViewInventory}
                  onViewSource={(r: RecordItem) => { ctx.setInventoryView('dispatch'); ctx.setInventorySourceId(r.sourceId); ctx.setActive('inventory'); }}
                  onViewReturn={(id: string) => { ctx.setInventoryView('customerReturns'); ctx.setInventorySourceId(id); ctx.setActive('inventory'); }}
                  canEditFee={ctx.canEditFee} canAddPayment={ctx.canEditFeePayment} canDeleteFee={ctx.canDeleteFee}
                  onEditRecord={(r: RecordItem) => ctx.openRecord(r)} onAddPayment={(r: RecordItem) => ctx.openPaymentModal(r.docId)} onDeleteRecord={(r: RecordItem) => ctx.removeRecord(r.id)}
                  onNotify={ctx.notify} auditLogs={ctx.auditLogs} users={ctx.users}
                  page={ctx.detailFeePage} pageSize={ctx.detailFeePageSize} pageCount={ctx.detailFeePageCount}
                  onPageChange={ctx.setDetailFeePage} onPageSizeChange={ctx.setDetailFeePageSize}
                />
              ) : ctx.visibleRecordTab === "payment" ? (
                <CustomerPaymentTab
                  canViewCost={ctx.canViewCost} canViewInfo={ctx.canViewInfo} onTabChange={ctx.setRecordTab}
                  hasUnconfirmedPayment={ctx.paymentSaveUnconfirmed.current}
                  canCreatePayment={ctx.canCreatePayment}
                  onOpenPaymentModal={() => ctx.openPaymentModal()}
                  arrearsCollapsed={ctx.arrearsCollapsed}
                  onToggleArrears={() => ctx.setArrearsCollapsed((current: boolean) => !current)}
                  arrearsRecords={ctx.selectedRecords} allRecords={ctx.records} paidFor={ctx.paidFor}
                  paymentEntries={ctx.detailPaymentPageEntries} totalPayments={ctx.selectedPayments.length}
                  canViewInvoiceLedger={ctx.canAccess('invoiceLedgerView')}
                  onOpenSingleInvoice={(source: RecordItem) => ctx.setBusinessInvoiceSource({ sourceType: 'fee', sourceId: source.id, documentId: source.docId })}
                  onOpenInvoiceSources={ctx.setPaymentInvoiceSources}
                  fundsSourceFocusId={ctx.fundsSourceFocus?.id}
                  canEditPaymentRecord={ctx.canEditPaymentRecord} canDeletePayment={ctx.canDeletePayment}
                  onEditPayment={(record: PaymentItem) => ctx.openPaymentEdit(record)} onDeletePayment={(record: PaymentItem) => ctx.removePayment(record.id)}
                  page={ctx.detailPaymentPage} pageSize={ctx.detailPaymentPageSize} pageCount={ctx.detailPaymentPageCount}
                  onPageChange={ctx.setDetailPaymentPage} onPageSizeChange={ctx.setDetailPaymentPageSize}
                />
              ) : ctx.visibleRecordTab === "cost" ? (
                <CustomerCostTab
                  canViewCost={ctx.canViewCost} canViewInfo={ctx.canViewInfo} onTabChange={ctx.setRecordTab}
                  canManageCostReimbursers={ctx.canManageCostReimbursers}
                  onOpenReimburserManager={() => { ctx.setEditingReimburser(null); ctx.setReimburserName(""); ctx.setReimburserManagerScope("cost"); ctx.setReimburserManagerOpen(true); }}
                  canManageCostSuppliers={ctx.canManageCostSuppliers}
                  onOpenSupplierManager={() => { ctx.setEditingSupplier(null); ctx.setSupplierName(""); ctx.setSupplierModalOpen(true); }}
                  canManageCostTypes={ctx.canManageCostTypes}
                  onOpenCostTypeManager={() => { ctx.setEditingCostType(null); ctx.setCostTypeName(""); ctx.setCostTypeModalOpen(true); }}
                  canCreateCost={ctx.canCreateCost} onCreateCost={() => ctx.openCostModal("new", ctx.selectedCostRecords[0]?.docId)}
                  records={ctx.selectedRecords} costItems={ctx.selectedCostItems}
                  costRecordSelection={ctx.costRecordSelection}
                  onCostRecordSelectionChange={(value: string) => {
                    ctx.setCostRecordSelection(value);
                    ctx.setProfitDetailScope((scope: any) => value && scope ? { ...scope, costId: undefined } : null);
                    ctx.setPendingCostId(null);
                  }}
                  detailDocId={ctx.detailDocId}
                  onClearCostFilter={() => {
                    ctx.setProfitDetailScope(null);
                    ctx.setCostRecordSelection("");
                    ctx.setPendingCostId(null);
                    ctx.setPendingCostRecordSelection(null);
                    ctx.setDetailCostPage(1);
                  }}
                  pageEntries={ctx.detailCostPageEntries} rows={ctx.selectedCostRows}
                  page={ctx.detailCostPage} pageSize={ctx.detailCostPageSize} pageCount={ctx.detailCostPageCount}
                  onPageChange={ctx.setDetailCostPage} onPageSizeChange={ctx.setDetailCostPageSize}
                />
              ) : ctx.visibleRecordTab === "info" ? (
                <CustomerInfoTab
                  canViewCost={ctx.canViewCost}
                  canViewInfo={ctx.canViewInfo}
                  onTabChange={ctx.setRecordTab}
                  canCreateInfo={ctx.canCreateInfo}
                  onCreate={ctx.openCustomerInfoModal}
                  entries={ctx.detailInfoPageEntries}
                  total={ctx.selectedCustomerInfos.length}
                  canEditInfo={ctx.canEditInfoRecord}
                  canDeleteInfo={ctx.canDeleteInfo}
                  onEdit={ctx.openCustomerInfoEdit}
                  onDelete={ctx.removeCustomerInfo}
                  auditLogs={ctx.auditLogs}
                  users={ctx.users}
                  page={ctx.detailInfoPage}
                  pageSize={ctx.detailInfoPageSize}
                  pageCount={ctx.detailInfoPageCount}
                  onPageChange={ctx.setDetailInfoPage}
                  onPageSizeChange={ctx.setDetailInfoPageSize}
                />
              ) : null}
            </FeeDetailPage>
          )}
          {ctx.regionManager && (
            <RegionManagerModal
              manager={ctx.regionManager}
              items={ctx.managedRegionItems}
              regionCatalog={ctx.regionCatalog}
              regionLevelLabels={ctx.regionLevelLabels}
              regionName={ctx.regionName}
              editingRegionName={ctx.editingRegionName}
              canManage={ctx.canManageRegionLevel(ctx.regionManager.level)}
              onClose={() => {
                ctx.setRegionManager(null);
                ctx.setRegionName("");
                ctx.setEditingRegionName(null);
              }}
              onParentChange={ctx.updateRegionManagerParent}
              onNameChange={ctx.setRegionName}
              onEdit={(name: string) => {
                ctx.setEditingRegionName(name);
                ctx.setRegionName(name);
              }}
              onRemove={ctx.removeRegionCategory}
              onSave={ctx.saveRegionCategory}
            />
          )}
        </ClientManagementPage>
      )}
      {ctx.active === "users" && (
        <PermissionAdminPage
          className={"users-page panel " + (ctx.usersSectionCollapsed ? "is-collapsed" : "")}
          collapsed={ctx.usersSectionCollapsed}
          onToggleCollapsed={() => ctx.setUsersSectionCollapsed((current: boolean) => !current)}
          canManage={session.role === "管理员"}
          sessionId={session.id}
          users={ctx.sortedUsers}
          onOpenRolePermissions={() => {
            ctx.setEditingPermissionGroupId(null);
            ctx.setPermissionGroupName("");
            ctx.setPermissionGroupPermissions(["dashboard"]);
            ctx.setPermissionGroupModal(true);
          }}
          onCreateUser={() => {
            ctx.setFormUser({ name: "", username: "", email: "", phone: "", password: "", role: "财务" });
            ctx.setUserModal("new");
          }}
          onEditUser={ctx.openUserEdit}
          onResetPassword={ctx.resetUserPassword}
          onToggleStatus={ctx.toggleUserStatus}
          onRemoveUser={ctx.removeUser}
        />
      )}
      {ctx.active === "users" && (
        <EmailSchedulePage
          collapsed={ctx.emailScheduleCollapsed}
          onToggle={() => ctx.setEmailScheduleCollapsed((current: boolean) => !current)}
          schedule={ctx.emailSchedule}
          onScheduleChange={ctx.setEmailSchedule}
          recipientsInput={ctx.emailRecipientsInput}
          onRecipientsChange={ctx.setEmailRecipientsInput}
          serviceStatus={ctx.emailServiceStatus}
          canManage={session.role === "管理员"}
          onSave={ctx.saveEmailSchedule}
          onTestSend={ctx.openReminderDraft}
        />
      )}
      {ctx.active === "users" && (
        <AuditLogPanel
          collapsed={ctx.auditLogCollapsed}
          onToggle={() => ctx.setAuditLogCollapsed((current: boolean) => !current)}
          search={ctx.auditSearch}
          setSearch={ctx.setAuditSearch}
          setPage={ctx.setAuditPage}
          entries={ctx.auditPageEntries}
          hasEntries={ctx.auditSearchEntries.length}
          pagination={ctx.auditPagination}
        />
      )}
      <ClientFormModal
        clientModal={clientModal}
        setClientModal={setClientModal}
        formClient={formClient}
        setFormClient={setFormClient}
        regionCatalog={regionCatalog}
        clients={clients}
        clientGroups={clientGroups}
        inventoryClientClosed={inventoryClientClosed}
        inventoryClientCreated={inventoryClientCreated}
        onSave={saveClient}
      />
      <ClientTypeManagerModal
        open={groupModalOpen}
        groups={clientGroups}
        canManage={canManageClientGroups}
        editingId={editingGroupId}
        name={groupName}
        setEditingId={setEditingGroupId}
        setName={setGroupName}
        onRemove={removeGroup}
        onSaveEdit={saveGroupEdit}
        onAdd={addGroup}
        onClose={() => {
          setGroupModalOpen(false);
          setEditingGroupId(null);
          setGroupName("");
        }}
        onComplete={() => {
          setGroupModalOpen(false);
          setEditingGroupId(null);
          setGroupName("");
          notify("客户类型已保存");
        }}
      />
      <FeeTypeManagerModal
        open={feeTypeModalOpen}
        items={feeTypes}
        canManage={canManageFeeTypes}
        editingValue={editingFeeType}
        editingName={feeTypeName}
        setEditingValue={setEditingFeeType}
        setEditingName={setFeeTypeName}
        onRemove={removeFeeType}
        onSaveEdit={saveFeeTypeEdit}
        onAdd={addFeeType}
        onClose={() => setFeeTypeModalOpen(false)}
        onComplete={() => {
          setFeeTypeModalOpen(false);
          setEditingFeeType(null);
          setFeeTypeName("");
        }}
      />
      <EmployeeManagerModal
        open={employeeModalOpen}
        items={employees}
        canManage={canManageEmployees}
        editingValue={editingEmployee}
        editingName={employeeName}
        setEditingValue={setEditingEmployee}
        setEditingName={setEmployeeName}
        onRemove={removeEmployee}
        onSaveEdit={saveEmployeeEdit}
        onAdd={addEmployee}
        onClose={() => setEmployeeModalOpen(false)}
        onComplete={() => {
          setEmployeeModalOpen(false);
          setEditingEmployee(null);
          setEmployeeName("");
        }}
      />
      <SupplierManagerModal
        open={supplierModalOpen}
        suppliers={suppliers}
        details={supplierDetails}
        canManage={canManageCostSuppliers}
        search={supplierManagerSearch}
        setSearch={setSupplierManagerSearch}
        pageSize={supplierManagerPageSize}
        entries={supplierManagerEntries}
        matches={supplierManagerMatches}
        currentPage={supplierManagerCurrentPage}
        pageCount={supplierManagerPageCount}
        setPage={setSupplierManagerPage}
        setPageSize={setSupplierManagerPageSize}
        editingSupplier={editingSupplier}
        setEditingSupplier={setEditingSupplier}
        name={supplierName}
        setName={setSupplierName}
        contact={supplierContact}
        setContact={setSupplierContact}
        phone={supplierPhone}
        setPhone={setSupplierPhone}
        onRemove={removeSupplier}
        onSaveEdit={saveSupplierEdit}
        onAdd={addSupplier}
        onClose={() => {
          setSupplierModalOpen(false);
          setEditingSupplier(null);
          setSupplierName("");
          setSupplierContact("");
          setSupplierPhone("");
        }}
        onComplete={() => {
          setSupplierModalOpen(false);
          setEditingSupplier(null);
          setSupplierName("");
          setSupplierContact("");
          setSupplierPhone("");
        }}
      />
      <CostTypeManagerModal
        open={costTypeModalOpen}
        items={costTypes}
        canManage={canManageCostTypes}
        editingValue={editingCostType}
        editingName={costTypeName}
        setEditingValue={setEditingCostType}
        setEditingName={setCostTypeName}
        onRemove={removeCostType}
        onSaveEdit={saveCostTypeEdit}
        onAdd={addCostType}
        onClose={() => setCostTypeModalOpen(false)}
        onComplete={() => {
          setCostTypeModalOpen(false);
          setEditingCostType(null);
          setCostTypeName("");
        }}
      />
      <RecordModal
        recordModal={recordModal}
        selected={selected}
        formRecord={formRecord}
        setFormRecord={setFormRecord}
        records={records}
        feeTypes={feeTypes}
        employees={employees}
        recordDateInput={recordDateInput}
        recordPaymentDateInput={recordPaymentDateInput}
        recordAttachmentInput={recordAttachmentInput}
        savedAttachments={savedAttachments}
        pendingAttachments={pendingAttachments}
        onAttachmentsChange={handleRecordAttachments}
        onRemoveSavedAttachment={removeSavedAttachment}
        onRemovePendingAttachment={removePendingAttachment}
        recordSaving={recordSaving}
        canCreateFee={canCreateFee}
        canEditFee={canEditFee}
        onClose={closeRecordModal}
        onSave={saveRecord}
      />
      <DailyExpenseTypeManagerModal
        open={dailyExpenseTypeManagerOpen}
        items={dailyExpenseTypes}
        editingValue={editingDailyExpenseType}
        editingName={dailyExpenseTypeName}
        setEditingValue={setEditingDailyExpenseType}
        setEditingName={setDailyExpenseTypeName}
        removeValue={removeDailyExpenseListValue}
        saveValue={saveDailyExpenseListValue}
        onClose={closeDailyExpenseTypeManager}
      />
      <ReimburserManagerModal
        open={reimburserManagerOpen}
        items={reimbursers}
        canManage={canManageActiveReimbursers}
        editingValue={editingReimburser}
        editingName={reimburserName}
        setEditingValue={setEditingReimburser}
        setEditingName={setReimburserName}
        removeValue={removeDailyExpenseListValue}
        saveValue={saveDailyExpenseListValue}
        onClose={closeReimburserManager}
      />
      <DailyExpenseModal
        dailyExpenseModal={dailyExpenseModal}
        formDailyExpense={formDailyExpense}
        setFormDailyExpense={setFormDailyExpense}
        dailyExpenseTypes={dailyExpenseTypes}
        reimbursers={reimbursers}
        dailyExpenseAttachmentInput={dailyExpenseAttachmentInput}
        savedDailyExpenseAttachments={savedDailyExpenseAttachments}
        pendingDailyExpenseAttachments={pendingDailyExpenseAttachments}
        onAttachmentsChange={handleDailyExpenseAttachments}
        onRemoveSavedAttachment={removeSavedDailyExpenseAttachment}
        onRemovePendingAttachment={removePendingDailyExpenseAttachment}
        dailyExpenseSaving={dailyExpenseSaving}
        onClose={closeDailyExpenseModal}
        onSave={saveDailyExpense}
      />
      <PaymentModal
        paymentModal={paymentModal}
        paymentSaveUnconfirmed={paymentSaveUnconfirmed}
        legacyPaymentPending={legacyPaymentPending}
        selected={selected}
        editingPaymentId={editingPaymentId}
        formPayment={formPayment}
        setFormPayment={setFormPayment}
        selectedRecords={selectedRecords}
        paidFor={paidFor}
        payments={payments}
        receiptAccounts={receiptAccounts}
        receiptSplits={receiptSplits}
        setReceiptSplits={setReceiptSplits}
        receiptAccountError={receiptAccountError}
        paymentError={paymentError}
        paymentSaving={paymentSaving}
        receiptRecoveryPending={receiptRecoveryPending}
        canEditPaymentRecord={canEditPaymentRecord}
        canCreatePayment={canCreatePayment}
        paymentAttachmentInput={paymentAttachmentInput}
        savedPaymentAttachments={savedPaymentAttachments}
        pendingPaymentAttachments={pendingPaymentAttachments}
        onAttachmentsChange={handlePaymentAttachments}
        onRemoveSavedAttachment={removeSavedPaymentAttachment}
        onRemovePendingAttachment={removePendingPaymentAttachment}
        onKeepServerSavedPayment={keepServerSavedPayment}
        onClose={closePaymentModal}
        onSave={savePayment}
      />
      {businessInvoiceSource && canAccess("invoiceLedgerView") && <BusinessInvoiceDetails key={JSON.stringify(businessInvoiceSource)} source={businessInvoiceSource} onClose={() => setBusinessInvoiceSource(null)} />}
      {paymentInvoiceSources && canAccess("invoiceLedgerView") && <PaymentInvoiceSourcePicker
        sources={paymentInvoiceSources}
        onClose={() => setPaymentInvoiceSources(null)}
        onSelect={(source) => {
          setPaymentInvoiceSources(null);
          setBusinessInvoiceSource(source);
        }}
      />}
      {directCostPaymentId && <UnpaidCostsPanel
        key={`direct-payment-${directCostPaymentId}`} modalOnly initialCostId={directCostPaymentId}
        onPaymentClose={() => setDirectCostPaymentId(null)} userId={session.id} costs={costs} clients={clients}
        canPay={canCreateCostPayment} canEditPayment={canEditCostPayment} canDeletePayment={canDeleteCostPayment}
        formatMoney={money} onOpenClient={() => {}}
        upload={async (file) => {
          if (!isSupportedAttachment(file)) throw new Error("不支持的附件类型");
          if (file.size > MAX_ATTACHMENT_SIZE) throw new Error("单个附件不能超过100 MB");
          return uploadAttachment(file);
        }}
        removeUpload={async (id) => { await apiFetch(`/api/uploads/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null); }}
        onPay={serverSync.payCosts}
      />}
      <CostEditModal
        costModal={costModal}
        selected={selected}
        formCost={formCost}
        setFormCost={setFormCost}
        selectedRecords={selectedRecords}
        suppliers={suppliers}
        reimbursers={reimbursers}
        costTypes={costTypes}
        receiptAccounts={receiptAccounts}
        costAccountId={costAccountId}
        setCostAccountId={setCostAccountId}
        receiptAccountError={receiptAccountError}
        costAttachmentInput={costAttachmentInput}
        savedCostAttachments={savedCostAttachments}
        pendingCostAttachments={pendingCostAttachments}
        handleCostAttachments={handleCostAttachments}
        removeSavedCostAttachment={removeSavedCostAttachment}
        removePendingCostAttachment={removePendingCostAttachment}
        canCreateCostPayment={canCreateCostPayment}
        setDirectCostPaymentId={setDirectCostPaymentId}
        closeCostModal={closeCostModal}
        costSaving={costSaving}
        costSaveRequest={costSaveRequest}
        saveCost={saveCost}
        rejectedCostPayment={rejectedCostPayment}
        canEditCostPayment={canEditCostPayment}
        canCreateCost={canCreateCost}
        canEditCost={canEditCost}
      />
      <CustomerInfoEditor
        open={customerInfoModal}
        editingCustomerInfoId={editingCustomerInfoId}
        selected={selected}
        formCustomerInfo={formCustomerInfo}
        setFormCustomerInfo={setFormCustomerInfo}
        closeCustomerInfoModal={closeCustomerInfoModal}
        saveCustomerInfo={saveCustomerInfo}
        canEditInfoRecord={canEditInfoRecord}
        canCreateInfo={canCreateInfo}
        infoAttachmentInput={infoAttachmentInput}
        infoAttachments={infoAttachments}
        setInfoAttachments={setInfoAttachments}
        infoPendingAttachments={infoPendingAttachments}
        setInfoPendingAttachments={setInfoPendingAttachments}
        infoUploadIds={infoUploadIds}
        infoPendingIds={infoPendingIds}
        handleInfoAttachments={handleInfoAttachments}
      />
      <PermissionGroupModal
        open={permissionGroupModal}
        groups={permissionGroupCards}
        rolesCollapsed={permissionRolesCollapsed}
        onToggleRolesCollapsed={() => setPermissionRolesCollapsed((current: boolean) => !current)}
        checksCollapsed={permissionChecksCollapsed}
        onToggleChecksCollapsed={() => setPermissionChecksCollapsed((current: boolean) => !current)}
        groupName={permissionGroupName}
        onGroupNameChange={setPermissionGroupName}
        editingGroupId={editingPermissionGroupId}
        permissions={permissionGroupPermissions}
        feeSubPermissions={feeSubPermissions}
        paymentSubPermissions={paymentSubPermissions}
        costSubPermissions={costSubPermissions}
        infoSubPermissions={infoSubPermissions}
        companyExpenseSubPermissions={companyExpenseSubPermissions}
        companyInfoSubPermissions={companyInfoSubPermissions}
        dailyExpenseSubPermissions={dailyExpenseSubPermissions}
        options={allPermissions}
        onPermissionChange={setPermissionEnabled}
        onOpenEdit={openPermissionGroupEdit}
        onRemoveGroup={removePermissionGroup}
        onAddGroup={addPermissionGroup}
        onSaveGroupEdit={savePermissionGroupEdit}
        onComplete={completePermissionGroupModal}
        onClose={() => {
          setPermissionGroupModal(false);
          setEditingPermissionGroupId(null);
        }}
      />
      <PermissionSaveConfirmModal
        open={permissionSaveConfirmOpen}
        onClose={() => setPermissionSaveConfirmOpen(false)}
        onConfirm={confirmPermissionGroupSave}
      />
      <UserModal
        open={Boolean(userModal)}
        isNew={userModal === "new"}
        form={formUser}
        onChange={setFormUser}
        roleOptions={permissionGroups}
        mustChangeOnFirstLogin={mustChangeOnFirstLogin}
        onMustChangeChange={setMustChangeOnFirstLogin}
        onSave={saveUser}
        onClose={() => setUserModal(null)}
      />
      <PasswordModal
        open={passwordModal && Boolean(session)}
        mustChangePassword={Boolean(session?.mustChangePassword)}
        newPassword={newPassword}
        onNewPasswordChange={setNewPassword}
        confirmPassword={confirmPassword}
        onConfirmPasswordChange={setConfirmPassword}
        onSave={saveOwnPassword}
        onClose={() => setPasswordModal(false)}
      />
    </>
  );
}
