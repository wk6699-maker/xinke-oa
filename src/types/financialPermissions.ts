/**
 * 财务权限清单：发票台账与供应商采购、付款、退款的登记、更正与删除权限。
 */
export const supplierFinancialPermissions = [
  { key: 'invoiceLedgerView', label: '发票台账管理' },
  { key: 'invoiceLedgerCreate', label: '登记收票与开票' },
  { key: 'invoiceLedgerEdit', label: '更正发票登记' },
  { key: 'invoiceLedgerVoid', label: '作废发票登记' },
  { key: 'invoiceLedgerDelete', label: '删除已作废发票登记' },
  { key: 'financialSupplierAccounting', label: '供应商往来统计' },
  { key: 'supplierPurchaseView', label: '供应商采购结算' },
  { key: 'supplierPaymentCreate', label: '登记供应商付款' },
  { key: 'supplierPaymentDelete', label: '删除供应商付款记录' },
  { key: 'supplierReturnView', label: '供应商退款管理' },
  { key: 'supplierRefundCreate', label: '登记供应商退款到账' },
  { key: 'supplierRefundDelete', label: '删除供应商退款记录' },
] as const;
