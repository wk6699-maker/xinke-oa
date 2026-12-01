/**
 * 工资表导入：表头与金额校验、员工月份去重，读取 .xlsx 并生成下载模板。
 */
import { salaryLabels, type SalaryAmounts, type PayrollRecord } from '../types/payroll';

const keys = Object.keys(salaryLabels) as (keyof SalaryAmounts)[];
export const payrollHeaders = ['月份', '员工姓名', ...keys.map(key => salaryLabels[key]), '备注'];
export type PayrollImportRow = SalaryAmounts & { month: string; employeeId: string; note: string; employeeName: string; issues: string[]; row: number };
export function validatePayrollRows(rows: unknown[][], employees: { id: string; username: string; name: string }[], records: PayrollRecord[]): PayrollImportRow[] {
  if (rows.length < 2 || rows.length > 201) throw new Error('每次导入须为1至200条');
  if (payrollHeaders.some((header, index) => rows[0][index] !== header)) throw new Error('表头不匹配，请使用工资导入模板');
  const seen = new Set(records.map(item => `${item.month}:${item.employeeId}`));
  return rows.slice(1).map((values, index) => {
    const month = String(values[0] ?? '').trim();
    const employee = employees.find(item => item.name === String(values[1] ?? '').trim());
    const issues: string[] = [];
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) issues.push('月份无效');
    if (!employee) issues.push('员工姓名不在业务经理管理中');
    const id = `${month}:${employee?.id}`;
    if (seen.has(id)) issues.push('员工月份重复');
    seen.add(id);
    const amounts = {} as SalaryAmounts;
    for (const [position, key] of keys.entries()) {
      const raw = values[position + 2];
      const value = raw === undefined || raw === null || raw === '' ? 0 : typeof raw === 'number' ? raw : Number(String(raw).trim());
      amounts[key] = value;
      if (!Number.isFinite(value) || value < 0 || value > 10000000 || Math.abs(value * 100 - Math.round(value * 100)) > 0.00001) issues.push(`${salaryLabels[key]}金额无效`);
    }
    const gross = keys.filter(key => !['absence', 'insurance', 'housingFund', 'tax'].includes(key)).reduce((sum, key) => sum + Math.round(amounts[key] * 100), 0);
    const deduction = amounts.absence + amounts.insurance + amounts.housingFund + amounts.tax;
    if (Math.round(deduction * 100) > gross) issues.push('扣款超过应发');
    return { ...amounts, month, employeeId: employee?.id || '', employeeName: employee?.name || String(values[1] || ''), note: String(values[keys.length + 2] || ''), row: index + 2, issues };
  });
}
export async function readPayrollWorkbook(file: File, employees: Parameters<typeof validatePayrollRows>[1], records: PayrollRecord[]) {
  if (file.size > 5 * 1024 * 1024) throw new Error('文件不能超过5MB');
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet = workbook.worksheets[0];
  if (!sheet || sheet.rowCount > 201) throw new Error('请选择最多200条的工资表');
  const rows: unknown[][] = [];
  sheet.eachRow(row => rows.push(payrollHeaders.map((_, index) => row.getCell(index + 1).value)));
  return validatePayrollRows(rows, employees, records);
}
export async function downloadPayrollTemplate() {
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('工资导入');
  sheet.addRow(payrollHeaders);
  sheet.columns.forEach(column => { column.width = 18; });
  sheet.getRow(1).font = { bold: true };
  const buffer = await workbook.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a'); a.href = url; a.download = '工资导入模板.xlsx'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
