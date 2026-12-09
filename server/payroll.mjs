import { randomUUID } from 'node:crypto';

export const salaryFields = ['base', 'performance', 'allowance', 'bonus', 'other', 'absence', 'insurance', 'housingFund', 'tax'];
const deductions = new Set(['absence', 'insurance', 'housingFund', 'tax']);
function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
// 记录级状态只由笔级明细重算，没有明细就是草稿——记录自身不再是状态来源。
export function payrollRecordStatus(record) {
  const payments = Array.isArray(record?.paymentRecords) ? record.paymentRecords : [];
  if (!payments.length) return 'draft';
  return payments.every(payment => payment.status === 'verified') ? 'paid' : 'unpaid';
}
export function calculateSalary(data) {
  const amounts = {};
  let gross = 0, deduction = 0;
  for (const key of salaryFields) {
    const value = data[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 10000000 || Math.abs(value * 100 - Math.round(value * 100)) > 0.00001) fail('金额须为非负数，最多两位小数');
    amounts[key] = Math.round(value * 100) / 100;
    if (deductions.has(key)) deduction += Math.round(value * 100); else gross += Math.round(value * 100);
  }
  if (deduction > gross) fail('扣款合计不能超过应发工资');
  return { ...amounts, gross: gross / 100, deduction: deduction / 100, net: (gross - deduction) / 100 };
}
function grants(payload, userId) {
  const user = payload.users?.find(item => item.id === userId && item.status === '正常');
  if (!user) fail('FORBIDDEN', 403);
  const group = payload.permissionGroups?.find(item => item.id === user.permissionGroupId) || payload.permissionGroups?.find(item => item.name === user.role);
  return { user, can: key => user.role === '管理员' || (group?.permissions || []).includes(key) };
}
function payrollEmployees(payload) {
  return [...new Set((payload.employees || []).map(name => name.trim()).filter(Boolean))].map(name => {
    const users = payload.users.filter(user => user.name === name && user.status === '正常');
    return { id: users.length === 1 ? users[0].id : `manager:${encodeURIComponent(name)}`, name, username: '' };
  });
}
export function payrollView(payload, userId) {
  const { can } = grants(payload, userId);
  if (!can('payroll') && !can('payrollOwn')) fail('FORBIDDEN', 403);
  return {
    records: (payload.payroll?.records || []).filter(item => can('payroll') || item.employeeId === userId && item.status === 'paid'),
    employees: can('payrollEdit') && can('payroll') ? payrollEmployees(payload) : [],
  };
}
export function payrollCommand(payload, userId, command) {
  const { user, can } = grants(payload, userId);
  if (command?.type === 'employeeCreate') {
    if (!can('payroll') || !can('payrollEdit') || !can('employees') || user.role === '查看者') fail('FORBIDDEN', 403);
    const name = String(command.name || '').trim();
    if (!name || name.length > 100) fail('请输入100字以内的员工姓名');
    const next = { ...payload, employees: [...new Set([...(payload.employees || []), name])] };
    const employee = payrollEmployees(next).find(item => item.name === name);
    const audit = { id: randomUUID(), userId, username: user.username, action: 'create', entity: 'employees', entityId: employee.id, summary: `工资登记新增业务经理：${name}`, createdAt: new Date().toISOString() };
    return { payload: { ...next, auditLogs: [...(payload.auditLogs || []), audit] }, result: employee };
  }
  if (command?.type === 'import') {
    if (!can('payroll') || !can('payrollEdit') || user.role === '查看者') fail('FORBIDDEN', 403);
    if (!Array.isArray(command.rows) || !command.rows.length || command.rows.length > 200) fail('每次导入须为1至200条');
    // Validate the entire batch before the caller commits a single atomic state write.
    let next = payload;
    const imported = [];
    for (const data of command.rows) {
      const saved = payrollCommand(next, userId, { type: 'save', data });
      next = saved.payload; imported.push(saved.result);
    }
    return { payload: next, result: { count: imported.length } };
  }
  const permissions = { save: 'payrollEdit', delete: 'payrollDelete' };
  if (!can('payroll') || !permissions[command?.type] || !can(permissions[command.type]) || user.role === '查看者') fail('FORBIDDEN', 403);
  const records = [...(payload.payroll?.records || [])];
  const current = records.find(item => item.id === command.id);
  if (command.type !== 'save' && !current || command.id && !current) fail('工资记录不存在', 404);
  if (current && current.version !== command.version) fail('记录已更新，请刷新后重试', 409);
  const now = new Date().toISOString();
  let record;
  if (command.type === 'save') {
    // 保存只提交工资数据：金额构成一旦有付款明细就不可直接改动，
    // 否则未付金额会随保存漂移。付款明细本身绝不由保存产生。
    if (current && payrollRecordStatus(current) !== 'draft') fail('已登记付款的工资不可直接修改');
    const data = command.data || {};
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(data.month || '')) fail('工资月份无效');
    const employee = payrollEmployees(payload).find(item => item.id === data.employeeId) || (current?.employeeId === data.employeeId ? { id: current.employeeId, name: current.employeeName } : null);
    if (!employee) fail('请选择业务经理管理中的有效员工');
    if (records.some(item => item.id !== current?.id && item.month === data.month && (item.employeeId === employee.id || item.employeeName === employee.name))) fail('该员工当月工资已存在');
    record = { id: current?.id || randomUUID(), employeeId: employee.id, employeeName: employee.name, month: data.month, ...calculateSalary(data), note: String(data.note || '').slice(0, 2000), status: 'draft', paymentRecords: [], createdAt: current?.createdAt || now };
  } else {
    record = { ...current };
    // 已驳回的明细表示「这一笔不成立」，没有任何真实收付挂在上面，等同于草稿。
    // 所以只剩已驳回明细的记录可以整条删除；只要还有一笔待核实或已核实，就得先走撤销核实。
    if (command.type === 'delete' && payrollRecordStatus(current) !== 'draft' &&
      (current.paymentRecords || []).some(payment => payment.status !== 'rejected')) fail('已登记付款的工资不可删除，请先撤销核实');
  }
  record.status = payrollRecordStatus(record);
  record.version = (current?.version || 0) + 1;
  record.operatorId = userId; record.operatorName = user.name; record.updatedAt = now;
  const nextRecords = records.filter(item => item.id !== record.id);
  if (command.type !== 'delete') nextRecords.push(record);
  const audit = { id: randomUUID(), userId, username: user.username, action: command.type === 'delete' ? 'delete' : current ? 'update' : 'create', entity: 'payroll', entityId: record.id, summary: `工资管理：${command.type}`, createdAt: now };
  // 工资域还有登记付款的幂等容器，整体替换会把它清空，导致重放失效，所以只换记录数组。
  return { payload: { ...payload, payroll: { ...payload.payroll, records: nextRecords }, auditLogs: [...(payload.auditLogs || []), audit] }, result: record };
}
