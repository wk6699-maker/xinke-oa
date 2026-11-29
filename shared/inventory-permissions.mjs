export const inventoryScopeMarker = 'inventoryScopedPermissions';
export const scopedInventoryPermissions = [
  {
    "key": "inventoryProductView",
    "label": "商品管理"
  },
  {
    "key": "inventoryProducts",
    "label": "商品维护"
  },
  {
    "key": "inventoryProductDelete",
    "label": "删除商品"
  },
  {
    "key": "inventoryCategories",
    "label": "分类管理"
  },
  {
    "key": "inventorySupplierView",
    "label": "供应商管理"
  },
  {
    "key": "inventorySupplierManage",
    "label": "供应商维护"
  },
  {
    "key": "inventorySupplierDelete",
    "label": "删除供应商"
  },
  {
    "key": "inventoryPurchaseView",
    "label": "采购入库"
  },
  {
    "key": "inventoryPurchaseDraft",
    "label": "新增及编辑草稿"
  },
  {
    "key": "inventoryPurchaseConfirm",
    "label": "确认入库"
  },
  {
    "key": "inventoryPurchaseCancel",
    "label": "取消草稿"
  },
  {
    "key": "inventoryPurchaseReverse",
    "label": "撤销入库"
  },
  {
    "key": "inventoryPurchaseDelete",
    "label": "删除已取消单据"
  },
  {
    "key": "inventoryDispatchView",
    "label": "商品出库"
  },
  {
    "key": "inventoryDispatchDraft",
    "label": "新增及编辑草稿"
  },
  {
    "key": "inventoryDispatchConfirm",
    "label": "确认出库"
  },
  {
    "key": "inventoryDispatchCancel",
    "label": "取消草稿"
  },
  {
    "key": "inventoryDispatchReverse",
    "label": "撤销出库"
  },
  {
    "key": "inventoryDispatchDelete",
    "label": "删除已取消单据"
  },
  {
    "key": "inventoryReturnView",
    "label": "退货管理"
  },
  {
    "key": "inventoryCustomerReturnDraft",
    "label": "客户退货：新增及编辑草稿"
  },
  {
    "key": "inventoryCustomerReturnConfirm",
    "label": "客户退货：确认退货"
  },
  {
    "key": "inventoryCustomerReturnCancel",
    "label": "客户退货：取消草稿"
  },
  {
    "key": "inventoryCustomerReturnReverse",
    "label": "客户退货：撤销退货"
  },
  {
    "key": "inventoryCustomerReturnDelete",
    "label": "客户退货：删除已取消单据"
  },
  {
    "key": "inventorySupplierReturnDraft",
    "label": "供应商退货：新增及编辑草稿"
  },
  {
    "key": "inventorySupplierReturnConfirm",
    "label": "供应商退货：确认退货"
  },
  {
    "key": "inventorySupplierReturnCancel",
    "label": "供应商退货：取消草稿"
  },
  {
    "key": "inventorySupplierReturnDelete",
    "label": "供应商退货：删除已取消单据"
  },
  {
    "key": "inventoryStockView",
    "label": "库存管理"
  },
  {
    "key": "inventoryProfitLossView",
    "label": "库存损益"
  },
  {
    "key": "inventoryMovementsView",
    "label": "库存流水"
  },
  {
    "key": "inventoryManageView",
    "label": "期初与盘点"
  },
  {
    "key": "inventoryOpeningDraft",
    "label": "期初库存：新增及编辑草稿"
  },
  {
    "key": "inventoryOpeningConfirm",
    "label": "期初库存：确认"
  },
  {
    "key": "inventoryOpeningCancel",
    "label": "期初库存：取消草稿"
  },
  {
    "key": "inventoryOpeningDelete",
    "label": "期初库存：删除已取消单据"
  },
  {
    "key": "inventoryCountDraft",
    "label": "盘点：新增及编辑草稿"
  },
  {
    "key": "inventoryCountConfirm",
    "label": "盘点：确认"
  },
  {
    "key": "inventoryCountCancel",
    "label": "盘点：取消草稿"
  },
  {
    "key": "inventoryCountDelete",
    "label": "盘点：删除已取消单据"
  },
  {
    "key": "inventoryRepairDraft",
    "label": "修复回库：新增及编辑草稿"
  },
  {
    "key": "inventoryRepairConfirm",
    "label": "修复回库：确认"
  },
  {
    "key": "inventoryRepairCancel",
    "label": "修复回库：取消草稿"
  },
  {
    "key": "inventoryRepairDelete",
    "label": "修复回库：删除已取消单据"
  },
  {
    "key": "inventoryScrapDraft",
    "label": "报废：新增及编辑草稿"
  },
  {
    "key": "inventoryScrapConfirm",
    "label": "报废：确认"
  },
  {
    "key": "inventoryScrapCancel",
    "label": "报废：取消草稿"
  },
  {
    "key": "inventoryScrapDelete",
    "label": "报废：删除已取消单据"
  },
  {
    "key": "inventoryPriceAccess",
    "label": "价格与导出"
  },
  {
    "key": "inventoryCost",
    "label": "成本价格查看"
  },
  {
    "key": "inventorySalePrice",
    "label": "销售价格查看"
  },
  {
    "key": "inventorySaleEdit",
    "label": "销售价格修改"
  },
  {
    "key": "inventoryExport",
    "label": "导出及打印"
  }
];
export const inventoryPermissionHierarchy = [
  {
    "parent": "inventoryProductView",
    "children": [
      "inventoryProducts",
      "inventoryProductDelete",
      "inventoryCategories"
    ]
  },
  {
    "parent": "inventorySupplierView",
    "children": [
      "inventorySupplierManage",
      "inventorySupplierDelete"
    ]
  },
  {
    "parent": "inventoryPurchaseView",
    "children": [
      "inventoryPurchaseDraft",
      "inventoryPurchaseConfirm",
      "inventoryPurchaseCancel",
      "inventoryPurchaseReverse",
      "inventoryPurchaseDelete"
    ]
  },
  {
    "parent": "inventoryDispatchView",
    "children": [
      "inventoryDispatchDraft",
      "inventoryDispatchConfirm",
      "inventoryDispatchCancel",
      "inventoryDispatchReverse",
      "inventoryDispatchDelete"
    ]
  },
  {
    "parent": "inventoryReturnView",
    "children": [
      "inventoryCustomerReturnDraft",
      "inventoryCustomerReturnConfirm",
      "inventoryCustomerReturnCancel",
      "inventoryCustomerReturnReverse",
      "inventoryCustomerReturnDelete",
      "inventorySupplierReturnDraft",
      "inventorySupplierReturnConfirm",
      "inventorySupplierReturnCancel",
      "inventorySupplierReturnDelete"
    ]
  },
  {
    "parent": "inventoryStockView",
    "children": []
  },
  {
    "parent": "inventoryProfitLossView",
    "children": []
  },
  {
    "parent": "inventoryMovementsView",
    "children": []
  },
  {
    "parent": "inventoryManageView",
    "children": [
      "inventoryOpeningDraft",
      "inventoryOpeningConfirm",
      "inventoryOpeningCancel",
      "inventoryOpeningDelete",
      "inventoryCountDraft",
      "inventoryCountConfirm",
      "inventoryCountCancel",
      "inventoryCountDelete",
      "inventoryRepairDraft",
      "inventoryRepairConfirm",
      "inventoryRepairCancel",
      "inventoryRepairDelete",
      "inventoryScrapDraft",
      "inventoryScrapConfirm",
      "inventoryScrapCancel",
      "inventoryScrapDelete"
    ]
  },
  {
    "parent": "inventoryPriceAccess",
    "children": [
      "inventoryCost",
      "inventorySalePrice",
      "inventorySaleEdit",
      "inventoryExport"
    ]
  }
];
const legacyPermissions = {
  "inventoryProducts": "inventoryProducts",
  "inventoryProductDelete": "inventoryProductDelete",
  "inventoryCategories": "inventoryProducts",
  "inventorySupplierManage": "costSuppliers",
  "inventorySupplierDelete": "inventorySupplierDelete",
  "inventoryCost": "inventoryCost",
  "inventorySalePrice": "inventorySalePrice",
  "inventorySaleEdit": "inventorySaleEdit",
  "inventoryExport": "inventoryExport",
  "inventoryProductView": "inventory",
  "inventorySupplierView": "inventory",
  "inventoryPurchaseView": "inventory",
  "inventoryDispatchView": "inventory",
  "inventoryReturnView": "inventory",
  "inventoryStockView": "inventory",
  "inventoryProfitLossView": "inventory",
  "inventoryMovementsView": "inventory",
  "inventoryManageView": "inventory",
  "inventoryPriceAccess": "inventory",
  "inventoryPurchaseDraft": "inventoryDrafts",
  "inventoryPurchaseConfirm": "inventoryReceive",
  "inventoryPurchaseCancel": "inventoryDrafts",
  "inventoryPurchaseReverse": "inventoryReverse",
  "inventoryPurchaseDelete": "inventoryDocumentDelete",
  "inventoryDispatchDraft": "inventoryDrafts",
  "inventoryDispatchConfirm": "inventoryDispatch",
  "inventoryDispatchCancel": "inventoryDrafts",
  "inventoryDispatchReverse": "inventoryReverse",
  "inventoryDispatchDelete": "inventoryDocumentDelete",
  "inventoryCustomerReturnDraft": "inventoryDrafts",
  "inventoryCustomerReturnConfirm": "inventoryReturns",
  "inventoryCustomerReturnCancel": "inventoryDrafts",
  "inventoryCustomerReturnReverse": "inventoryReverse",
  "inventoryCustomerReturnDelete": "inventoryDocumentDelete",
  "inventorySupplierReturnDraft": "inventoryDrafts",
  "inventorySupplierReturnConfirm": "inventoryReturns",
  "inventorySupplierReturnCancel": "inventoryDrafts",
  "inventorySupplierReturnDelete": "inventoryDocumentDelete",
  "inventoryOpeningDraft": "inventoryOpening",
  "inventoryOpeningConfirm": "inventoryOpening",
  "inventoryOpeningCancel": "inventoryOpening",
  "inventoryOpeningDelete": "inventoryDocumentDelete",
  "inventoryCountDraft": "inventoryCount",
  "inventoryCountConfirm": "inventoryCount",
  "inventoryCountCancel": "inventoryCount",
  "inventoryCountDelete": "inventoryDocumentDelete",
  "inventoryRepairDraft": "inventoryDisposition",
  "inventoryRepairConfirm": "inventoryDisposition",
  "inventoryRepairCancel": "inventoryDisposition",
  "inventoryRepairDelete": "inventoryDocumentDelete",
  "inventoryScrapDraft": "inventoryDisposition",
  "inventoryScrapConfirm": "inventoryDisposition",
  "inventoryScrapCancel": "inventoryDisposition",
  "inventoryScrapDelete": "inventoryDocumentDelete"
};

// Old roles retain their existing access until their inventory permissions are edited.
export function hasInventoryPermission(permissions, key) {
  if (permissions.includes(key)) return true;
  if (permissions.includes(inventoryScopeMarker)) return false;
  if (key === 'inventoryCustomerReturnConfirm' && permissions.includes('inventoryCustomerReturns')) return true;
  if (key === 'inventorySupplierReturnConfirm' && permissions.includes('inventorySupplierReturns')) return true;
  const legacy = legacyPermissions[key];
  if (!legacy) return false;
  return legacy === 'inventory'
    ? permissions.includes('inventory') || Object.values(legacyPermissions).some(value => value.startsWith('inventory') && permissions.includes(value))
    : permissions.includes(legacy);
}
export function upgradeInventoryPermissions(permissions) {
  if (permissions.includes(inventoryScopeMarker)) return [...permissions];
  const scoped = scopedInventoryPermissions.filter(item => hasInventoryPermission(permissions, item.key)).map(item => item.key);
  const obsolete = ['inventoryDrafts', 'inventoryReceive', 'inventoryDispatch', 'inventoryCustomerReturns', 'inventorySupplierReturns', 'inventoryReturns', 'inventoryOpening', 'inventoryCount', 'inventoryRefund', 'inventoryReverse', 'inventoryDocumentDelete', 'inventoryDisposition'];
  return [...new Set([...permissions.filter(key => !obsolete.includes(key)), inventoryScopeMarker, ...scoped])];
}
export function inventoryDocumentPermission(kind, action) {
  const prefix = {purchase:'Purchase', dispatch:'Dispatch', customerReturn:'CustomerReturn', supplierReturn:'SupplierReturn', opening:'Opening', count:'Count', repair:'Repair', scrap:'Scrap'}[kind];
  const suffix = {save:'Draft', confirm:'Confirm', cancel:'Cancel', reverse:'Reverse', delete:'Delete'}[action];
  return prefix && suffix ? 'inventory' + prefix + suffix : '';
}
export function inventoryPagePermission(view) {
  return {summary:'inventory', products:'inventoryProductView', suppliers:'inventorySupplierView', purchase:'inventoryPurchaseView', dispatch:'inventoryDispatchView', returns:'inventoryReturnView', customerReturns:'inventoryReturnView', supplierReturns:'inventoryReturnView', stock:'inventoryStockView', devices:'inventoryStockView', profitLoss:'inventoryProfitLossView', movements:'inventoryMovementsView', manage:'inventoryManageView', drafts:'inventory'}[view] || '';
}
