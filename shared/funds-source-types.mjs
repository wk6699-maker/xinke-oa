/**
 * 资金流水「业务来源」类型与展示标签：服务端来源索引与前端筛选用同一份清单。
 * 顺序即筛选下拉的展示顺序。
 */
export const fundsSourceTypeLabels = {
  customerReceipt: '客户回款',
  customerRefund: '客户退款',
  supplierPayment: '采购付款',
  supplierRefund: '上下游退款',
  costPayment: '成本付款',
  payrollPayment: '工资发放',
  dailyExpensePayment: '日常费用付款',
  borrowing: '借款',
};
export const fundsSourceTypes = Object.keys(fundsSourceTypeLabels);
