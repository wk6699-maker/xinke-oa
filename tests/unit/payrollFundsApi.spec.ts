import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { salaryFields } from '../../server/payroll.mjs';

it('salary installments register, post immediately and stay atomic and idempotent over HTTP', async () => {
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
    expect((await api.request('/api/funds/history')).status).toBe(404);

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

    // 校验先于落库：金额超未付、缺凭证都被拒，状态与流水都不动。
    expect((await api.request('/api/payroll/commands', await register(100.01, 'over'))).status).toBe(400);
    expect((await api.request('/api/payroll/commands', await register(20, 'no-proof', { attachments: [] }))).status).toBe(400);
    expect((await api.request('/api/payroll')).body.records[0]).toMatchObject({ status: 'draft', paymentRecords: [] });
    expect((await api.request(ledgerUrl)).body.entries).toHaveLength(0);

    // 登记第一笔即入账：余额从 100 减到 80，业务状态按已付金额重算为未付清。
    const first = await api.request('/api/payroll/commands', await register(20, 'installment-1'));
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.result).toMatchObject({ amount: 20, status: 'verified' });
    // 票 04：20/100 只是部分发放，记录级状态仍是未付清（未入账的旧笔不再把它拖成 unpaid 之外的形状）。
    expect((await api.request('/api/payroll')).body.records[0]).toMatchObject({ status: 'unpaid' });
    expect((await api.request(`/api/payroll/payment?id=${recordId}`)).body).toMatchObject({ paidMinor: 2000, remainingMinor: 8000 });
    expect((await api.request(ledgerUrl)).body).toMatchObject({ closingMinor: 8000 });
    expect((await api.request(ledgerUrl)).body.entries).toHaveLength(1);

    // 落库中途失败必须整笔回滚：不得留下第二笔明细或第二条分录。
    const secondCommand = await register(40, 'installment-2', { date: '2026-11-16' });
    await api.withWriteFailure(async () => {
      expect((await api.request('/api/payroll/commands', secondCommand)).status).not.toBe(200);
      // 只有第一笔 20 元入账、40 元那笔回滚：100 元里付了 20，记录级状态是未付清。
      expect((await api.request('/api/payroll')).body.records[0]).toMatchObject({ status: 'unpaid' });
      expect((await api.request('/api/payroll')).body.records[0].paymentRecords).toHaveLength(1);
      expect((await api.request(ledgerUrl)).body).toMatchObject({ closingMinor: 8000 });
      expect((await api.request(ledgerUrl)).body.entries).toHaveLength(1);
    });

    // 同一份表单内容并发重试：两次都成功，只有一次真正落库，另一次拿到重放标记。
    const results = await Promise.all([api.request('/api/payroll/commands', secondCommand), api.request('/api/payroll/commands', secondCommand)]);
    for (const result of results) expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(results.filter(result => result.body.replay)).toHaveLength(1);
    const record = (await api.request('/api/payroll')).body.records[0];
    expect(record.paymentRecords).toHaveLength(2);
    expect(record.paymentRecords.map((payment: { status: string }) => payment.status)).toEqual(['verified', 'verified']);
    // 100 元里付了 20 + 40 = 60，还有 40 未付，记录级状态是未付清（票 04 按实发金额判定）。
    expect(record.status).toBe('unpaid');
    expect((await api.request(`/api/payroll/payment?id=${recordId}`)).body).toMatchObject({ paidMinor: 6000, remainingMinor: 4000 });
    expect((await api.request(ledgerUrl)).body).toMatchObject({ closingMinor: 4000 });
    expect((await api.request(ledgerUrl)).body.entries).toHaveLength(2);

    // 资金核实接口已下线（票 05）。
    expect((await api.request('/api/funds/history')).status).toBe(404);

    // 登记第三笔仍然放行，收付保护不把登记判成篡改；付清后业务状态变为已付。
    const third = await api.request('/api/payroll/commands', await register(40, 'installment-3', { date: '2026-11-17' }));
    expect(third.status, JSON.stringify(third.body)).toBe(200);
    expect((await api.request('/api/payroll')).body.records[0].status).toBe('paid');
    expect((await api.request(ledgerUrl)).body).toMatchObject({ closingMinor: 0 });
    expect((await api.request(ledgerUrl)).body.entries).toHaveLength(3);

    // 没有工资付款权限的普通员工不能登记。
    const login = await api.request('/api/auth/login', { identifier: 'operator', password: api.password });
    const cookie = login.response.headers.get('set-cookie')!.split(';')[0];
    expect((await api.request('/api/payroll/commands', await register(10, 'forbidden'), 'POST', { cookie })).status).toBe(403);

    // 票 07：已入账的工资付款可以修改与删除，作废原分录、按新值补记并重算余额与状态。
    // 此时有三笔（20/40/40，余额 0，记录已发放）：先删掉两笔，只留第一笔 20 元来改。
    const rows = (await api.request('/api/payroll')).body.records[0].paymentRecords;
    const contextNow = async () => (await api.request(`/api/payroll/payment?id=${recordId}`)).body;
    for (const [index, row] of rows.slice(1).entries()) {
      const deleted = await api.request('/api/payroll/commands', { type: 'payroll.payment.delete', operationId: `payroll-delete-${index}`, data: { id: recordId, paymentId: row.id, fingerprint: (await contextNow()).fingerprint } });
      expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
    }
    expect((await api.request(`/api/payroll/payment?id=${recordId}`)).body).toMatchObject({ paidMinor: 2000, remainingMinor: 8000 });
    expect((await api.request(ledgerUrl)).body).toMatchObject({ closingMinor: 8000 });
    const onlyRow = (await api.request(`/api/payroll/payment?id=${recordId}`)).body.history[0];
    expect(onlyRow).toMatchObject({ amount: 20, accountId, date: '2026-11-15' });
    // 修改：20 → 50 元、日期 → 2026-11-20、备注改一下；余额 100−50=50 元。
    const editCommand = { type: 'payroll.payment.edit', operationId: 'payroll-edit-1', data: { id: recordId, paymentId: onlyRow.id, fingerprint: (await contextNow()).fingerprint, amount: 50, date: '2026-11-20', method: '现金', accountId, note: '改过', attachments: [attachment] } };
    const edited = await api.request('/api/payroll/commands', editCommand);
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect((await api.request(`/api/payroll/payment?id=${recordId}`)).body).toMatchObject({ paidMinor: 5000, remainingMinor: 5000 });
    expect((await api.request('/api/payroll')).body.records[0].paymentRecords[0]).toMatchObject({ amount: 50, date: '2026-11-20', note: '改过', status: 'verified' });
    const afterEdit = (await api.request(ledgerUrl)).body;
    expect(afterEdit.closingMinor).toBe(5000);
    expect(afterEdit.entries).toHaveLength(1);
    expect(afterEdit.entries[0]).toMatchObject({ amountMinor: -5000, occurredOn: '2026-11-20' });
    // 重放同一修改命令返回 replay，不重复作废与补记。
    const replayEdit = await api.request('/api/payroll/commands', editCommand);
    expect(replayEdit.status, JSON.stringify(replayEdit.body)).toBe(200);
    expect(replayEdit.body.replay).toBe(true);
    expect((await api.request(ledgerUrl)).body.entries).toHaveLength(1);
    // 删掉这一笔：余额恢复 100 元，记录回草稿。
    const deleteLast = await api.request('/api/payroll/commands', { type: 'payroll.payment.delete', operationId: 'payroll-delete-last', data: { id: recordId, paymentId: onlyRow.id, fingerprint: (await contextNow()).fingerprint } });
    expect(deleteLast.status, JSON.stringify(deleteLast.body)).toBe(200);
    expect((await api.request('/api/payroll')).body.records[0]).toMatchObject({ status: 'draft', paymentRecords: [] });
    expect((await api.request(ledgerUrl)).body).toMatchObject({ closingMinor: 10000, entries: [] });
  } finally { await api.close(); }
}, 30000);
