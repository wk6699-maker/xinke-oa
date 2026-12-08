import { describe, expect, it } from 'vitest';
import { payrollExpenseSummary, payrollPaidSummary } from '../../src/services/payrollExpenseSummary';
import type { PayrollPayment, PayrollRecord } from '../../src/types/payroll';

const payment = (overrides: Partial<PayrollPayment> = {}): PayrollPayment => ({
  id: 'payment', version: 1, amount: 0, date: '2026-11-20', method: '银行转账',
  accountId: 'account', note: '', attachments: [], operatorId: 'finance',
  operatorName: '财务', createdAt: '2026-11-20T00:00:00.000Z', status: 'pending', ...overrides,
});

const record = (overrides: Partial<PayrollRecord> = {}): PayrollRecord => ({
  id: 'salary', version: 1, employeeId: 'employee', employeeName: '员工',
  month: '2026-11', note: '', base: 1000, performance: 0, allowance: 0,
  bonus: 0, other: 0, absence: 100, insurance: 50, housingFund: 50, tax: 20,
  gross: 1000, deduction: 220, net: 780, status: 'draft', operatorName: '财务',
  paymentRecords: [], ...overrides,
});

describe('总览工资费用', () => {
  it('零明细的草稿不计入工资费用，也不产生已发放金额', () => {
    const draft = record({ status: 'draft', paymentRecords: [] });
    expect(payrollExpenseSummary([draft])).toBe(0);
    expect(payrollPaidSummary([draft])).toBe(0);
  });
  it('有明细未核实完的工资仍按应计全额计入，不因未付清而整条消失', () => {
    const partiallyPaid = record({
      status: 'unpaid',
      paymentRecords: [
        payment({ id: 'p1', amount: 400, status: 'verified' }),
        payment({ id: 'p2', amount: 300, status: 'pending' }),
      ],
    });
    expect(payrollExpenseSummary([partiallyPaid])).toBe(900);
  });
});

describe('已发放工资', () => {
  it('只累加已核实明细，部分发放如实显示为已发的那几笔之和', () => {
    const partiallyPaid = record({
      status: 'unpaid',
      paymentRecords: [
        payment({ id: 'p1', amount: 400, status: 'verified' }),
        payment({ id: 'p2', amount: 300, status: 'pending' }),
      ],
    });
    expect(payrollPaidSummary([partiallyPaid])).toBe(400);
  });
  it('明细全部核实时，已发放工资是全部已核实明细之和', () => {
    const settled = record({
      status: 'paid',
      paymentRecords: [
        payment({ id: 'p1', amount: 400, status: 'verified' }),
        payment({ id: 'p2', amount: 380, status: 'verified' }),
      ],
    });
    expect(payrollExpenseSummary([settled])).toBe(900);
    expect(payrollPaidSummary([settled])).toBe(780);
  });
  it('明细被驳回时，驳回那笔既不计入已发放，也不影响工资费用的应计全额', () => {
    const withRejected = record({
      status: 'unpaid',
      paymentRecords: [
        payment({ id: 'p1', amount: 400, status: 'verified' }),
        payment({ id: 'p2', amount: 300, status: 'rejected', rejectionReason: '凭证缺失' }),
      ],
    });
    expect(payrollExpenseSummary([withRejected])).toBe(900);
    expect(payrollPaidSummary([withRejected])).toBe(400);
  });
  it('按工资所属月份筛选，不使用付款日期；月内日期包含该月工资', () => {
    const records = [
      record({ month: '2026-10', status: 'paid', paymentRecords: [payment({ amount: 780, status: 'verified' })] }),
      record({ month: '2026-11', status: 'paid', paymentRecords: [payment({ amount: 780, status: 'verified', date: '2026-12-01' })] }),
      record({ month: '2026-12', status: 'draft' }),
    ];
    expect(payrollExpenseSummary(records, '2026-11-15', '2026-11-17')).toBe(900);
    expect(payrollExpenseSummary(records, '', '2026-10-31')).toBe(900);
    expect(payrollExpenseSummary(records, '2027-01-01')).toBe(0);
  });
  it('空数据为零，金额按分累计', () => {
    expect(payrollExpenseSummary([])).toBe(0);
    expect(payrollPaidSummary([])).toBe(0);
    expect(payrollExpenseSummary([
      record({ gross: 0.3, absence: 0.1, status: 'unpaid' }),
      record({ gross: 0.2, absence: 0.1, status: 'unpaid' }),
    ])).toBe(0.3);
    expect(payrollPaidSummary([
      record({ paymentRecords: [payment({ amount: 0.1, status: 'verified' })] }),
      record({ paymentRecords: [payment({ amount: 0.2, status: 'verified' })] }),
    ])).toBe(0.3);
  });
});

// 旧模型记录：记录级 paid，但一条明细都没有，发放事实落在记录自己身上。
// 这个形状是线上真实数据，不是构造出来的极端值——工厂默认 paymentRecords: [] 曾把这条路径漏掉。
const legacyPaid = (overrides: Partial<PayrollRecord> = {}): PayrollRecord => {
  const { paymentRecords: _omitted, ...rest } = record({ status: 'paid', net: 780, ...overrides });
  return rest as PayrollRecord;
};

describe('旧模型已发放记录（没有 paymentRecords）', () => {
  it('不抛错，且按记录级已发放的实发金额计入已发放工资，不是返回 0', () => {
    const legacy = legacyPaid();
    expect(legacy).not.toHaveProperty('paymentRecords');
    expect(() => payrollPaidSummary([legacy])).not.toThrow();
    expect(payrollPaidSummary([legacy])).toBe(780);
  });
  it('工资费用口径本来就不碰明细，老记录同样按应计全额计入', () => {
    expect(payrollExpenseSummary([legacyPaid()])).toBe(900);
  });
  it('与归一化后的同一记录算出的已发放金额一致，不会重复计也不会少计', () => {
    // 服务端归一化会给老记录补一笔 amount = net、status = verified 的 legacy 明细。
    const healed = record({ status: 'paid', net: 780, paymentRecords: [payment({ id: 'legacy', amount: 780, status: 'verified' })] });
    expect(payrollPaidSummary([legacyPaid()])).toBe(payrollPaidSummary([healed]));
  });
  it('未发放的老记录没有明细时仍计 0，不能凭空算成已发放', () => {
    expect(payrollPaidSummary([legacyPaid({ status: 'draft' })])).toBe(0);
    expect(payrollPaidSummary([legacyPaid({ status: 'unpaid' })])).toBe(0);
  });
  it('票面复现输入：老记录 net 11000 计为 11000（修复前抛 TypeError，即便不崩也是 0）', () => {
    const reproduced = { id: 'r1', status: 'paid', net: 11000, gross: 11500, deduction: 500, month: '2026-09' } as PayrollRecord;
    expect(payrollPaidSummary([reproduced])).toBe(11000);
  });
  it('老记录与正常记录混在一张表里时各自按自己的口径累加', () => {
    const healed = record({ status: 'paid', paymentRecords: [payment({ id: 'p1', amount: 400, status: 'verified' })] });
    expect(payrollPaidSummary([legacyPaid({ net: 780 }), healed])).toBe(1180);
  });
});
