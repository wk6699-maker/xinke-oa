import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

// 旧模型的「已发放」记录：记录级 paid，但一条付款明细都没有，
// 发放事实落在记录自己的 paymentDate / method / accountId / paidBy 上。
// 这是库里真实存在的形状，不是人为构造的极端值。
const legacyRecord = (extra: Record<string, unknown> = {}) => ({
  id: 'legacy-salary', status: 'paid', version: 4, net: 780, gross: 1000, deduction: 220,
  base: 1000, performance: 0, allowance: 0, bonus: 0, other: 0,
  absence: 100, insurance: 50, housingFund: 50, tax: 20,
  employeeId: 'admin', employeeName: '测试管理员', month: '2026-09', note: '',
  paymentDate: '2026-10-08', method: '现金', accountId: 'cash', paidBy: 'admin',
  operatorId: 'admin', operatorName: '测试管理员',
  createdAt: '2026-09-30T02:00:00.000Z', updatedAt: '2026-10-08T06:00:00.000Z', ...extra,
});

const withLegacy = (payload: Record<string, any>) => {
  payload.employees = ['测试管理员'];
  payload.payroll = { records: [legacyRecord()] };
  payload.funds = {
    schemaVersion: 1, version: 1,
    accounts: [{ id: 'cash', name: '现金', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 100000000, grants: [] }],
    entries: [], events: [], audit: [], operations: {},
  };
};

describe('GET /api/payroll 读路径补归一化', () => {
  let api: Awaited<ReturnType<typeof inventoryFixture>>;
  beforeAll(async () => { api = await inventoryFixture(18981, { setupPayload: withLegacy }); }, 20000);
  afterAll(async () => { await api?.close(); });

  const legacy = async () => (await api.request('/api/payroll')).body.records[0];

  it('老模型已发放记录返回时带上归一化补出的 legacy 明细，状态仍是已发放', async () => {
    const response = await api.request('/api/payroll');
    expect(response.status).toBe(200);
    const record = response.body.records[0];
    expect(record.status).toBe('paid');
    expect(record.paymentRecords).toHaveLength(1);
    expect(record.paymentRecords[0]).toMatchObject({
      id: 'legacy', amount: 780, date: '2026-10-08', method: '现金',
      accountId: 'cash', status: 'verified', version: 1,
    });
  });

  it('补出的明细带证据指纹，长度 64——与资金核实预览同一套算法', async () => {
    const record = await legacy();
    expect(record.paymentRecords[0].evidenceFingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it('幂等：同一条记录重复走读路径不产生第二条明细', async () => {
    const first = await legacy();
    const second = await legacy();
    const third = await legacy();
    expect(second.paymentRecords).toHaveLength(1);
    expect(third.paymentRecords).toHaveLength(1);
    expect(second.paymentRecords[0].id).toBe(first.paymentRecords[0].id);
    expect(second.paymentRecords[0].evidenceFingerprint).toBe(first.paymentRecords[0].evidenceFingerprint);
  });

  it('读路径只改内存副本，不推进状态版本——落库仍归命令入口', async () => {
    const before = (await api.request('/api/state')).body.version;
    await legacy();
    await legacy();
    await legacy();
    const after = (await api.request('/api/state')).body.version;
    // 读接口若顺手把归一化写回去，版本号必然前进；不变即证明它没写。
    expect(after).toBe(before);
  });

  it('已有明细的新模型记录不受影响，明细原样返回', async () => {
    const saved = await api.request('/api/payroll/commands', {
      type: 'save',
      data: {
        employeeId: 'admin', month: '2026-12', base: 2000, performance: 0, allowance: 0,
        bonus: 0, other: 0, absence: 0, insurance: 0, housingFund: 0, tax: 0, note: '',
      },
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const records = (await api.request('/api/payroll')).body.records;
    const fresh = records.find((item: any) => item.id === saved.body.result.id);
    expect(fresh.status).toBe('draft');
    expect(fresh.paymentRecords).toEqual([]);
    // 老记录仍在，且仍只补出一笔。
    expect(records.find((item: any) => item.id === 'legacy-salary').paymentRecords).toHaveLength(1);
  });
});

// 待核实清单（/api/funds/history）与工资视图是两条独立的读路径。
// 旧模型记录没有笔级明细，清单按笔展开，不归一化就整条消失——
// 用户在「资金核实」里看不到自己提交过的工资付款凭证。
describe('GET /api/funds/history 读路径补归一化', () => {
  let api: Awaited<ReturnType<typeof inventoryFixture>>;
  beforeAll(async () => {
    api = await inventoryFixture(18982, {
      setupPayload: (payload: Record<string, any>) => {
        payload.employees = ['测试管理员'];
        payload.payroll = {
          records: [
            // 已选好账户、填好日期、提交资金核实，但记录上没有笔级明细。
            {
              id: 'submitted-salary', status: 'pending', version: 3, net: 600, gross: 800, deduction: 200,
              base: 800, performance: 0, allowance: 0, bonus: 0, other: 0,
              absence: 0, insurance: 100, housingFund: 60, tax: 40,
              employeeId: 'admin', employeeName: '测试管理员', month: '2026-10', note: '',
              fundsSubmitted: true, accountId: 'cash', paymentDate: '2026-11-05', method: '现金',
              operatorId: 'admin', operatorName: '测试管理员',
              createdAt: '2026-10-31T02:00:00.000Z', updatedAt: '2026-11-05T06:00:00.000Z',
            },
            // 草稿：还没有任何付款着落，不该被补出明细。
            {
              id: 'draft-salary', status: 'draft', version: 1, net: 300, gross: 300, deduction: 0,
              base: 300, performance: 0, allowance: 0, bonus: 0, other: 0,
              absence: 0, insurance: 0, housingFund: 0, tax: 0,
              employeeId: 'admin', employeeName: '测试管理员', month: '2026-11', note: '',
              operatorId: 'admin', operatorName: '测试管理员',
              createdAt: '2026-11-30T02:00:00.000Z', updatedAt: '2026-11-30T02:00:00.000Z',
            },
          ],
        };
        payload.funds = {
          schemaVersion: 1, version: 1,
          accounts: [{ id: 'cash', name: '现金', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 100000000, grants: [] }],
          entries: [], events: [], audit: [], operations: {},
        };
      },
    });
  }, 20000);
  afterAll(async () => { await api?.close(); });

  it('已提交核实的旧记录仍补出待核实明细，但票 04 后不再进入资金核实清单', async () => {
    const history = (await api.request('/api/funds/history')).body;
    // 工资付款登记即入账，待核实/已核实清单里都不再有工资来源。
    expect(history.pending.filter((item: any) => item.sourceType === 'payrollPayment')).toEqual([]);
    expect(history.verified.filter((item: any) => item.sourceType === 'payrollPayment')).toEqual([]);
    // 明细本身仍被补出来（钱没被确认过），金额与待核实形状保留。
    const records = (await api.request('/api/payroll')).body.records;
    const submitted = records.find((item: any) => item.id === 'submitted-salary');
    expect(submitted.paymentRecords).toHaveLength(1);
    expect(submitted.paymentRecords[0]).toMatchObject({ id: 'legacy', amount: 600, status: 'pending', version: 1 });
  });

  it('草稿不补明细，清单里也不出现', async () => {
    const history = (await api.request('/api/funds/history')).body;
    expect(history.pending.some((item: any) => item.sourceId.includes('draft-salary'))).toBe(false);
    const records = (await api.request('/api/payroll')).body.records;
    // 草稿原样返回，不会被补出明细。
    expect(records.find((item: any) => item.id === 'draft-salary').paymentRecords ?? []).toEqual([]);
  });

  it('读路径只改内存副本，不推进状态版本', async () => {
    const before = (await api.request('/api/state')).body.version;
    await api.request('/api/funds/history');
    await api.request('/api/funds/history');
    expect((await api.request('/api/state')).body.version).toBe(before);
  });
});
