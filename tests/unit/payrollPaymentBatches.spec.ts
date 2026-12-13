import { describe, expect, it } from 'vitest';
import { payrollExportCsv, payrollExportHeaders, payrollExportRows } from '../../src/services/payrollWorkbook';
import { payrollPaymentDateLabel } from '../../src/services/payrollPayments';
import { payrollPayslipHtml } from '../../src/services/payrollPayslip';
import type { PayrollPayment, PayrollRecord } from '../../src/types/payroll';

const payment = (overrides: Partial<PayrollPayment> = {}): PayrollPayment => ({
  id: 'payment', version: 1, amount: 0, date: '2026-11-20', method: '银行转账',
  accountId: 'account-bank', note: '', attachments: [], operatorId: 'finance',
  operatorName: '财务', createdAt: '2026-11-20T02:00:00.000Z', status: 'pending', ...overrides,
});

const record = (overrides: Partial<PayrollRecord> = {}): PayrollRecord => ({
  id: 'salary', version: 1, employeeId: 'employee', employeeName: '王科',
  month: '2026-11', note: '', base: 8000, performance: 0, allowance: 0,
  bonus: 0, other: 0, absence: 200, insurance: 0, housingFund: 0, tax: 0,
  gross: 8000, deduction: 200, net: 7800, status: 'draft', operatorName: '财务',
  recordNumber: 'GZ-202611-00001', paymentRecords: [], ...overrides,
});

const accountNames = { 'account-bank': '工行基本户', 'account-cash': '备用金' };

describe('工资条详情的发放日期与笔数', () => {
  it('没有付款明细时显示占位符，而不是「共 0 笔」', () => {
    expect(payrollPaymentDateLabel(record())).toBe('—');
  });
  it('有多笔时显示最近一笔日期与笔数', () => {
    const paid = record({
      status: 'unpaid',
      paymentRecords: [
        payment({ id: 'p1', amount: 3000, date: '2026-11-10', status: 'verified' }),
        payment({ id: 'p2', amount: 2000, date: '2026-11-25' }),
      ],
    });
    expect(payrollPaymentDateLabel(paid)).toBe('2026-11-25 · 共 2 笔');
  });
  it('日期相同则按登记时间取最近的一笔', () => {
    const sameDay = record({
      status: 'unpaid',
      paymentRecords: [
        payment({ id: 'p1', amount: 1000, date: '2026-11-20', createdAt: '2026-11-20T01:00:00.000Z' }),
        payment({ id: 'p2', amount: 2000, date: '2026-11-20', createdAt: '2026-11-20T09:00:00.000Z' }),
      ],
    });
    expect(payrollPaymentDateLabel(sameDay)).toBe('2026-11-20 · 共 2 笔');
  });
});

describe('工资导出按批次展开', () => {
  it('表头把付款列与工资列集中在一处', () => {
    expect(payrollExportHeaders).toEqual([
      '记录编号', '姓名', '应发', '缺勤', '实发',
      '批次序号', '付款日期', '付款金额', '付款方式', '付款账户', '付款单号', '批次状态',
    ]);
  });
  it('多笔付款展开成多行，最近的批次排在最上面', () => {
    const paid = record({
      status: 'unpaid',
      paymentRecords: [
        payment({ id: 'p1', amount: 3000, date: '2026-11-10', status: 'verified', recordNumber: 'FK-202611-00001' }),
        payment({ id: 'p2', amount: 2000, date: '2026-11-25', status: 'rejected', recordNumber: 'FK-202611-00002', rejectionReason: '账户信息有误' }),
      ],
    });
    const rows = payrollExportRows([paid], { accountNames });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual([
      'GZ-202611-00001', '王科', '8000.00', '200.00', '7800.00',
      '1', '2026-11-25', '2000.00', '银行转账', '工行基本户', 'FK-202611-00002', '已驳回',
    ]);
    expect(rows[1][5]).toBe('2');
    expect(rows[1][6]).toBe('2026-11-10');
    expect(rows[1][7]).toBe('3000.00');
    expect(rows[1][11]).toBe('已核实');
  });
  it('没有明细的记录仍占一行，付款列留空', () => {
    const rows = payrollExportRows([record()], { accountNames });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual([
      'GZ-202611-00001', '王科', '8000.00', '200.00', '7800.00',
      '', '', '', '', '', '', '',
    ]);
  });
  it('单笔付款就是一行，批次序号为 1', () => {
    const rows = payrollExportRows([record({ status: 'paid', paymentRecords: [payment({ id: 'p1', amount: 7800, status: 'verified' })] })], { accountNames });
    expect(rows).toHaveLength(1);
    expect(rows[0][5]).toBe('1');
    expect(rows[0][11]).toBe('已核实');
  });
  it('账户名未知时退回账户标识，不让付款账户空着', () => {
    const rows = payrollExportRows([record({ paymentRecords: [payment({ id: 'p1', amount: 1000, accountId: 'account-unknown' })] })]);
    expect(rows[0][9]).toBe('account-unknown');
  });
  it('CSV 文本带表头，姓名里的公式前缀被转义', () => {
    const csv = payrollExportCsv([record({ employeeName: '=1+1', paymentRecords: [payment({ id: 'p1', amount: 1000 })] })], { accountNames });
    const lines = csv.split('\r\n');
    expect(lines[0].split(',')[0]).toBe('"记录编号"');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('"\'=1+1"');
    expect(lines[1]).toContain('"待核实"');
  });
});

describe('工资条打印按批次展开', () => {
  it('列出全部付款批次，每笔一行带日期、金额、方式、单号', () => {
    const paid = record({
      status: 'unpaid',
      paymentRecords: [
        payment({ id: 'p1', amount: 3000, date: '2026-11-10', method: '银行转账', status: 'verified', recordNumber: 'FK-202611-00001' }),
        payment({ id: 'p2', amount: 2000, date: '2026-11-25', method: '现金', accountId: 'account-cash', recordNumber: 'FK-202611-00002' }),
      ],
    });
    const html = payrollPayslipHtml(paid, { accountNames, printedAt: new Date('2026-12-01T00:00:00.000Z') });
    expect(html).toContain('付款批次');
    // 两笔各占一行，最近的批次在前。
    expect(html.indexOf('FK-202611-00002')).toBeLessThan(html.indexOf('FK-202611-00001'));
    expect(html).toContain('2026-11-25');
    expect(html).toContain('2000.00');
    expect(html).toContain('现金');
    expect(html).toContain('2026-11-10');
    expect(html).toContain('3000.00');
    expect(html).toContain('银行转账');
  });
  it('合计行给出已登记合计，未登记余额单独显示', () => {
    const partially = record({ status: 'unpaid', paymentRecords: [payment({ id: 'p1', amount: 3000, status: 'verified' })] });
    const html = payrollPayslipHtml(partially, { accountNames });
    expect(html).toContain('已登记合计');
    expect(html).toContain('3000.00');
    expect(html).toContain('未登记余额');
    expect(html).toContain('4800.00');
  });
  it('没有付款明细时说明尚未登记，不显示未登记余额的零值行', () => {
    const html = payrollPayslipHtml(record(), { accountNames });
    expect(html).toContain('尚未登记付款');
    expect(html).not.toContain('未登记余额');
  });
  it('批次状态与驳回原因一起打印，外部文字转义', () => {
    const rejected = record({
      status: 'unpaid',
      employeeName: '<script>alert(1)</script>',
      paymentRecords: [payment({ id: 'p1', amount: 1000, status: 'rejected', rejectionReason: '账户信息有误' })],
    });
    const html = payrollPayslipHtml(rejected, { accountNames });
    expect(html).toContain('已驳回');
    expect(html).toContain('账户信息有误');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });
});
