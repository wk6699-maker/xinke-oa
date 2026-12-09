import { describe, expect, it } from 'vitest';
import { payrollFundsCommand } from '../../server/payroll-funds-command.mjs';
import { payrollPaymentView } from '../../server/payroll-payments.mjs';
import { fundsHistoryView, protectReconciledFundsHistory, reconcileFundsHistory } from '../../server/funds-history.mjs';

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
      operatorId: 'admin', operatorName: 'Admin', status: 'pending', version: 1,
    });
    expect(record.paymentRecords[0].id).toBe(result.result.id);
    expect(record.paymentRecords[0].attachments).toEqual(proof);
    // 登记只写业务状态，不落资金账；记录级状态按笔级重算，版本跟着推进。
    expect(result.payload.funds).toEqual(state.funds);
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

  it('accepts a second installment after the first one is verified, without tripping the reconciled history guard', () => {
    let state = fixture();
    const first = payrollFundsCommand(state, 'admin', register(state, { amount: 60 }));
    state = first.payload;
    const item = fundsHistoryView(state, 'admin').pending.find(row => row.sourceType === 'payrollPayment');
    expect(item).toMatchObject({ amountMinor: 6000, status: 'pending' });
    const verified = reconcileFundsHistory(state, 'admin', {
      type: 'funds.reconcile', operationId: 'verify-first', version: state.funds.version, sourceVersion: 1,
      key: item!.key, fingerprint: item!.fingerprint, reason: '已核对第一笔',
      verificationAttachments: proof, splits: [{ accountId: 'cash', amountMinor: 6000 }],
    });
    state = verified.payload;
    expect(state.payroll.records[0].paymentRecords.map((payment: { status: string }) => payment.status)).toEqual(['verified']);
    // 记录级状态只看已登记的明细：这一笔核实完就是「全部核实」。
    expect(state.payroll.records[0].status).toBe('paid');
    // 已核实第一笔之后登记第二笔：收付保护不得把登记判成篡改。
    const second = payrollFundsCommand(state, 'admin', register(state, { amount: 40, date: '2026-11-16' }));
    expect(second.payload.payroll.records[0].paymentRecords).toHaveLength(2);
    expect(second.payload.payroll.records[0].status).toBe('unpaid');
    // 第一笔的证据仍在保护区里，且指纹与事件里存的一致。
    const stored = second.payload.funds.events.find((event: { sourceType: string }) => event.sourceType === 'payrollPayment');
    expect(stored.evidenceFingerprint).toBeTruthy();
    const sameFingerprint = fundsHistoryView(second.payload, 'admin').verified
      .find(row => row.key === item!.key);
    expect(sameFingerprint!.fingerprint).toBe(stored.evidenceFingerprint);
    const remaining = fundsHistoryView(second.payload, 'admin').pending.filter(row => row.sourceType === 'payrollPayment');
    expect(remaining).toHaveLength(1);
    expect(remaining[0].amountMinor).toBe(4000);
    expect(remaining[0].key).not.toBe(item!.key);
  });

  it('keeps a verified installment evidence stable when record-level display fields change', () => {
    // 证据只收这一笔自己的事实：改员工名、月份、单号都不该动已核实那一笔的指纹，
    // 否则改工资数据会被收付保护误判成篡改已入账付款。
    let state = fixture();
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 60 })).payload;
    const item = fundsHistoryView(state, 'admin').pending.find(row => row.sourceType === 'payrollPayment')!;
    state = reconcileFundsHistory(state, 'admin', {
      type: 'funds.reconcile', operationId: 'verify-display', version: state.funds.version, sourceVersion: 1,
      key: item.key, fingerprint: item.fingerprint, reason: '核对无误',
      verificationAttachments: proof, splits: [{ accountId: 'cash', amountMinor: 6000 }],
    }).payload;
    const stored = state.funds.events.find((event: { sourceType: string }) => event.sourceType === 'payrollPayment');
    // 核实前后的指纹必须相同：核实本身会改这一笔的状态与经办人，这些都不能进证据，
    // 否则票 02 的撤销核实（把状态改回去）会再也找不到证据。
    expect(stored.evidenceFingerprint).toBe(item.fingerprint);
    const record = state.payroll.records[0];
    record.employeeName = '改名后的员工';
    record.month = '2026-12';
    record.recordNumber = 'GZ-20261209-00001';
    // 明细自己身上会变、但属于「事后状态」的字段同样不能进证据：单号由发号器补、
    // 核实人与核实时间由核实动作写、版本每次落笔都加一。
    Object.assign(record.paymentRecords[0], { recordNumber: 'FK-20261209-00001', verifiedBy: '另一个经办', verifiedAt: '2026-12-09T00:00:00.000Z', version: 9 });
    expect(() => protectReconciledFundsHistory(state, structuredClone(state))).not.toThrow();
    const stillThere = fundsHistoryView(state, 'admin').verified.find(row => row.key === item.key);
    expect(stillThere!.fingerprint).toBe(stored.evidenceFingerprint);
    // 反过来，动这一笔自己的金额必须被挡住。
    const tampered = structuredClone(state);
    tampered.payroll.records[0].paymentRecords[0].amount = 30;
    expect(() => protectReconciledFundsHistory(state, tampered)).toThrow('不可直接修改或删除');
  });

  it('marks the record paid only when every installment is verified', () => {
    let state = fixture();
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 60 })).payload;
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 40, date: '2026-11-16' })).payload;
    const pending = fundsHistoryView(state, 'admin').pending.filter(row => row.sourceType === 'payrollPayment');
    expect(pending).toHaveLength(2);
    // 同一笔工资的两笔付款各有一条证据，来源 key 与指纹互不相同（不是被合成一条）。
    const paymentIds = state.payroll.records[0].paymentRecords.map((payment: { id: string }) => payment.id);
    expect(pending.map(row => row.sourceId).sort()).toEqual(paymentIds.map((id: string) => `payroll:salary:${id}`).sort());
    expect(new Set(pending.map(row => row.key)).size).toBe(2);
    expect(new Set(pending.map(row => row.fingerprint)).size).toBe(2);
    for (const row of pending) {
      state = reconcileFundsHistory(state, 'admin', {
        type: 'funds.reconcile', operationId: `verify-${row.sourceId}`, version: state.funds.version, sourceVersion: 1,
        key: row.key, fingerprint: row.fingerprint, reason: '核对无误',
        verificationAttachments: proof, splits: [{ accountId: 'cash', amountMinor: row.amountMinor }],
      }).payload;
    }
    expect(state.payroll.records[0].paymentRecords.every((payment: { status: string }) => payment.status === 'verified')).toBe(true);
    expect(state.payroll.records[0].status).toBe('paid');
    expect(fundsHistoryView(state, 'admin').pending.filter(row => row.sourceType === 'payrollPayment')).toEqual([]);
  });

  it('keeps the first verified evidence in the guard when a third installment is registered afterwards', () => {
    // 队长要求的反向验证：登记两笔 → 核实第一笔 → 登记第三笔，
    // 断言第一笔的证据仍在保护区里、不被判为篡改，且指纹与事件里存的一致。
    let state = fixture();
    state.payroll.records[0].net = 100;
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 20 })).payload;
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 40, date: '2026-11-16' })).payload;
    const first = fundsHistoryView(state, 'admin').pending.filter(row => row.sourceType === 'payrollPayment')[0];
    state = reconcileFundsHistory(state, 'admin', {
      type: 'funds.reconcile', operationId: 'verify-first-of-three', version: state.funds.version, sourceVersion: 1,
      key: first.key, fingerprint: first.fingerprint, reason: '核对第一笔',
      verificationAttachments: proof, splits: [{ accountId: 'cash', amountMinor: first.amountMinor }],
    }).payload;
    const stored = state.funds.events.find((event: { sourceType: string }) => event.sourceType === 'payrollPayment');
    expect(stored.evidenceFingerprint).toBe(first.fingerprint);
    state = payrollFundsCommand(state, 'admin', register(state, { amount: 40, date: '2026-11-17' })).payload;
    expect(state.payroll.records[0].paymentRecords).toHaveLength(3);
    expect(state.payroll.records[0].status).toBe('unpaid');
    // 保护区仍然认可第一笔：同一份状态再走一遍保护不抛错。
    expect(() => protectReconciledFundsHistory(state, structuredClone(state))).not.toThrow();
    const verifiedRows = fundsHistoryView(state, 'admin').verified.filter(row => row.sourceType === 'payrollPayment');
    expect(verifiedRows.map(row => row.key)).toEqual([first.key]);
    expect(verifiedRows[0].fingerprint).toBe(stored.evidenceFingerprint);
    expect(fundsHistoryView(state, 'admin').pending.filter(row => row.sourceType === 'payrollPayment')).toHaveLength(2);
  });
});
