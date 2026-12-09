import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { salaryFields } from '../../server/payroll.mjs';

it('salary installments register, verify one by one and post atomically and idempotently over HTTP', async () => {
  const api = await inventoryFixture(19412);
  try {
    const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'salary-account', version: 1, data: { name: 'Salary fixture', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 10000, enabled: true, grants: [] } });
    expect(account.status, JSON.stringify(account.body)).toBe(200);
    const accountId = account.body.result.account.id;
    await api.request('/api/payroll/commands', { type: 'employeeCreate', name: '仓管' });
    const salary = await api.request('/api/payroll/commands', { type: 'save', data: { employeeId: 'operator', month: '2026-11', ...Object.fromEntries(salaryFields.map((key: string) => [key, 0])), base: 100 } });
    expect(salary.status, JSON.stringify(salary.body)).toBe(200);
    // 保存工资不再产生付款明细，也不再推进到任何「待核实」状态。
    expect(salary.body.result).toMatchObject({ status: 'draft', paymentRecords: [] });
    expect(salary.body.result.fundsSubmitted).toBeUndefined();
    for (const type of ['submit', 'approve', 'reject', 'pay']) expect((await api.request('/api/payroll/commands', { type, id: salary.body.result.id, version: salary.body.result.version })).status).toBe(403);
    const ledgerUrl = `/api/funds/ledger?accountId=${accountId}`;
    expect((await api.request(ledgerUrl)).body.entries).toHaveLength(0);
    expect((await api.request('/api/payroll')).body.records[0].status).toBe('draft');
    expect((await api.request('/api/funds/history')).body.pending).toHaveLength(0);

    const proof = await api.request('/api/uploads', { name: 'salary.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,dGVzdA==' });
    expect(proof.status).toBe(201);
    const attachment = proof.body.attachment;
    const recordId = salary.body.result.id;
    const context = await api.request(`/api/payroll/payment?id=${recordId}`);
    expect(context.status, JSON.stringify(context.body)).toBe(200);
    expect(context.body).toMatchObject({ id: recordId, amountMinor: 10000, paidMinor: 0, remainingMinor: 10000 });
    expect(typeof context.body.fingerprint).toBe('string');
    // 指纹按记录整条算，登记一笔之后必须重新取上下文——这正是「提交前指纹变了就提示刷新」的来源。
    const register = async (amount: number, operationId: string, extra: Record<string, unknown> = {}) => {
      const latest = await api.request(`/api/payroll/payment?id=${recordId}`);
      return { type: 'payroll.payment.register', operationId, data: { id: recordId, fingerprint: latest.body.fingerprint, amount, date: '2026-11-15', method: '现金', accountId, note: '', attachments: [attachment], ...extra } };
    };

    // 校验先于落库：金额超未付、缺凭证都被拒，状态不动。
    expect((await api.request('/api/payroll/commands', await register(100.01, 'over'))).status).toBe(400);
    expect((await api.request('/api/payroll/commands', await register(20, 'no-proof', { attachments: [] }))).status).toBe(400);
    expect((await api.request('/api/payroll')).body.records[0]).toMatchObject({ status: 'draft', paymentRecords: [] });

    const first = await api.request('/api/payroll/commands', await register(20, 'installment-1'));
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const secondCommand = await register(40, 'installment-2', { date: '2026-11-16' });
    const second = await api.request('/api/payroll/commands', secondCommand);
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body.result).toMatchObject({ amount: 40, status: 'pending' });
    // 同一份表单内容重试：原样重发，拿到重放标记且不落第二笔。
    const replay = await api.request('/api/payroll/commands', secondCommand);
    expect(replay.body.replay).toBe(true);
    expect((await api.request('/api/payroll')).body.records[0]).toMatchObject({ status: 'unpaid' });
    expect((await api.request(`/api/payroll/payment?id=${recordId}`)).body).toMatchObject({ paidMinor: 6000, remainingMinor: 4000 });
    expect((await api.request(ledgerUrl)).body.entries).toHaveLength(0);

    const history = (await api.request('/api/funds/history')).body;
    const items = history.pending.filter((row: { sourceType: string }) => row.sourceType === 'payrollPayment');
    expect(items).toHaveLength(2);
    expect(new Set(items.map((row: { key: string }) => row.key)).size).toBe(2);
    expect(items.map((row: { amountMinor: number }) => row.amountMinor).sort()).toEqual([2000, 4000]);

    // 核实第一笔：只动那一笔，余额只减第一笔。
    const item = items.find((row: { amountMinor: number }) => row.amountMinor === 2000);
    const command = { type: 'funds.reconcile', operationId: 'salary-issue', version: history.version, sourceVersion: 1, reviewVersion: item.receiptReview.version, key: item.key, fingerprint: item.fingerprint, reason: 'Verified salary', verificationAttachments: [attachment], splits: [{ accountId, amountMinor: 2000 }] };
    expect((await api.request('/api/funds/commands', { ...command, verificationAttachments: [] })).status).toBe(400);
    await api.withWriteFailure(async () => {
      expect((await api.request('/api/funds/commands', command)).status).not.toBe(200);
      expect((await api.request('/api/payroll')).body.records[0].status).toBe('unpaid');
      expect((await api.request(ledgerUrl)).body.entries).toHaveLength(0);
    });
    const results = await Promise.all([api.request('/api/funds/commands', command), api.request('/api/funds/commands', command)]);
    for (const result of results) expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(results.filter(result => result.body.replay)).toHaveLength(1);
    const record = (await api.request('/api/payroll')).body.records[0];
    expect(record.status).toBe('unpaid');
    expect(record.paymentRecords.map((payment: { status: string }) => payment.status)).toEqual(['verified', 'pending']);
    expect((await api.request(ledgerUrl)).body).toMatchObject({ closingMinor: 8000 });
    expect((await api.request(ledgerUrl)).body.entries).toHaveLength(1);
    expect((await api.request('/api/funds/history')).body.verified).toContainEqual(expect.objectContaining({ sourceType: 'payrollPayment', amountMinor: 2000 }));

    // 核实后登记第三笔仍然放行，收付保护不把登记判成篡改。
    const third = await api.request('/api/payroll/commands', await register(40, 'installment-3', { date: '2026-11-17' }));
    expect(third.status, JSON.stringify(third.body)).toBe(200);
    expect((await api.request('/api/funds/history')).body.verified).toContainEqual(expect.objectContaining({ sourceType: 'payrollPayment', amountMinor: 2000 }));

    const login = await api.request('/api/auth/login', { identifier: 'operator', password: api.password });
    const cookie = login.response.headers.get('set-cookie')!.split(';')[0];
    expect((await api.request('/api/funds/commands', command, 'POST', { cookie })).status).toBe(403);
  } finally { await api.close(); }
}, 30000);
