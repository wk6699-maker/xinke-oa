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
// 付款明细是记录下的一笔笔实际付款，形状与日常费用付款对齐；状态只落在明细上。
export type PayrollPaymentStatus = 'pending' | 'verified' | 'rejected';
export type PayrollPayment = {
  id: string;
  version: number;
  amount: number;
  date: string;
  method: string;
  accountId: string;
  note: string;
  attachments: { id: string; name: string; url: string }[];
  operatorId: string;
  operatorName: string;
  createdAt: string;
  status: PayrollPaymentStatus;
  rejectionReason?: string;
  recordNumber?: string;
};
// 记录级状态只由明细重算：无明细为草稿、有未核实为未付清、全部核实为已发放。
export type PayrollStatus = 'draft' | 'unpaid' | 'paid';
// 旧模型记录没有 paymentRecords（发放事实在记录自己的 paymentDate/method/accountId/paidBy 上），
// 所以这里必须是可选：类型层如实反映运行期，裸调用会由 tsc 逐个报出来。
export type PayrollRecord = SalaryAmounts & { id: string; version: number; employeeId: string; employeeName: string; month: string; note: string; gross: number; deduction: number; net: number; status: PayrollStatus; operatorName: string; recordNumber?: string; paymentRecords?: PayrollPayment[] };
