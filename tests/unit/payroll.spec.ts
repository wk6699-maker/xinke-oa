import { describe, expect, it } from 'vitest';
import { payrollCommand, payrollView, salaryFields } from '../../server/payroll.mjs';

const salary = (extra = {}) => ({ employeeId: 'employee', month: '2026-11', ...Object.fromEntries(salaryFields.map((key: string) => [key, 0])), base: 8000, insurance: 500, housingFund: 300, tax: 100, ...extra });
const seed = () => ({
  employees: ['员工', '无账号员工'],
  users: [
    { id: 'admin', name: '管理员', username: 'admin', status: '正常', role: '管理员' },
    { id: 'reviewer', name: '审核员', username: 'reviewer', status: '正常', role: '审核', permissionGroupId: 'review' },
    { id: 'employee', name: '员工', username: 'employee', status: '正常', role: '员工', permissionGroupId: 'own' },
    { id: 'ledger', name: '台账', username: 'ledger', status: '正常', role: '台账', permissionGroupId: 'ledger' },
  ], permissionGroups: [
    { id: 'review', permissions: ['payroll'] },
    { id: 'own', permissions: ['payrollOwn', 'payrollPay'] },
    { id: 'ledger', permissions: ['companyExpenses', 'dailyExpenses'] },
  ], auditLogs: [],
});

describe('工资管理', () => {
  it('使用业务经理名单，支持没有登录账号的员工并校验新增权限', () => {
    const before = seed();
    const employees = payrollView(before, 'admin').employees;
    expect(employees.map((item: { name: string }) => item.name)).toEqual(['员工', '无账号员工']);
    const created = payrollCommand(before, 'admin', { type: 'employeeCreate', name: ' 新员工 ' });
    expect(created.payload.employees).toContain('新员工');
    expect(created.payload.users).toEqual(before.users);
    expect(payrollCommand(created.payload, 'admin', { type: 'save', data: salary({ employeeId: created.result.id }) }).result.employeeName).toBe('新员工');
    expect(payrollCommand(created.payload, 'admin', { type: 'employeeCreate', name: '新员工' }).payload.employees.filter((name: string) => name === '新员工')).toHaveLength(1);
    expect(() => payrollCommand(before, 'reviewer', { type: 'employeeCreate', name: '越权' })).toThrow('FORBIDDEN');
    expect(() => payrollCommand(before, 'admin', { type: 'employeeCreate', name: ' ' })).toThrow();
  });
  it('使用分计算应发扣款和实发，操作员由服务端记录', () => {
    const { result } = payrollCommand(seed(), 'admin', { type: 'save', data: salary({ base: 8000.12, bonus: 0.18, operatorName: '伪造' }) });
    expect(result).toMatchObject({ gross: 8000.3, deduction: 900, net: 7100.3, status: 'draft', operatorName: '管理员', version: 1 });
  });
  it.each([{ base: -1 }, { tax: NaN }, { tax: Infinity }, { base: 0.001 }, { base: '8000' }, { month: '2026-13' }, { employeeId: 'missing' }, { base: 1 }])('拒绝无效工资输入 %j', extra => {
    expect(() => payrollCommand(seed(), 'admin', { type: 'save', data: salary(extra) })).toThrow();
  });
  it('相同员工月份不能重复且不允许过期版本覆盖', () => {
    const first = payrollCommand(seed(), 'admin', { type: 'save', data: salary() });
    expect(() => payrollCommand(first.payload, 'admin', { type: 'save', data: salary() })).toThrow('已存在');
    expect(() => payrollCommand(first.payload, 'admin', { type: 'save', id: first.result.id, version: 0, data: salary() })).toThrow('已更新');
  });
  it('普通台账不能查看工资，本人只能查看自己已发放工资', () => {
    const first = payrollCommand(seed(), 'admin', { type: 'save', data: salary() });
    expect(() => payrollView(first.payload, 'ledger')).toThrow('FORBIDDEN');
    expect(payrollView(first.payload, 'employee')).toEqual({ records: [], employees: [] });
    expect(() => payrollCommand(first.payload, 'employee', { type: 'pay', id: first.result.id, version: 1 })).toThrow('FORBIDDEN');
    const payload = { ...first.payload, payroll: { records: [{ ...first.result, status: 'paid' }, { ...first.result, id: 'other', employeeId: 'admin', status: 'paid' }] } };
    expect(payrollView(payload, 'employee').records.map((item: { id: string }) => item.id)).toEqual([first.result.id]);
  });
  it('保存只写工资数据，旧审批入口与直接发放都不存在', () => {
    let state = payrollCommand(seed(), 'admin', { type: 'save', data: salary() });
    for (const type of ['submit', 'approve', 'reject']) expect(() => payrollCommand(state.payload, 'admin', { type, id: state.result.id, version: state.result.version })).toThrow('FORBIDDEN');
    expect(() => payrollCommand(state.payload, 'reviewer', { type: 'pay', id: state.result.id, version: state.result.version, paymentDate: '2026-11-16' })).toThrow('FORBIDDEN');
    expect(() => payrollCommand(state.payload, 'admin', { type: 'pay', id: state.result.id, version: state.result.version, paymentDate: '2026-11-16' })).toThrow('FORBIDDEN');
    // 记录级状态只由明细重算：保存不产生任何付款明细，因此停在草稿。
    expect(state.result).toMatchObject({ status: 'draft', paymentRecords: [] });
    expect(state.result.fundsSubmitted).toBeUndefined();
    expect(payrollView(state.payload, 'employee').records).toHaveLength(0);
    state = payrollCommand(state.payload, 'admin', { type: 'save', id: state.result.id, version: state.result.version, data: salary({ base: 8100 }) });
    expect(state.result).toMatchObject({ status: 'draft', net: 7200, paymentRecords: [] });
  });
  it('复制到其他月份只带工资数据，不带付款明细', () => {
    // 复制是前端拿原记录当表单再存一次，所以这里直接模拟：带明细的记录原样回传，服务端必须清空明细。
    const saved = payrollCommand(seed(), 'admin', { type: 'save', data: salary() });
    const withPayment = { ...saved.payload, payroll: { records: [{ ...saved.result, paymentRecords: [{ id: 'p1', amount: 100, date: '2026-11-16', method: '现金', accountId: 'cash', status: 'verified', version: 2 }], status: 'paid' }] } };
    const copied = payrollCommand(withPayment, 'admin', { type: 'save', data: { ...salary({ month: '2026-12' }), paymentRecords: [{ id: 'p1', amount: 100 }], status: 'paid', accountId: 'cash', method: '现金' } });
    expect(copied.result).toMatchObject({ month: '2026-12', status: 'draft', paymentRecords: [] });
    expect(copied.payload.payroll.records.find((item: { month: string }) => item.month === '2026-12').paymentRecords).toEqual([]);
  });
  it('有付款明细的工资不可直接修改或删除', () => {
    const saved = payrollCommand(seed(), 'admin', { type: 'save', data: salary() });
    const withPayment = { ...saved.payload, payroll: { records: [{ ...saved.result, paymentRecords: [{ id: 'p1', amount: 100, date: '2026-11-16', method: '现金', status: 'pending', version: 1 }], status: 'unpaid' }] } };
    expect(() => payrollCommand(withPayment, 'admin', { type: 'save', id: saved.result.id, version: saved.result.version, data: salary({ base: 8100 }) })).toThrow('已登记付款');
    expect(() => payrollCommand(withPayment, 'admin', { type: 'delete', id: saved.result.id, version: saved.result.version })).toThrow('已登记付款的工资不可删除');
  });
  it('只剩已驳回明细的工资记录可以删除', () => {
    // 驳回表示「这一笔不成立」。一条记录只剩已驳回明细时，没有任何真实收付挂在上面，
    // 等同于草稿，可以整条删除；还有待核实或已核实的明细就不行。
    const saved = payrollCommand(seed(), 'admin', { type: 'save', data: salary() });
    const onlyRejected = { ...saved.payload, payroll: { records: [{ ...saved.result, status: 'unpaid', paymentRecords: [{ id: 'p1', amount: 100, date: '2026-11-16', method: '现金', status: 'rejected', version: 2, rejectionReason: '账户有误' }] }] } };
    const deleted = payrollCommand(onlyRejected, 'admin', { type: 'delete', id: saved.result.id, version: saved.result.version });
    expect(deleted.payload.payroll.records).toHaveLength(0);
    // 已驳回与待核实混在一起时，那一笔待核实仍算真实付款，挡住删除。
    const mixed = { ...saved.payload, payroll: { records: [{ ...saved.result, status: 'unpaid', paymentRecords: [{ id: 'p1', amount: 100, date: '2026-11-16', method: '现金', status: 'rejected', version: 2 }, { id: 'p2', amount: 50, date: '2026-11-17', method: '现金', status: 'pending', version: 1 }] }] } };
    expect(() => payrollCommand(mixed, 'admin', { type: 'delete', id: saved.result.id, version: saved.result.version })).toThrow('已登记付款的工资不可删除');
  });
  it('草稿可修改和删除，不修改其他账务数据', () => {
    const before = { ...seed(), costs: [{ id: 'cost' }], dailyExpenses: [{ id: 'expense' }] };
    let state = payrollCommand(before, 'admin', { type: 'save', data: salary() });
    state = payrollCommand(state.payload, 'admin', { type: 'save', id: state.result.id, version: state.result.version, data: salary({ base: 8100 }) });
    expect(state.result.net).toBe(7200);
    state = payrollCommand(state.payload, 'admin', { type: 'delete', id: state.result.id, version: state.result.version });
    expect(state.payload.payroll.records).toHaveLength(0);
    expect(state.payload.costs).toEqual(before.costs);
    expect(state.payload.dailyExpenses).toEqual(before.dailyExpenses);
    expect(state.payload.auditLogs).toHaveLength(3);
  });
});
