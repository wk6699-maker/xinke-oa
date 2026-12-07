/**
 * 工资类型与权限：工资权限清单、工资项标签、金额构成与工资条记录。
 */
export const payrollPermissions = [
  { key: 'payrollAccess', label: '工资管理' },
  { key: 'payroll', label: '工资管理（查看全部）' },
  { key: 'payrollOwn', label: '查看本人工资条' },
  { key: 'payrollEdit', label: '登记及修改工资' },
  { key: 'payrollPay', label: '登记工资发放' },
  { key: 'payrollDelete', label: '删除工资草稿' },
  { key: 'payrollExport', label: '导出及打印工资条' },
] as const;
export type PayrollPermission = typeof payrollPermissions[number]['key'];
export const salaryLabels = { base: '基本工资', performance: '绩效工资', allowance: '津贴补助', bonus: '奖金', other: '其他收入', absence: '考勤扣款', insurance: '个人社保', housingFund: '个人公积金', tax: '个人所得税' };
export type SalaryAmounts = Record<keyof typeof salaryLabels, number>;
export type PayrollRecord = SalaryAmounts & { id: string; version: number; employeeId: string; employeeName: string; month: string; note: string; gross: number; deduction: number; net: number; status: 'draft' | 'pending' | 'approved' | 'paid' | 'rejected'; rejectionReason?: string; operatorName: string; paymentDate?: string; submittedBy?: string; accountId?: string; method?: string; fundsSubmitted?: boolean };
