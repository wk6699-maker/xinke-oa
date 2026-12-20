/**
 * 进销存领域类型与权限：商品、库存单据、发票登记、结算与库存权限清单。
 */
import { scopedInventoryPermissions } from '../../shared/inventory-permissions.mjs';
import type { InvoiceModel, InvoiceMaster, InvoiceAllocation } from '../../shared/invoice-model.mjs';
import type { CostItem } from './domain';
export { inventoryPermissionHierarchy } from '../../shared/inventory-permissions.mjs';

export const inventoryPermissions = [
  { key: 'inventory', label: '进销存管理' }, { key: 'inventoryCost', label: '成本价格查看' },
  { key: 'inventorySalePrice', label: '销售价格查看' }, { key: 'inventorySaleEdit', label: '销售价格修改' },
  { key: 'inventoryProducts', label: '商品维护' }, { key: 'inventoryDrafts', label: '草稿维护' },
  { key: 'inventoryProductDelete', label: '删除商品' }, { key: 'inventorySupplierDelete', label: '删除供应商' },
  { key: 'inventoryReceive', label: '入库确认' }, { key: 'inventoryDispatch', label: '出库确认' },
  { key: 'inventoryCustomerReturns', label: '客户退货管理' }, { key: 'inventorySupplierReturns', label: '供应商退货管理' },
  { key: 'inventoryReturns', label: '退货确认' }, { key: 'inventoryOpening', label: '期初库存' },
  { key: 'inventoryCount', label: '盘点' }, { key: 'inventoryRefund', label: '退款登记' },
  { key: 'inventoryReverse', label: '撤销单据' }, { key: 'inventoryDocumentDelete', label: '删除单据' }, { key: 'inventoryExport', label: '导出' },
  { key: 'inventoryDisposition', label: '维修报废' },
  ...scopedInventoryPermissions.filter(item => !['inventoryProducts', 'inventoryProductDelete', 'inventorySupplierDelete', 'inventoryCost', 'inventorySalePrice', 'inventorySaleEdit', 'inventoryExport'].includes(item.key)),
] as const;
export type InventoryPermission = typeof inventoryPermissions[number]['key'];
export type Product = { createdBy?: string; updatedBy?: string; updatedAt?: string; id: string; code: string; name: string; unit: string; precision: number; category: string; specification: string; purchasePrice?: number; salePrice?: number; wholesalePrice?: number; serialized: boolean; enabled: boolean; warning: number; version: number };
export type ProductCategory = { id: string; name: string; version: number };
export type InventorySourceAllocation = { sourceId: string; qty: number; value?: number; deviceId?: string };
export type InventorySourceLot = { id: string; productId: string; documentId?: string; date?: string; supplierId?: string; legacy: boolean; quantity: number; sellable: number; pending: number; value?: number };
export type InventoryLine = { paymentAccountName?: string; purchaseSources?: { sourceId: string; quantity: number | string }[]; sourceAllocations?: InventorySourceAllocation[]; recordNumber?: string; id?: string; invoiceStatus?: 'vat1General' | 'vat1Special' | 'vat3General' | 'vat3Special' | 'vat6Special' | 'vat9Special' | 'vat13Special' | 'unknown' | 'included' | 'excluded' | 'required' | 'notRequired'; requestedRefundAmount?: number | string; expectedPaymentDate?: string; supplierPaymentStatus?: 'paid' | 'onAccount'; paymentStatus?: 'paid' | 'unpaid'; paymentMethod?: string; paymentAccountId?: string; receiptReviewVersion?: number; productId: string; productName?: string; quantity: number | string; unitPrice?: number | string; cost?: number; amount?: number; deviceIds: string[]; serials: { serial: string; mac: string }[]; sellable?: string; pending?: string; countedSellable?: number; countedPending?: number };
export type InventoryAttachment = { id: string; name: string; url: string };
export type InvoiceEntryVersion = { version?: number; updatedBy?: string; updatedAt?: string };
export type InvoiceEntry = { registryInvoiceId?: string; sourceType?: 'purchaseLine' | 'dispatchLine' | 'fee' | 'cost'; sourceId?: string; lineId?: string; supplierId?: string; issuingCompany?: string; standalone?: boolean; invoiceType?: string; partyName?: string; productName?: string; id: string; documentId: string; productId: string; kind: 'purchase' | 'dispatch'; clientId?: string; feeDocId?: string; quantity?: number; amount: number; date: string; number: string; note: string; attachments: InventoryAttachment[]; createdBy: string; createdAt: string; voidedAt?: string; voidedBy?: string; voidReason?: string };
export type SupplierOffset = { id: string; purchaseId: string; returnId: string; amount: number; date: string; createdBy: string; createdAt: string };
export type SupplierPayment = { id: string; amount: number; date: string; method: string; note: string; attachments?: InventoryAttachment[]; createdBy: string; createdAt: string; updatedBy?: string; updatedAt?: string; accountId?: string; fundsAccountId?: string; sourceLineId?: string; fundsSubmission?: unknown };

export type InventoryDocument = { sourceCosting?: boolean; recordNumber?: string; supplierOffsets?: SupplierOffset[]; refundAmount?: number; refunded?: number; refundable?: number; refundStatus?: 'none' | 'pending' | 'partial' | 'refunded'; expectedPaymentDate?: string; createdBy?: string; confirmedBy?: string; updatedBy?: string; updatedAt?: string; id: string; kind: string; date: string; status: string; version: number; lines: InventoryLine[]; supplierId?: string; supplierName?: string; clientId?: string; feeDocId?: string; sourceId?: string; sourceVersion?: number; mode?: string; employee: string; note: string; supplierPaymentStatus?: 'paid' | 'onAccount'; supplierPaymentNote?: string; supplierPaidAmount?: number; supplierPayments?: SupplierPayment[]; freight?: number; bucket?: string; receivable?: number; received?: number; attachments?: InventoryAttachment[] };
/** 供应商费用单据：手工成本（无来源单据）在供应商采购结算里的行数据，kind 用于脱敏时的上下文判断。 */
export type SupplierExpense = Pick<CostItem, 'id' | 'clientId' | 'supplier' | 'reimburser' | 'costType' | 'amount' | 'paymentStatus' | 'paymentRecords' | 'note' | 'createdAt' | 'attachments' | 'recordNumber'> & { kind: 'supplierExpense' };
export type InventoryData = {
  supplierExpenses?: SupplierExpense[];
  sourceLots?: InventorySourceLot[];
  invoiceBusinessLinks?: { sourceType: 'fee' | 'cost'; sourceId: string; documentId: string; message?: string; sources: { sourceType: 'dispatchLine' | 'purchaseLine'; sourceId: string; documentId: string; label: string }[] }[];
  invoiceManualSources?: { clientId?: string; recordNumber?: string; sourceType: 'fee' | 'cost'; sourceId: string; documentId: string; direction: 'purchase' | 'customer'; partyId: string; expectedMinor: number; version: number; label: string; date?: string; invoiceType?: string }[];
  invoiceHistory?: { id: string; type: string; actorId: string; createdAt: string; reason?: string; before?: { invoice: InvoiceMaster; allocations?: InvoiceAllocation[] }; snapshot: { invoice: InvoiceMaster; allocations?: InvoiceAllocation[] } }[];
  invoiceRegistryVersion?: number;
  invoiceModel?: InvoiceModel;
  invoiceEntries?: InvoiceEntry[];
  financeWorkflow?: { enabled: boolean };
  operators?: { id: string; name: string }[];
  permissions: string[]; products: Product[]; documents: InventoryDocument[];
  categories: ProductCategory[];
  suppliers: { id: string; name: string; contact: string; phone: string }[];
  clients: { id: string; name: string; company: string }[];
  fees: { id?: string; recordNumber?: string; docId: string; clientId: string; fee: number; feeType: string }[];
  balances: { productId: string; quantity: number; sellable: number; pending: number; value?: number; averageCost?: number }[];
  devices: { id: string; productId: string; serial: string; mac: string; state: string; dispatchId?: string; sourceLotId?: string }[];
  movements: { id: string; documentId: string; productId: string; kind: string; quantity: number; value?: number; balance: number; createdAt: string; userId?: string }[];
  settlements: { docId: string; clientId: string; revenue: number; collected?: number; refunded?: number; received?: number; debt: number; refundable: number }[];
  refunds: { id: string; docId?: string; clientId?: string; sourceId?: string; supplierId?: string; amount?: number; date: string; method: string; note?: string; attachments?: InventoryAttachment[]; createdBy?: string; status?: string; accountId?: string; fundsAccountId?: string; version?: number; fundsPosted?: boolean }[];
  profitLoss?: { id: string; documentId: string; productId?: string; kind: string; amount: number; date: string; event?: string; refundId?: string; createdBy?: string; createdAt?: string }[];
};
