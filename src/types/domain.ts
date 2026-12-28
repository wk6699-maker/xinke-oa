/**
 * 领域核心类型：客户、费用单据、回款、成本、日常支出、权限、操作日志与本地存储数据结构。
 */
export type CustomerRefundPermission = typeof import('./financialPermissions').supplierFinancialPermissions[number]['key'] | 'customerRefunds' | 'customerRefundCreate' | 'customerRefundEdit' | 'customerRefundDelete';
export type PayrollPermission = import('./payroll').PayrollPermission;
export type FundsPermission = typeof import('./funds').fundsPermissions[number]['key'] | import('../../shared/funds-permissions.mjs').FundsSectionPermission | 'fundsSectionPermissions' | `fundsAccount:${string}:${import('./funds').FundsRight}`;
export type Role = string;
export type RegionLevel = "province" | "city" | "district";
export type RegionCatalog = Record<string, Record<string, string[]>>;
export type ClientGroup = { id: string; name: string };
export type ClientSubgroup = { id: string; groupId: string; name: string };
export type Client = {
  id: string; name: string; company: string; phone: string; email: string;
  startDate: string; endDate: string; createdAt: string;
  province?: string; city?: string; district?: string; customerTypeId?: string;
  groupId: string; subgroupId?: string;
};
export type Attachment = { id: string; name: string; mime: string; size: number; url: string };
export type PendingAttachment = { id: string; name: string; size: number; file: File; previewUrl: string; progress: number; status: "uploading" | "error"; error?: string; uploadedId?: string };
type RecordOperator = { recordNumber?: string; operatorId?: string; operatorName?: string; operatorUpdatedAt?: string };
type InventorySource = RecordOperator & { inventoryInvoiceRequired?: boolean; sourceId?: string; sourceLineId?: string; sourceVersion?: number; invoiceSourceVersion?: number; invoiceSupplierId?: string; invoiceRequirement?: { status: 'unknown' | 'required' | 'notRequired'; invoiceType?: string | null } };
export type CustomerReturnRecord = { id: string; date: string; confirmedAt?: string; amount: number; refundAmount?: number; reducesFee: boolean; note: string; operatorId?: string; operatorName?: string };
export type RecordItem = InventorySource & { customerReturns?: CustomerReturnRecord[]; id: string; docId: string; clientId: string; start: string; end: string; recordDate: string; fee: number; originalFee?: number; reversed?: boolean; paid: number; paymentDate: string; method: string; feeType: string; employee?: string; projectName?: string; note: string; attachments?: Attachment[] };
export type ReceiptReview = { status: 'pending' | 'rejected' | 'verified'; version: number; accountId: string; rejectionReason: string };
export type PaymentItem = InventorySource & { fundsAccountId?: string; receiptReview?: ReceiptReview; id: string; docId: string; clientId: string; paymentDate: string; expectedPaymentDate?: string; method: string; amount: number; inventoryRefund?: boolean; note: string; attachments?: Attachment[] };
export type CostPaymentRecord = { fundsAccountId?: string; paymentReview?: ReceiptReview; accountName?: string; method?: string; recordNumber?: string; id: string; costIds: string[]; supplier: string; amount: number; totalAmount: number; paymentDate: string; createdAt: string; updatedAt?: string; operatorId: string; operatorName: string; attachments: Attachment[] };
export type CostItem = InventorySource & { id: string; docId: string; clientId: string; supplier?: string; reimburser?: string; costType?: string; feeTypes?: string[]; amount: number; paymentStatus?: "paid" | "unpaid"; paymentRecords?: CostPaymentRecord[]; note: string; createdAt: string; attachments?: Attachment[] };
export type CompanyInfoEntry = RecordOperator & { id: string; name: string; username: string; password: string; url: string; note: string };
export type DailyExpense = RecordOperator & { id: string; docId: string; recordDate: string; expenseType: string; reimburser: string; amount: number; note: string; accountId?: string; method?: string; attachments?: Attachment[]; paymentRecords?: (RecordOperator & { id: string; amount: number; date: string; method: string; accountId?: string; accountName?: string; fundsSubmitted?: boolean; status?: 'pending' | 'rejected'; rejectionReason?: string; note: string; attachments: Attachment[] })[] };
export type CustomerInfo = RecordOperator & { id: string; clientId: string; name: string; note: string; attachments?: Attachment[] };
export type EmailFrequency = "daily" | "weekly" | "monthly";
export type EmailSchedule = { enabled: boolean; frequency: EmailFrequency; sendTime: string; weekDay?: number; monthDay?: number; recipients: string[]; lastSentAt?: string; lastAutoSentAt?: string; lastTestAt?: string; lastError?: string };
export type EmailServiceStatus = { configured: boolean; from: string | null };
export type AuditAction = "create" | "update" | "delete" | "security" | "send";
export type AuditLog = { id: string; userId: string; username: string; action: AuditAction; entity: string; entityId?: string; summary: string; createdAt: string };
export type SupplierDetails = Record<string, { contact: string; phone: string }>;
export type Borrower = { id: string; name: string; phone: string; cardNumber: string; status: "启用" | "停用"; version: number; createdAt: string; updatedAt: string };export type PermissionKey = FundsPermission | PayrollPermission | 'dailyExpensePay' | 'inventoryScopedPermissions' | CustomerRefundPermission | import('./inventory').InventoryPermission | "financial" | "financialSupplierAccounting" | "financialCustomerReminders" | "clientDetailManagement" | "costPaymentStatistics" | "costPaymentCreate" | "costPaymentEdit" | "costPaymentDelete" | "dashboard" | "clients" | "clientGroups" | "clientProvince" | "clientCity" | "clientDistrict" | "clientCreate" | "clientEdit" | "clientDelete" | "clientProfitAnalysis" | "recentClients" | "fee" | "employees" | "feeTypes" | "feeCreate" | "feeEdit" | "feePayment" | "feeDelete" | "payment" | "paymentCreate" | "paymentEdit" | "paymentDelete" | "cost" | "costTypes" | "costReimbursers" | "costSuppliers" | "costCreate" | "costEdit" | "costDelete" | "info" | "infoCreate" | "infoEdit" | "infoDelete" | "companyExpenses" | "dailyExpenses" | "companyInfo" | "companyInfoCreate" | "companyInfoEdit" | "companyInfoDelete" | "companyInfoViewPassword" | "dailyExpenseTypes" | "dailyExpenseReimbursers" | "dailyExpenseCreate" | "dailyExpenseEdit" | "dailyExpenseDelete" | "borrowingView" | "borrowingEdit" | "borrowingDelete" | "users";
export type PermissionGroup = { id: string; name: string; permissions: PermissionKey[] };
export type User = { id: string; name: string; username: string; email: string; phone: string; password?: string; mustChangePassword?: boolean; role: Role; status: "正常" | "停用"; permissionGroupId?: string };
export type StoredData = { deletedClientIds?: string[]; clients: Client[]; clientGroups: ClientGroup[]; clientSubgroups: ClientSubgroup[]; records: RecordItem[]; payments: PaymentItem[]; costs: CostItem[]; dailyExpenses: DailyExpense[]; companyInfoEntries: CompanyInfoEntry[]; customerInfos: CustomerInfo[]; permissionGroups: PermissionGroup[]; feeTypes: string[]; employees: string[]; costTypes: string[]; dailyExpenseTypes: string[]; reimbursers: string[]; suppliers: string[]; supplierDetails: SupplierDetails; emailSchedule: EmailSchedule; auditLogs: AuditLog[]; users: User[]; regionCatalog: RegionCatalog };
