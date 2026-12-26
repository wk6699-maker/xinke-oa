import type { PageAssemblyContext } from "./PageViewContext";
import { ClientManagementPage, FeeDetailPage, RecentClientsPanel, CustomerDetailHeader, ClientListToolbar } from "../ModulePages";
import { RegionManagerModal } from "../RegionManagerModal";
import CustomerFeeTab from "../CustomerFeeTab";
import CustomerPaymentTab from "../CustomerPaymentTab";
import CustomerCostTab from "../CustomerCostTab";
import CustomerInfoTab from "../CustomerInfoTab";
import type { PaymentItem, RecordItem } from "../../types/domain";

export function ClientsView({ ctx }: { ctx: PageAssemblyContext }) {
  return (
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
              startDescending={ctx.feeStartDescending}
              onToggleStartSort={() => ctx.setFeeStartDescending((current: boolean) => !current)}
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
              startDescending={ctx.costStartDescending}
              onToggleStartSort={() => ctx.setCostStartDescending((current: boolean) => !current)}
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
  );
}
