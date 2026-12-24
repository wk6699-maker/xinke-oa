import { describe, expect, it } from 'vitest';
import { payrollFundsCommand } from '../../server/payroll-funds-command.mjs';
import { payrollPaymentView } from '../../server/payroll-payments.mjs';
import { protectReconciledFundsHistory } from '../../server/funds-history.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';

const proof = [{ id: 'upload-abc123.png', name: 'proof.png', url: '/uploads/upload-abc123.png' }];

const fixture = () => ({
  users: [
    { id: 'admin', name: 'Admin', role: '管理员', status: '正常' },
    { id: 'other', name: 'Other', role: '管理员', status: '正常' },
    { id: 'clerk', name: 'Clerk', role: '财务', status: '正常', permissionGroupId: 'clerk-group' },
  ],
  permissionGroups: [{ id: 'clerk-group', name: '财务组', permissions: ['payroll'] }],
  payroll: { records: [{ id: 'salary', status: 'draft', version: 1, net: 100, employeeId: 'admin', employeeName: 'Admin', month: '2026-11', paymentRecords: [] }] },
  funds: {
    schemaVersion: 1, version: 1,
    accounts: [
      { id: 'cash', name: 'cash', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 100000, grants: [] },
      { id: 'bank', name: 'bank', kind: 'bank', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 100000, grants: [] },
    ],
    entries: [], events: [], audit: [], operations: {},
  },
});

// 指纹由服务端从记录算出，测试按同一入口取，避免把实现细节写死进用例。
const register = (payload: any, extra: Record<string, unknown> = {}, actor = 'admin') => ({
  type: 'payroll.payment.register',
  operationId: `op-${Math.random().toString(36).slice(2)}`,
  ...{ },
  data: {
    id: 'salary',
    fingerprint: payrollPaymentView(payload, actor, 'salary').fingerprint,
    amount: 40, date: '2026-11-15', method: '现金', accountId: 'cash', note: '', attachments: proof,
    ...extra,
  },
});

describe('payroll installment payments', () => {
  it('registers one installment with its own amount, date, method, account, attachments and operator', () => {
    const state = fixture();
    const before = structuredClone(state);
    const result = payrollFundsCommand(state, 'admin', register(state, { amount: 40, note: '第一笔' }));
    expect(state).toEqual(before);
    expect(result.replay).toBe(false);
    const record = result.payload.payroll.records[0];
    expect(record.paymentRecords).toHaveLength(1);
    expect(record.paymentRecords[0]).toMatchObject({
      amount: 40, date: '2026-11-15', method: '现金', accountId: 'cash', note: '第一笔',
      operatorId: 'admin', operatorName: 'Admin', status: 'verified', version: 1,
    });
    expect(record.paymentRecords[0].id).toBe(result.result.id);
    expect(record.paymentRecords[0].attachments).toEqual(proof);
    // 票 26：付款明细上下文直接带上账户名称，弹窗「方式」列显示真实账户。
    expect(payrollPaymentView(result.payload, 'admin', 'salary').history[0]).toMatchObject({ accountId: 'cash', accountName: 'cash' });
    // 票 04：登记保存即入账——同一次提交里写资金分录，记录级状态按笔级重算，版本跟着推进。
    expect(result.payload.funds.entries).toEqual([expect.objectContaining({ accountId: 'cash', amountMinor: -4000, kind: 'expense' })]);
    expect(result.payload.funds.events).toEqual([expect.objectContaining({ sourceType: 'payrollPayment', direction: 'out', amountMinor: 4000 })]);
    // 票 04：登记即入账只推进付款明细；40/100 还是部分发放，记录级状态仍是未付清。
    expect(record.status).toBe('unpaid');
    expect(record.version).toBe(2);
  });

  it('rejects amounts over the unpaid remainder, non-positive amounts, mismatched methods and dates before the account opening', () => {
    for (const [extra, message] of [
      [{ amount: 100.01 }, '不得超过未付金额'],
      [{ amount: 0 }, '须大于零'],
      [{ amount: -5 }, '须大于零'],
      [{ amount: 0.001 }, '最多两位小数'],
      [{ method: '银行转账' }, '账户与付款方式不一致'],
      [{ method: '赊账' }, '实际付款方式'],
      [{ date: '2026-10-31' }, '不能早于账户期初日期'],
      [{ date: '2026-13-01' }, '付款日期不正确'],
      [{ attachments: [] }, '凭证'],
      [{ note: 'x'.repeat(501) }, '500'],
    ] as const) {
      const state = fixture();
      const before = structuredClone(state);
      expect(() => payrollFundsCommand(state, 'admin', register(state, extra)), JSON.stringify(extra)).toThrow(message);
      expect(state).toEqual(before);
    }
  });

  it('keeps the registered total within the net wage across several installments', () => {
    let state = fixture();
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 60 })).payload;
    expect(() => payrollFundsCommand(state, 'admin', register(state, { amount: 40.01 }))).toThrow('不得超过未付金额');
    const context = payrollPaymentView(state, 'admin', 'salary');
    expect(context).toMatchObject({ amountMinor: 10000, paidMinor: 6000, remainingMinor: 4000 });
    const second = payrollFundsCommand(state, 'admin', register(state, { amount: 40, date: '2026-11-16' }));
    expect(second.payload.payroll.records[0].paymentRecords.map((payment: { amount: number }) => payment.amount)).toEqual([60, 40]);
    expect(payrollPaymentView(second.payload, 'admin', 'salary')).toMatchObject({ paidMinor: 10000, remainingMinor: 0 });
  });

  it('replays the same operation id without writing a second installment and rejects a reused id for another request', () => {
    const state = fixture();
    const command = register(state, { amount: 30 });
    const first = payrollFundsCommand(state, 'admin', command);
    const replay = payrollFundsCommand(first.payload, 'admin', command);
    expect(replay.replay).toBe(true);
    expect(replay.payload.payroll.records[0].paymentRecords).toHaveLength(1);
    expect(() => payrollFundsCommand(first.payload, 'admin', { ...command, data: { ...command.data, amount: 20 } })).toThrow('操作ID已用于不同请求');
  });

  it('rejects a stale fingerprint so a changed wage cannot silently take a payment', () => {
    const state = fixture();
    const command = register(state);
    state.payroll.records[0].net = 200;
    expect(() => payrollFundsCommand(state, 'admin', command)).toThrow('已变化');
  });

  it('refuses registration without the payroll payment permission', () => {
    const state = fixture();
    expect(() => payrollFundsCommand(state, 'clerk', register(state, {}, 'clerk'))).toThrow('FORBIDDEN');
    expect(state.payroll.records[0].paymentRecords).toEqual([]);
  });

  it('posts each installment immediately and never exposes it in the reconciliation list', () => {
    let state = fixture();
    const first = payrollFundsCommand(state, 'admin', register(state, { amount: 60 }));
    state = first.payload;
    expect(state.payroll.records[0].paymentRecords.map((payment: { status: string }) => payment.status)).toEqual(['verified']);
    expect(state.funds.entries).toEqual([expect.objectContaining({ accountId: 'cash', amountMinor: -6000 })]);
    // 登记第二笔：收付保护不得把登记判成篡改。
    const second = payrollFundsCommand(state, 'admin', register(state, { amount: 40, date: '2026-11-16' }));
    expect(second.payload.payroll.records[0].paymentRecords).toHaveLength(2);
    expect(second.payload.payroll.records[0].status).toBe('paid');
    expect(second.payload.funds.entries).toHaveLength(2);
    // 第一笔的证据仍在保护区里，且指纹与事件里存的一致。
    const stored = second.payload.funds.events.find((event: { sourceType: string }) => event.sourceType === 'payrollPayment');
    expect(stored.evidenceFingerprint).toBeTruthy();
    expect(() => protectReconciledFundsHistory(second.payload, structuredClone(second.payload))).not.toThrow();
  });

  it('keeps a posted installment evidence stable when record-level display fields change', () => {
    // 证据只收这一笔自己的事实：改员工名、月份、单号都不该动已核实那一笔的指纹，
    // 否则改工资数据会被收付保护误判成篡改已入账付款。
    let state = fixture();
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 60 })).payload;
    const stored = state.funds.events.find((event: { sourceType: string }) => event.sourceType === 'payrollPayment');
    expect(stored.evidenceFingerprint).toBeTruthy();
    const record = state.payroll.records[0];
    record.employeeName = '改名后的员工';
    record.month = '2026-12';
    record.recordNumber = 'GZ-20261209-00001';
    // 明细自己身上会变、但属于「事后状态」的字段同样不能进证据：单号由发号器补、版本每次落笔都加一。
    Object.assign(record.paymentRecords[0], { recordNumber: 'FK-20261209-00001', version: 9 });
    expect(() => protectReconciledFundsHistory(state, structuredClone(state))).not.toThrow();
    // 反过来，动这一笔自己的金额必须被挡住。
    const tampered = structuredClone(state);
    tampered.payroll.records[0].paymentRecords[0].amount = 30;
    expect(() => protectReconciledFundsHistory(state, tampered)).toThrow('不可直接修改或删除');
  });

  it('marks the record paid as soon as its registered installments are all posted', () => {
    let state = fixture();
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 60 })).payload;
    // 第一笔登记即入账，但 60/100 未付清：记录级状态仍是未付清，未付余额 40。
    expect(state.payroll.records[0].status).toBe('unpaid');
    expect(payrollPaymentView(state, 'admin', 'salary')).toMatchObject({ paidMinor: 6000, remainingMinor: 4000 });
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 40, date: '2026-11-16' })).payload;
    expect(state.payroll.records[0].status).toBe('paid');
    expect(payrollPaymentView(state, 'admin', 'salary')).toMatchObject({ paidMinor: 10000, remainingMinor: 0 });
    expect(state.payroll.records[0].paymentRecords.every((payment: { status: string }) => payment.status === 'verified')).toBe(true);
    // 同一笔工资的两笔付款各有一条证据，来源 key 与指纹互不相同（不是被合成一条）。
    const events = state.funds.events.filter((event: { sourceType: string }) => event.sourceType === 'payrollPayment');
    expect(events).toHaveLength(2);
    const paymentIds = state.payroll.records[0].paymentRecords.map((payment: { id: string }) => payment.id);
    expect(events.map((event: { sourceId: string }) => event.sourceId).sort()).toEqual(paymentIds.map((id: string) => `payroll:salary:${id}`).sort());
    expect(new Set(events.map((event: { evidenceFingerprint: string }) => event.evidenceFingerprint)).size).toBe(2);
    expect(state.funds.entries).toHaveLength(2);
  });

  it('keeps every posted installment evidence in the guard when a third installment is registered afterwards', () => {
    let state = fixture();
    state.payroll.records[0].net = 100;
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 20 })).payload;
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 40, date: '2026-11-16' })).payload;
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 40, date: '2026-11-17' })).payload;
    expect(state.payroll.records[0].paymentRecords).toHaveLength(3);
    expect(state.payroll.records[0].status).toBe('paid');
    expect(state.funds.events.filter((event: { sourceType: string }) => event.sourceType === 'payrollPayment')).toHaveLength(3);
    expect(state.funds.entries).toHaveLength(3);
    // 保护区认可已入账的三笔：同一份状态再走一遍保护不抛错。
    expect(() => protectReconciledFundsHistory(state, structuredClone(state))).not.toThrow();
  });
});

describe('票 07：工资付款明细可改可删，账户流水同步', () => {
  const edit = (payload: any, paymentId: string, extra: Record<string, unknown> = {}, actor = 'admin') => ({
    type: 'payroll.payment.edit', operationId: `edit-${Math.random().toString(36).slice(2)}`,
    data: { id: 'salary', paymentId, fingerprint: payrollPaymentView(payload, actor, 'salary').fingerprint, amount: 40, date: '2026-11-15', method: '现金', accountId: 'cash', note: '', attachments: proof, ...extra },
  });
  const remove = (payload: any, paymentId: string, actor = 'admin') => ({
    type: 'payroll.payment.delete', operationId: `del-${Math.random().toString(36).slice(2)}`,
    data: { id: 'salary', paymentId, fingerprint: payrollPaymentView(payload, actor, 'salary').fingerprint },
  });

  it('修改一笔已入账付款：原事件作废、新事件按新值，余额差等于新值减原值', () => {
    let state = fixture();
    const first = payrollFundsCommand(state, 'admin', register(state, { amount: 40 }));
    state = first.payload;
    const paymentId = first.result.id;
    const beforeBalance = fundsBalanceMinor(state, 'cash');
    // 改成 30 元、换到银行账户、换日期、换方式。
    const edited = payrollFundsCommand(state, 'admin', edit(state, paymentId, { amount: 30, date: '2026-11-20', method: '银行转账', accountId: 'bank' }));
    const events = edited.payload.funds.events;
    expect(events).toHaveLength(2);
    expect(events[0].voided).toBe(true);
    expect(events[1].voided).toBeUndefined();
    expect(events[1]).toMatchObject({ sourceType: 'payrollPayment', amountMinor: 3000, occurredOn: '2026-11-20', method: '银行转账' });
    // 原账户恢复 40 元，新账户扣 30 元。
    expect(fundsBalanceMinor(edited.payload, 'cash')).toBe(beforeBalance + 4000);
    expect(fundsBalanceMinor(edited.payload, 'bank')).toBe(100000 - 3000);
    expect(edited.payload.payroll.records[0].paymentRecords).toHaveLength(1);
    expect(edited.payload.payroll.records[0].paymentRecords[0]).toMatchObject({ id: paymentId, amount: 30, date: '2026-11-20', method: '银行转账', accountId: 'bank', status: 'verified' });
    // 汇总重算：30/100 未付清。
    expect(payrollPaymentView(edited.payload, 'admin', 'salary')).toMatchObject({ paidMinor: 3000, remainingMinor: 7000 });
    expect(edited.payload.payroll.records[0].status).toBe('unpaid');
  });

  it('删除一笔已入账付款：分录作废、余额恢复、记录回到草稿', () => {
    let state = fixture();
    const first = payrollFundsCommand(state, 'admin', register(state, { amount: 40 }));
    state = first.payload;
    const paymentId = first.result.id;
    const command = remove(state, paymentId);
    const deleted = payrollFundsCommand(state, 'admin', command);
    expect(deleted.payload.funds.events[0].voided).toBe(true);
    expect(deleted.payload.funds.entries.every((entry: any) => entry.voided)).toBe(true);
    expect(fundsBalanceMinor(deleted.payload, 'cash')).toBe(100000);
    expect(deleted.payload.payroll.records[0].paymentRecords).toEqual([]);
    expect(deleted.payload.payroll.records[0].status).toBe('draft');
    expect(payrollPaymentView(deleted.payload, 'admin', 'salary')).toMatchObject({ paidMinor: 0, remainingMinor: 10000 });
    // 重放同一删除命令（同一 operationId）不重复作废。
    const replay = payrollFundsCommand(deleted.payload, 'admin', command);
    expect(replay.replay).toBe(true);
    expect(replay.payload.funds.events).toHaveLength(1);
  });

  it('修改后余额为负被拒，缺权限被拒', () => {
    const state = fixture();
    const first = payrollFundsCommand(state, 'admin', register(state, { amount: 40 }));
    const paymentId = first.result.id;
    const before = structuredClone(first.payload);
    // 把账户余额改到不够：修改时原事件作废后余额不足，整个操作失败。
    const poor = structuredClone(first.payload);
    poor.funds.accounts[0].openingBalanceMinor = 1000; // 40 元付款已让余额 600；再改大金额到 90 会超
    expect(() => payrollFundsCommand(poor, 'admin', edit(poor, paymentId, { amount: 90 }))).toThrow('余额不足');
    expect(poor.payroll.records[0].paymentRecords[0].amount).toBe(40);
    // clerk 只有 payroll 权限，没有 payrollEdit / payrollDelete。
    expect(() => payrollFundsCommand(first.payload, 'clerk', edit(first.payload, paymentId))).toThrow('FORBIDDEN');
    expect(() => payrollFundsCommand(first.payload, 'clerk', remove(first.payload, paymentId))).toThrow('FORBIDDEN');
    expect(first.payload).toEqual(before);
  });
});
