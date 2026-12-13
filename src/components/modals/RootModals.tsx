import type { PageAssemblyContext } from "../pages/PageViewContext";
import ClientFormModal from "../ClientFormModal";
import ClientTypeManagerModal from "../ClientTypeManagerModal";
import FeeTypeManagerModal from "../FeeTypeManagerModal";
import EmployeeManagerModal from "../EmployeeManagerModal";
import SupplierManagerModal from "../SupplierManagerModal";
import CostTypeManagerModal from "../CostTypeManagerModal";
import RecordModal from "../RecordModal";
import DailyExpenseTypeManagerModal from "../DailyExpenseTypeManagerModal";
import ReimburserManagerModal from "../ReimburserManagerModal";
import DailyExpenseModal from "../DailyExpenseModal";
import PaymentModal from "../PaymentModal";
import CompanyInfoEditModal from "../CompanyInfoEditModal";
import { BusinessInvoiceDetails } from "../BusinessInvoiceDetails";
import { UnpaidCostsPanel } from "../UnpaidCostsPanel";
import { CostEditModal } from "./CostEditModal";
import { CustomerInfoEditor } from "./CustomerInfoEditor";
import { PaymentInvoiceSourcePicker } from "./PaymentInvoiceSourcePicker";
import PermissionGroupModal from "../PermissionGroupModal";
import PermissionSaveConfirmModal from "../PermissionSaveConfirmModal";
import UserModal from "../UserModal";
import PasswordModal from "../PasswordModal";
import { isSupportedAttachment, MAX_ATTACHMENT_SIZE, uploadAttachment } from "../../services/attachments";

export function RootModals({ ctx }: { ctx: PageAssemblyContext }) {
  const session = ctx.session;
  return (
    <>
      <ClientFormModal
        clientModal={ctx.clientModal}
        setClientModal={ctx.setClientModal}
        formClient={ctx.formClient}
        setFormClient={ctx.setFormClient}
        regionCatalog={ctx.regionCatalog}
        clients={ctx.clients}
        clientGroups={ctx.clientGroups}
        inventoryClientClosed={ctx.inventoryClientClosed}
        inventoryClientCreated={ctx.inventoryClientCreated}
        onSave={ctx.saveClient}
      />
      <ClientTypeManagerModal
        open={ctx.groupModalOpen}
        groups={ctx.clientGroups}
        canManage={ctx.canManageClientGroups}
        editingId={ctx.editingGroupId}
        name={ctx.groupName}
        setEditingId={ctx.setEditingGroupId}
        setName={ctx.setGroupName}
        onRemove={ctx.removeGroup}
        onSaveEdit={ctx.saveGroupEdit}
        onAdd={ctx.addGroup}
        onClose={() => {
          ctx.setGroupModalOpen(false);
          ctx.setEditingGroupId(null);
          ctx.setGroupName("");
        }}
        onComplete={() => {
          ctx.setGroupModalOpen(false);
          ctx.setEditingGroupId(null);
          ctx.setGroupName("");
          ctx.notify("客户类型已保存");
        }}
      />
      <FeeTypeManagerModal
        open={ctx.feeTypeModalOpen}
        items={ctx.feeTypes}
        canManage={ctx.canManageFeeTypes}
        editingValue={ctx.editingFeeType}
        editingName={ctx.feeTypeName}
        setEditingValue={ctx.setEditingFeeType}
        setEditingName={ctx.setFeeTypeName}
        onRemove={ctx.removeFeeType}
        onSaveEdit={ctx.saveFeeTypeEdit}
        onAdd={ctx.addFeeType}
        onClose={() => ctx.setFeeTypeModalOpen(false)}
        onComplete={() => {
          ctx.setFeeTypeModalOpen(false);
          ctx.setEditingFeeType(null);
          ctx.setFeeTypeName("");
        }}
      />
      <EmployeeManagerModal
        open={ctx.employeeModalOpen}
        items={ctx.employees}
        canManage={ctx.canManageEmployees}
        editingValue={ctx.editingEmployee}
        editingName={ctx.employeeName}
        setEditingValue={ctx.setEditingEmployee}
        setEditingName={ctx.setEmployeeName}
        onRemove={ctx.removeEmployee}
        onSaveEdit={ctx.saveEmployeeEdit}
        onAdd={ctx.addEmployee}
        onClose={() => ctx.setEmployeeModalOpen(false)}
        onComplete={() => {
          ctx.setEmployeeModalOpen(false);
          ctx.setEditingEmployee(null);
          ctx.setEmployeeName("");
        }}
      />
      <SupplierManagerModal
        open={ctx.supplierModalOpen}
        suppliers={ctx.suppliers}
        details={ctx.supplierDetails}
        canManage={ctx.canManageCostSuppliers}
        search={ctx.supplierManagerSearch}
        setSearch={ctx.setSupplierManagerSearch}
        pageSize={ctx.supplierManagerPageSize}
        entries={ctx.supplierManagerEntries}
        matches={ctx.supplierManagerMatches}
        currentPage={ctx.supplierManagerCurrentPage}
        pageCount={ctx.supplierManagerPageCount}
        setPage={ctx.setSupplierManagerPage}
        setPageSize={ctx.setSupplierManagerPageSize}
        editingSupplier={ctx.editingSupplier}
        setEditingSupplier={ctx.setEditingSupplier}
        name={ctx.supplierName}
        setName={ctx.setSupplierName}
        contact={ctx.supplierContact}
        setContact={ctx.setSupplierContact}
        phone={ctx.supplierPhone}
        setPhone={ctx.setSupplierPhone}
        onRemove={ctx.removeSupplier}
        onSaveEdit={ctx.saveSupplierEdit}
        onAdd={ctx.addSupplier}
        onClose={() => {
          ctx.setSupplierModalOpen(false);
          ctx.setEditingSupplier(null);
          ctx.setSupplierName("");
          ctx.setSupplierContact("");
          ctx.setSupplierPhone("");
        }}
        onComplete={() => {
          ctx.setSupplierModalOpen(false);
          ctx.setEditingSupplier(null);
          ctx.setSupplierName("");
          ctx.setSupplierContact("");
          ctx.setSupplierPhone("");
        }}
      />
      <CostTypeManagerModal
        open={ctx.costTypeModalOpen}
        items={ctx.costTypes}
        canManage={ctx.canManageCostTypes}
        editingValue={ctx.editingCostType}
        editingName={ctx.costTypeName}
        setEditingValue={ctx.setEditingCostType}
        setEditingName={ctx.setCostTypeName}
        onRemove={ctx.removeCostType}
        onSaveEdit={ctx.saveCostTypeEdit}
        onAdd={ctx.addCostType}
        onClose={() => ctx.setCostTypeModalOpen(false)}
        onComplete={() => {
          ctx.setCostTypeModalOpen(false);
          ctx.setEditingCostType(null);
          ctx.setCostTypeName("");
        }}
      />
      {ctx.recordModal && (
        <RecordModal
          key={ctx.recordModal === "new" ? "new" : String(ctx.recordModal.docId)}
          recordModal={ctx.recordModal}
          selected={ctx.selected}
          initialDraft={ctx.recordDraftSeed}
          records={ctx.records}
          feeTypes={ctx.feeTypes}
          employees={ctx.employees}
          recordDateInput={ctx.recordDateInput}
          recordPaymentDateInput={ctx.recordPaymentDateInput}
          recordAttachmentInput={ctx.recordAttachmentInput}
          savedAttachments={ctx.savedAttachments}
          pendingAttachments={ctx.pendingAttachments}
          onAttachmentsChange={ctx.handleRecordAttachments}
          onRemoveSavedAttachment={ctx.removeSavedAttachment}
          onRemovePendingAttachment={ctx.removePendingAttachment}
          recordSaving={ctx.recordSaving}
          canCreateFee={ctx.canCreateFee}
          canEditFee={ctx.canEditFee}
          onClose={ctx.closeRecordModal}
          onSubmit={ctx.commitRecordDraft}
        />
      )}
      <DailyExpenseTypeManagerModal
        open={ctx.dailyExpenseTypeManagerOpen}
        items={ctx.dailyExpenseTypes}
        editingValue={ctx.editingDailyExpenseType}
        editingName={ctx.dailyExpenseTypeName}
        setEditingValue={ctx.setEditingDailyExpenseType}
        setEditingName={ctx.setDailyExpenseTypeName}
        removeValue={ctx.removeDailyExpenseListValue}
        saveValue={ctx.saveDailyExpenseListValue}
        onClose={ctx.closeDailyExpenseTypeManager}
      />
      <ReimburserManagerModal
        open={ctx.reimburserManagerOpen}
        items={ctx.reimbursers}
        canManage={ctx.canManageActiveReimbursers}
        editingValue={ctx.editingReimburser}
        editingName={ctx.reimburserName}
        setEditingValue={ctx.setEditingReimburser}
        setEditingName={ctx.setReimburserName}
        removeValue={ctx.removeDailyExpenseListValue}
        saveValue={ctx.saveDailyExpenseListValue}
        onClose={ctx.closeReimburserManager}
      />
      <DailyExpenseModal
        dailyExpenseModal={ctx.dailyExpenseModal}
        formDailyExpense={ctx.formDailyExpense}
        setFormDailyExpense={ctx.setFormDailyExpense}
        dailyExpenseTypes={ctx.dailyExpenseTypes}
        reimbursers={ctx.reimbursers}
        dailyExpenseAttachmentInput={ctx.dailyExpenseAttachmentInput}
        savedDailyExpenseAttachments={ctx.savedDailyExpenseAttachments}
        pendingDailyExpenseAttachments={ctx.pendingDailyExpenseAttachments}
        onAttachmentsChange={ctx.handleDailyExpenseAttachments}
        onRemoveSavedAttachment={ctx.removeSavedDailyExpenseAttachment}
        onRemovePendingAttachment={ctx.removePendingDailyExpenseAttachment}
        dailyExpenseSaving={ctx.dailyExpenseSaving}
        canPay={ctx.canAccess("dailyExpensePay") && session.role !== "查看者"}
        onClose={ctx.closeDailyExpenseModal}
        onSave={ctx.saveDailyExpense}
      />
      <PaymentModal
        paymentModal={ctx.paymentModal}
        paymentSaveUnconfirmed={ctx.paymentSaveUnconfirmed}
        legacyPaymentPending={ctx.legacyPaymentPending}
        selected={ctx.selected}
        editingPaymentId={ctx.editingPaymentId}
        formPayment={ctx.formPayment}
        setFormPayment={ctx.setFormPayment}
        selectedRecords={ctx.selectedRecords}
        paidFor={ctx.paidFor}
        payments={ctx.payments}
        receiptAccounts={ctx.receiptAccounts}
        receiptSplits={ctx.receiptSplits}
        setReceiptSplits={ctx.setReceiptSplits}
        receiptAccountError={ctx.receiptAccountError}
        paymentError={ctx.paymentError}
        paymentSaving={ctx.paymentSaving}
        receiptRecoveryPending={ctx.receiptRecoveryPending}
        canEditPaymentRecord={ctx.canEditPaymentRecord}
        canCreatePayment={ctx.canCreatePayment}
        paymentAttachmentInput={ctx.paymentAttachmentInput}
        savedPaymentAttachments={ctx.savedPaymentAttachments}
        pendingPaymentAttachments={ctx.pendingPaymentAttachments}
        onAttachmentsChange={ctx.handlePaymentAttachments}
        onRemoveSavedAttachment={ctx.removeSavedPaymentAttachment}
        onRemovePendingAttachment={ctx.removePendingPaymentAttachment}
        onKeepServerSavedPayment={ctx.keepServerSavedPayment}
        onClose={ctx.closePaymentModal}
        onSave={ctx.savePayment}
      />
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
      {ctx.businessInvoiceSource && ctx.canAccess("invoiceLedgerView") && <BusinessInvoiceDetails key={JSON.stringify(ctx.businessInvoiceSource)} source={ctx.businessInvoiceSource} onClose={() => ctx.setBusinessInvoiceSource(null)} />}
      {ctx.paymentInvoiceSources && ctx.canAccess("invoiceLedgerView") && <PaymentInvoiceSourcePicker
        sources={ctx.paymentInvoiceSources}
        onClose={() => ctx.setPaymentInvoiceSources(null)}
        onSelect={(source) => {
          ctx.setPaymentInvoiceSources(null);
          ctx.setBusinessInvoiceSource(source);
        }}
      />}
      {ctx.directCostPaymentId && <UnpaidCostsPanel
        key={`direct-payment-${ctx.directCostPaymentId}`} modalOnly initialCostId={ctx.directCostPaymentId}
        onPaymentClose={() => ctx.setDirectCostPaymentId(null)} userId={session.id} costs={ctx.costs} clients={ctx.clients}
        canPay={ctx.canCreateCostPayment} canEditPayment={ctx.canEditCostPayment} canDeletePayment={ctx.canDeleteCostPayment}
        formatMoney={ctx.money} onOpenClient={() => {}}
        upload={async (file) => {
          if (!isSupportedAttachment(file)) throw new Error("不支持的附件类型");
          if (file.size > MAX_ATTACHMENT_SIZE) throw new Error("单个附件不能超过100 MB");
          return uploadAttachment(file);
        }}
        removeUpload={async (id) => { await ctx.apiFetch(`/api/uploads/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null); }}
        onPay={ctx.serverSync.payCosts}
      />}
      <CostEditModal
        costModal={ctx.costModal}
        selected={ctx.selected}
        formCost={ctx.formCost}
        setFormCost={ctx.setFormCost}
        selectedRecords={ctx.selectedRecords}
        suppliers={ctx.suppliers}
        reimbursers={ctx.reimbursers}
        costTypes={ctx.costTypes}
        receiptAccounts={ctx.receiptAccounts}
        costAccountId={ctx.costAccountId}
        setCostAccountId={ctx.setCostAccountId}
        receiptAccountError={ctx.receiptAccountError}
        costAttachmentInput={ctx.costAttachmentInput}
        savedCostAttachments={ctx.savedCostAttachments}
        pendingCostAttachments={ctx.pendingCostAttachments}
        handleCostAttachments={ctx.handleCostAttachments}
        removeSavedCostAttachment={ctx.removeSavedCostAttachment}
        removePendingCostAttachment={ctx.removePendingCostAttachment}
        canCreateCostPayment={ctx.canCreateCostPayment}
        setDirectCostPaymentId={ctx.setDirectCostPaymentId}
        closeCostModal={ctx.closeCostModal}
        costSaving={ctx.costSaving}
        costSaveRequest={ctx.costSaveRequest}
        saveCost={ctx.saveCost}
        rejectedCostPayment={ctx.rejectedCostPayment}
        canEditCostPayment={ctx.canEditCostPayment}
        canCreateCost={ctx.canCreateCost}
        canEditCost={ctx.canEditCost}
      />
      <CustomerInfoEditor
        open={ctx.customerInfoModal}
        editingCustomerInfoId={ctx.editingCustomerInfoId}
        selected={ctx.selected}
        formCustomerInfo={ctx.formCustomerInfo}
        setFormCustomerInfo={ctx.setFormCustomerInfo}
        closeCustomerInfoModal={ctx.closeCustomerInfoModal}
        saveCustomerInfo={ctx.saveCustomerInfo}
        canEditInfoRecord={ctx.canEditInfoRecord}
        canCreateInfo={ctx.canCreateInfo}
        infoAttachmentInput={ctx.infoAttachmentInput}
        infoAttachments={ctx.infoAttachments}
        setInfoAttachments={ctx.setInfoAttachments}
        infoPendingAttachments={ctx.infoPendingAttachments}
        setInfoPendingAttachments={ctx.setInfoPendingAttachments}
        infoUploadIds={ctx.infoUploadIds}
        infoPendingIds={ctx.infoPendingIds}
        handleInfoAttachments={ctx.handleInfoAttachments}
      />
      <PermissionGroupModal
        open={ctx.permissionGroupModal}
        groups={ctx.permissionGroupCards}
        rolesCollapsed={ctx.permissionRolesCollapsed}
        onToggleRolesCollapsed={() => ctx.setPermissionRolesCollapsed((current: boolean) => !current)}
        checksCollapsed={ctx.permissionChecksCollapsed}
        onToggleChecksCollapsed={() => ctx.setPermissionChecksCollapsed((current: boolean) => !current)}
        groupName={ctx.permissionGroupName}
        onGroupNameChange={ctx.setPermissionGroupName}
        editingGroupId={ctx.editingPermissionGroupId}
        permissions={ctx.permissionGroupPermissions}
        feeSubPermissions={ctx.feeSubPermissions}
        paymentSubPermissions={ctx.paymentSubPermissions}
        costSubPermissions={ctx.costSubPermissions}
        infoSubPermissions={ctx.infoSubPermissions}
        companyExpenseSubPermissions={ctx.companyExpenseSubPermissions}
        companyInfoSubPermissions={ctx.companyInfoSubPermissions}
        dailyExpenseSubPermissions={ctx.dailyExpenseSubPermissions}
        options={ctx.allPermissions}
        onPermissionChange={ctx.setPermissionEnabled}
        onOpenEdit={ctx.openPermissionGroupEdit}
        onRemoveGroup={ctx.removePermissionGroup}
        onAddGroup={ctx.addPermissionGroup}
        onSaveGroupEdit={ctx.savePermissionGroupEdit}
        onComplete={ctx.completePermissionGroupModal}
        onClose={() => {
          ctx.setPermissionGroupModal(false);
          ctx.setEditingPermissionGroupId(null);
        }}
      />
      <PermissionSaveConfirmModal
        open={ctx.permissionSaveConfirmOpen}
        onClose={() => ctx.setPermissionSaveConfirmOpen(false)}
        onConfirm={ctx.confirmPermissionGroupSave}
      />
      <UserModal
        open={Boolean(ctx.userModal)}
        isNew={ctx.userModal === "new"}
        form={ctx.formUser}
        onChange={ctx.setFormUser}
        roleOptions={ctx.permissionGroups}
        mustChangeOnFirstLogin={ctx.mustChangeOnFirstLogin}
        onMustChangeChange={ctx.setMustChangeOnFirstLogin}
        onSave={ctx.saveUser}
        onClose={() => ctx.setUserModal(null)}
      />
      <PasswordModal
        open={ctx.passwordModal && Boolean(session)}
        mustChangePassword={Boolean(session?.mustChangePassword)}
        newPassword={ctx.newPassword}
        onNewPasswordChange={ctx.setNewPassword}
        confirmPassword={ctx.confirmPassword}
        onConfirmPasswordChange={ctx.setConfirmPassword}
        onSave={ctx.saveOwnPassword}
        onClose={() => ctx.setPasswordModal(false)}
      />
    </>
  );
}
