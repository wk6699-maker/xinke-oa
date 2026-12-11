import { describe, expect, it } from 'vitest';
import { payrollFundsCommand } from '../../server/payroll-funds-command.mjs';
import { payrollPaymentView } from '../../server/payroll-payments.mjs';
import { fundsHistoryView, previewFundsHistory, reconcileFundsHistory, rejectSubmittedPayment } from '../../server/funds-history.mjs';

const proof = [{ id: 'upload-abc123.png', name: 'proof.png', url: '/uploads/upload-abc123.png' }];

// 旧模型的「已发放」记录：记录级 paid，但一条付款明细都没有，发放信息落在记录自己身上。
const legacyRecord = (extra: Record<string, unknown> = {}) => ({
  id: 'legacy-salary', status: 'paid', version: 4, net: 8000, gross: 8900, deduction: 900,
  employeeId: 'admin', employeeName: 'Admin', month: '2026-09',
  paymentDate: '2026-10-08', method: '现金', accountId: 'cash', paidBy: 'admin',
  operatorId: 'admin', operatorName: 'Admin', createdAt: '2026-09-30T02:00:00.000Z',
  updatedAt: '2026-10-08T06:00:00.000Z', ...extra,
});

const fixture = (records: unknown[] = [legacyRecord()]) => ({
  users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }],
  employees: ['Admin'],
  permissionGroups: [],
  payroll: { records },
  funds: {
    schemaVersion: 1, version: 1,
    accounts: [{ id: 'cash', name: 'cash', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 100000000, grants: [] }],
    entries: [], events: [], audit: [], operations: {},
  },
});

// 任意一条工资命令都会先跑归一化；这里用「新增一条无关草稿」当探针命令，避免改动历史记录本身。
const probeCommand = (month = '2026-12') => ({
  type: 'save',
  data: {
    employeeId: 'admin', month, base: 1000, performance: 0, allowance: 0, bonus: 0,
    other: 0, absence: 0, insurance: 0, housingFund: 0, tax: 0, note: '',
  },
});

const legacyRecordOf = (payload: any, id = 'legacy-salary') => payload.payroll.records.find((item: any) => item.id === id);
const legacyPayments = (payload: any, id = 'legacy-salary') => legacyRecordOf(payload, id)?.paymentRecords || [];
const salaryRows = (rows: any[]) => rows.filter((row: any) => row.sourceType === 'payrollPayment');

describe('historical paid payroll records get one verified installment', () => {
  it('backfills a single verified installment carrying the original amount, date, method and account', () => {
    const state = fixture();
    const before = structuredClone(state);
    const result = payrollFundsCommand(state, 'admin', probeCommand());
    // 归一化不改调用方手里那份状态。
    expect(state).toEqual(before);
    const payments = legacyPayments(result.payload);
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({
      id: 'legacy', amount: 8000, date: '2026-10-08', method: '现金', accountId: 'cash',
      status: 'verified', verifiedBy: 'admin', verifiedAt: '2026-10-08T06:00:00.000Z', version: 1,
    });
    // 记录级按笔级重算：一笔已核实就是已发放。
    expect(legacyRecordOf(result.payload).status).toBe('paid');
  });

  it('carries the same evidence fingerprint the funds history preview computes for that installment', () => {
    const healed = payrollFundsCommand(fixture(), 'admin', probeCommand()).payload;
    const payment = legacyPayments(healed)[0];
    const evidence = previewFundsHistory(healed, { includePosted: true }).pending
      .find((item: any) => item.sourceId === 'payroll:legacy-salary:legacy');
    expect(payment.evidenceFingerprint).toBe(evidence.fingerprint);
    expect(payment.evidenceFingerprint).toMatch(/^[0-9a-f]{64}$/);
    // 补出来的笔必须字段齐全，preview 不能给它打任何证据缺口标记。
    expect(evidence.issues).toEqual([]);
  });

  it('does not backfill a second installment when the command runs again', () => {
    const once = payrollFundsCommand(fixture(), 'admin', probeCommand('2026-12')).payload;
    const twice = payrollFundsCommand(once, 'admin', probeCommand('2027-01')).payload;
    expect(legacyPayments(twice)).toHaveLength(1);
    expect(legacyPayments(twice)[0]).toEqual(legacyPayments(once)[0]);
    // 已经补过的记录不再被改写，连版本都不动。
    expect(legacyRecordOf(twice)).toEqual(legacyRecordOf(once));
  });

  it('leaves paid records that already carry installments untouched', () => {
    const existing = { id: 'part', version: 2, amount: 8000, date: '2026-10-08', method: '现金', accountId: 'cash', note: '手工登记', attachments: [], operatorId: 'admin', operatorName: 'Admin', createdAt: '2026-10-08T06:00:00.000Z', status: 'verified' };
    const state = fixture([legacyRecord({ paymentRecords: [existing] })]);
    const result = payrollFundsCommand(state, 'admin', probeCommand());
    expect(legacyPayments(result.payload)).toEqual([existing]);
  });

  it('leaves records that are not paid untouched', () => {
    for (const status of ['draft', 'unpaid']) {
      const state = fixture([legacyRecord({ status })]);
      const result = payrollFundsCommand(state, 'admin', probeCommand());
      expect(legacyPayments(result.payload), status).toEqual([]);
    }
  });

  it('runs before the command is validated, so a legacy paid record can no longer be edited or deleted as if it were a draft', () => {
    // 归一化之前，这条记录在新模型里算「草稿」：删除会通过校验把历史已发放记录整条删掉，
    // 保存会通过校验把它重建、连实发金额一起覆盖。两条都必须被归一化后的记录级状态挡住。
    const state = fixture();
    expect(() => payrollFundsCommand(state, 'admin', { type: 'delete', id: 'legacy-salary', version: 4 })).toThrow('已登记付款的工资不可删除');
    expect(() => payrollFundsCommand(state, 'admin', { type: 'save', id: 'legacy-salary', version: 4, data: { ...probeCommand().data, month: '2026-09', base: 1 } })).toThrow('已登记付款的工资不可直接修改');
    // 失败的命令不落库，磁盘状态保持原样。
    expect(legacyPayments(state)).toEqual([]);
  });

  it('backfills before the first command even when that command is a payment registration', () => {
    // 用户看到「未登记 8000」去登记一笔，命令入口先归一化，再按归一化后的记录算未付金额：
    // 历史记录已经全额发放，所以这次登记必须被拒，而不是把同一笔工资再付一遍。
    const state = fixture();
    const command = {
      type: 'payroll.payment.register',
      operationId: 'op-legacy-probe',
      data: { id: 'legacy-salary', fingerprint: payrollPaymentView(state, 'admin', 'legacy-salary').fingerprint, amount: 8000, date: '2026-11-15', method: '现金', accountId: 'cash', note: '', attachments: proof },
    };
    expect(() => payrollFundsCommand(state, 'admin', command)).toThrow('不得超过未付金额');
    // 换个时间点重新拉上下文后，归一化已经生效，未付金额归零。
    const healed = payrollFundsCommand(state, 'admin', probeCommand()).payload;
    expect(payrollPaymentView(healed, 'admin', 'legacy-salary').remainingMinor).toBe(0);
  });

  it('keeps a backfilled legacy installment out of the pending reconciliation list and shows it as verified', () => {
    const healed = payrollFundsCommand(fixture(), 'admin', probeCommand()).payload;
    const view = fundsHistoryView(healed, 'admin');
    // 补出来的这一笔已经是「已核实」，不能再冒到待核实里被核实第二次——那会重复入账。
    expect(salaryRows(view.pending)).toEqual([]);
    const verified = salaryRows(view.verified);
    expect(verified.map((row: any) => row.sourceId)).toEqual(['payroll:legacy-salary:legacy']);
    expect(verified[0]).toMatchObject({ status: 'verified', amountMinor: 800000, occurredOn: '2026-10-08', method: '现金' });
    // 它没有资金事件，撤销核实无从下手，接口要明确告诉前端。
    expect(verified[0].canRevoke).toBe(false);
  });

  it('cannot be reconciled twice through the reconciliation command either', () => {
    const healed = payrollFundsCommand(fixture(), 'admin', probeCommand()).payload;
    const item = previewFundsHistory(healed, { includePosted: true }).pending
      .find((row: any) => row.sourceId === 'payroll:legacy-salary:legacy');
    expect(() => reconcileFundsHistory(healed, 'admin', {
      type: 'funds.reconcile', operationId: 'op-double', version: healed.funds.version, sourceVersion: 1,
      key: item.key, fingerprint: item.fingerprint, reason: '重复核实', verificationAttachments: proof,
      splits: [{ accountId: 'cash', amountMinor: item.amountMinor }],
    })).toThrow('已核实');
    expect(healed.funds.events).toEqual([]);
  });

  it('cannot be rejected either, so one rejection cannot push a historical record back to draft', () => {
    const healed = payrollFundsCommand(fixture(), 'admin', probeCommand()).payload;
    const item = previewFundsHistory(healed, { includePosted: true }).pending
      .find((row: any) => row.sourceId === 'payroll:legacy-salary:legacy');
    // 补出来的这一笔没有资金事件，「已入账不能驳回」那道门拦不住它；
    // 若放行，记录级会按笔级重算成 unpaid，一条驳回就把历史已发放记录打回未付清。
    expect(() => rejectSubmittedPayment(healed, 'admin', {
      type: 'funds.payment.reject', operationId: 'op-reject-legacy', version: healed.funds.version,
      key: item.key, fingerprint: item.fingerprint, reviewVersion: 1, reason: '试驳回',
    })).toThrow('已核实');
    expect(legacyPayments(healed)[0].status).toBe('verified');
    expect(legacyRecordOf(healed).status).toBe('paid');
  });

  it('still offers revoke for installments that do have a posted funds event', () => {
    const state = fixture([legacyRecord({ status: 'draft', paymentDate: undefined, method: undefined, accountId: undefined, paidBy: undefined, net: 100 })]);
    const register = payrollFundsCommand(state, 'admin', {
      type: 'payroll.payment.register',
      operationId: 'op-fresh',
      data: { id: 'legacy-salary', fingerprint: payrollPaymentView(state, 'admin', 'legacy-salary').fingerprint, amount: 100, date: '2026-11-15', method: '现金', accountId: 'cash', note: '', attachments: proof },
    }).payload;
    const pending = salaryRows(fundsHistoryView(register, 'admin').pending);
    expect(pending).toHaveLength(1);
    const verified = reconcileFundsHistory(register, 'admin', {
      type: 'funds.reconcile', operationId: 'op-fresh-verify', version: register.funds.version, sourceVersion: 1,
      key: pending[0].key, fingerprint: pending[0].fingerprint, reason: '核对无误', verificationAttachments: proof,
      splits: [{ accountId: 'cash', amountMinor: pending[0].amountMinor }],
    }).payload;
    const rows = salaryRows(fundsHistoryView(verified, 'admin').verified);
    expect(rows).toHaveLength(1);
    expect(rows[0].canRevoke).toBe(true);
    expect(rows[0].eventId).toBeTruthy();
  });
});

// 旧模型的第二种历史形状：记录级 pending + fundsSubmitted，钱选了账户、填了日期提交到
// 「资金核实」等核实，但还没核实。旧界面把它列在待核实里，旧 funds-history 也认它。
const submittedRecord = (extra: Record<string, unknown> = {}) => ({
  id: 'submitted-salary', status: 'pending', version: 2, net: 3835.19, gross: 4200, deduction: 364.81,
  employeeId: 'admin', employeeName: 'Admin', month: '2026-10',
  paymentDate: '2026-11-05', method: '银行转账', accountId: 'cash', fundsSubmitted: true,
  operatorId: 'admin', operatorName: 'Admin', createdAt: '2026-10-31T02:00:00.000Z',
  updatedAt: '2026-11-05T06:00:00.000Z', ...extra,
});

describe('historical submitted-but-unverified payroll records stay in the pending list', () => {
  it('backfills one pending installment instead of dropping the record out of reconciliation', () => {
    // 不补的话，新模型按笔展开证据，这条记录一笔都没有 → 从待核实清单整体消失，
    // 用户会以为提交给财务的付款凭证丢了。
    const before = previewFundsHistory(fixture([submittedRecord()]), { includePosted: true }).pending;
    expect(salaryRows(before)).toEqual([]);
    const healed = payrollFundsCommand(fixture([submittedRecord()]), 'admin', probeCommand()).payload;
    const payments = legacyPayments(healed, 'submitted-salary');
    expect(payments).toHaveLength(1);
    // 钱还没被财务确认，补出来的必须是 pending；补成 verified 等于凭空替财务核实一笔。
    expect(payments[0]).toMatchObject({
      id: 'legacy', amount: 3835.19, date: '2026-11-05', method: '银行转账', accountId: 'cash',
      status: 'pending', version: 1,
    });
    expect(payments[0].verifiedBy).toBeUndefined();
    expect(payments[0].verifiedAt).toBeUndefined();
    // 记录级按笔级重算：一笔未核实 → 未付清，而不是旧模型那个新模型里不存在的 pending。
    expect(legacyRecordOf(healed, 'submitted-salary').status).toBe('unpaid');
  });

  it('shows up in the pending list with the same fingerprint and no evidence gaps', () => {
    const healed = payrollFundsCommand(fixture([submittedRecord()]), 'admin', probeCommand()).payload;
    const pending = salaryRows(previewFundsHistory(healed, { includePosted: true }).pending);
    expect(pending).toHaveLength(1);
    expect(pending[0].sourceId).toBe('payroll:submitted-salary:legacy');
    expect(pending[0].amountMinor).toBe(383519);
    expect(pending[0].occurredOn).toBe('2026-11-05');
    expect(pending[0].issues).toEqual([]);
    expect(legacyPayments(healed, 'submitted-salary')[0].evidenceFingerprint).toBe(pending[0].fingerprint);
  });

  it('is verified through the normal reconciliation command, which then marks the record paid', () => {
    // 补出来的笔必须是「能被正常核实」的，否则只是把记录从清单里换个地方藏起来。
    const healed = payrollFundsCommand(fixture([submittedRecord()]), 'admin', probeCommand()).payload;
    const item = salaryRows(fundsHistoryView(healed, 'admin').pending)[0];
    const verified = reconcileFundsHistory(healed, 'admin', {
      type: 'funds.reconcile', operationId: 'op-submitted-verify', version: healed.funds.version, sourceVersion: 1,
      key: item.key, fingerprint: item.fingerprint, reason: '核对无误', verificationAttachments: proof,
      splits: [{ accountId: 'cash', amountMinor: item.amountMinor }],
    }).payload;
    expect(salaryRows(fundsHistoryView(verified, 'admin').pending)).toEqual([]);
    expect(legacyRecordOf(verified, 'submitted-salary').status).toBe('paid');
    expect(legacyPayments(verified, 'submitted-salary')[0].status).toBe('verified');
  });

  it('does not backfill a second installment when the command runs again', () => {
    const once = payrollFundsCommand(fixture([submittedRecord()]), 'admin', probeCommand('2026-12')).payload;
    const twice = payrollFundsCommand(once, 'admin', probeCommand('2027-01')).payload;
    expect(legacyPayments(twice, 'submitted-salary')).toHaveLength(1);
    expect(legacyPayments(twice, 'submitted-salary')[0]).toEqual(legacyPayments(once, 'submitted-salary')[0]);
    expect(legacyRecordOf(twice, 'submitted-salary')).toEqual(legacyRecordOf(once, 'submitted-salary'));
  });

  it('leaves pending records that were never submitted to funds alone', () => {
    // 没有提交到资金核实的 pending 不是「已有着落的付款」，补出来会凭空多一条待核实。
    for (const extra of [{ fundsSubmitted: false }, { accountId: undefined }, { fundsSubmitted: undefined, accountId: undefined }]) {
      const healed = payrollFundsCommand(fixture([submittedRecord(extra)]), 'admin', probeCommand()).payload;
      expect(legacyPayments(healed, 'submitted-salary'), JSON.stringify(extra)).toEqual([]);
    }
  });
});
