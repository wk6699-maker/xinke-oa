/**
 * 财务权限清单：发票台账与上下游采购、付款、退款的登记、更正与删除权限。
 */
export const supplierFinancialPermissions = [
  { key: 'invoiceLedgerView', label: '发票台账管理' },
  { key: 'invoiceLedgerCreate', label: '登记收票与开票' },
  { key: 'invoiceLedgerEdit', label: '更正发票登记' },
  { key: 'invoiceLedgerVoid', label: '作废发票登记' },
  { key: 'invoiceLedgerDelete', label: '删除已作废发票登记' },
  { key: 'financialSupplierAccounting', label: '上下游往来统计' },
  { key: 'supplierPurchaseView', label: '上下游付款管理' },
  { key: 'supplierPaymentCreate', label: '登记上下游付款' },
  { key: 'supplierPaymentDelete', label: '删除上下游付款记录' },
  { key: 'supplierReturnView', label: '上下游退款管理' },
  { key: 'supplierRefundCreate', label: '登记上下游退款到账' },
  { key: 'supplierRefundDelete', label: '删除上下游退款记录' },
] as const;
