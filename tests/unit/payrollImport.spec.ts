import { describe, expect, it } from 'vitest';
import { payrollHeaders, validatePayrollRows } from '../../src/services/payrollWorkbook';
import { payrollCommand, salaryFields } from '../../server/payroll.mjs';
import { updatePermissionSelection } from '../../src/services/permissions';

describe('工资导入及独立权限', () => {
  const employees = [{ id: 'one', username: 'one', name: '员工' }];
  const row = ['2026-11', '员工', 5000, 0, 0, 0, 0, 0, 500, 300, 100, '备注'];
  it('预览验证金额、用户名、月份及表内重复', () => {
    const result = validatePayrollRows([payrollHeaders, row, row, ['2026-99', 'missing', -1]], employees, []);
    expect(result[0]).toMatchObject({ base: 5000, insurance: 500, housingFund: 300, tax: 100, issues: [] });
    expect(result[1].issues).toContain('员工月份重复');
    expect(result[2].issues).toEqual(expect.arrayContaining(['月份无效', '员工姓名不在业务经理管理中', '基本工资金额无效']));
  });
  it('任何一行错误都不产生部分导入', () => {
    const payload = { employees: ['员工'], users: [{ id: 'one', name: '员工', username: 'one', role: '管理员', status: '正常' }] };
    const data = { ...Object.fromEntries(salaryFields.map((key: string) => [key, 0])), employeeId: 'one', month: '2026-11', base: 1000 };
    expect(() => payrollCommand(payload, 'one', { type: 'import', rows: [data, data] })).toThrow('已存在');
    expect(payload).not.toHaveProperty('payroll');
    expect(payrollCommand(payload, 'one', { type: 'import', rows: [data, { ...data, month: '2026-12' }] }).payload.payroll.records).toHaveLength(2);
  });
  const hierarchy = { clientSubPermissions: [], feeSubPermissions: [], paymentSubPermissions: [], costSubPermissions: [], infoSubPermissions: [], companyExpensePermissions: ['companyExpenses' as const, 'dailyExpenses' as const, 'companyInfo' as const], dailyExpenseSubPermissions: [], companyInfoSubPermissions: [] };
  it('公司台账全选包含工资权限，工资分类联动全部子权限', () => {
    const company = updatePermissionSelection([], 'companyExpenses', true, hierarchy);
    expect(company).toEqual(expect.arrayContaining(['payrollAccess', 'payroll', 'payrollPay']));
    const parent = updatePermissionSelection([], 'payrollAccess', true, hierarchy);
    expect(parent).toEqual(expect.arrayContaining(['companyExpenses', 'payrollAccess', 'payroll', 'payrollOwn', 'payrollEdit', 'payrollPay', 'payrollDelete', 'payrollExport']));
    expect(parent).not.toContain('payrollApprove');
    // 票 61：登记工资发放（payrollPay）挂在财务管理的公司费用付款管理页签下，取消「工资管理」
    // 只清台账侧的工资键，财务侧那一键保留。
    expect(updatePermissionSelection(parent, 'payrollAccess', false, hierarchy)).toEqual(['companyExpenses', 'payrollPay']);
    const own = updatePermissionSelection([], 'payrollOwn', true, hierarchy);
    expect(own).toContain('payrollOwn');
    expect(own).not.toContain('payroll');
    expect(own).not.toContain('payrollPay');
  });
});
