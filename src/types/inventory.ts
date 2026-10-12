export const inventoryPermissions = [
  { key: 'inventory', label: '进销存查看' }, { key: 'inventoryCost', label: '成本价格查看' },
  { key: 'inventorySalePrice', label: '销售价格查看' }, { key: 'inventorySaleEdit', label: '销售价格修改' },
  { key: 'inventoryProducts', label: '商品维护' }, { key: 'inventoryDrafts', label: '草稿维护' },
  { key: 'inventoryReceive', label: '入库确认' }, { key: 'inventoryDispatch', label: '出库确认' },
  { key: 'inventoryReturns', label: '退货确认' }, { key: 'inventoryOpening', label: '期初库存' },
  { key: 'inventoryCount', label: '盘点' }, { key: 'inventoryRefund', label: '退款登记' },
  { key: 'inventoryReverse', label: '撤销' }, { key: 'inventoryExport', label: '导出' },
  { key: 'inventoryDisposition', label: '维修报废' },
] as const;
export type InventoryPermission = typeof inventoryPermissions[number]['key'];
export type Product = { id: string; code: string; name: string; unit: string; precision: number; category: string; specification: string; purchasePrice?: number; salePrice?: number; serialized: boolean; enabled: boolean; warning: number; version: number };
export type InventoryLine = { productId: string; productName?: string; quantity: number | string; unitPrice?: number | string; cost?: number; amount?: number; deviceIds: string[]; serials: { serial: string; mac: string }[]; sellable?: string; pending?: string; countedSellable?: number; countedPending?: number };
export type InventoryDocument = { id: string; kind: string; date: string; status: string; version: number; lines: InventoryLine[]; supplierId?: string; supplierName?: string; clientId?: string; feeDocId?: string; sourceId?: string; sourceVersion?: number; mode?: string; employee: string; note: string; freight?: number; bucket?: string; receivable?: number; received?: number; attachments?: { id: string; name: string; url: string }[] };
export type InventoryData = {
  permissions: string[]; products: Product[]; documents: InventoryDocument[];
  suppliers: { id: string; name: string; contact: string; phone: string }[];
  clients: { id: string; name: string; company: string }[];
  fees: { docId: string; clientId: string; fee: number; feeType: string }[];
  balances: { productId: string; quantity: number; sellable: number; pending: number; value?: number; averageCost?: number }[];
  devices: { id: string; productId: string; serial: string; mac: string; state: string; dispatchId?: string }[];
  movements: { id: string; documentId: string; productId: string; kind: string; quantity: number; value?: number; balance: number; createdAt: string }[];
  settlements: { docId: string; clientId: string; revenue: number; received?: number; debt: number; refundable: number }[];
  refunds: { id: string; docId?: string; sourceId?: string; amount?: number; date: string; method: string }[];
  profitLoss?: { id: string; documentId: string; kind: string; amount: number; date: string }[];
};
