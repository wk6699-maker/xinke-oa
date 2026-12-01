/**
 * 付款审批权限清单：查看、提交付款申请、财务审核、负责人审批与出纳登记付款。
 */
export const financeApprovalPermissions = [
  { key: 'financeApprovalView', label: '付款审批' },
  { key: 'financeApprovalRequest', label: '提交付款申请' },
  { key: 'financeApprovalReview', label: '财务审核' },
  { key: 'financeApprovalApprove', label: '负责人审批' },
  { key: 'financeApprovalPay', label: '出纳登记付款' },
] as const;
