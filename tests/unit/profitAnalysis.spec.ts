import { describe, expect, it } from 'vitest';
import {
  buildProfitAnalysisRows,
  summarizeProfitAnalysis,
  type ProfitAnalysisRow,
} from '../../src/services/profitAnalysis';
import type { Client, CostItem, PaymentItem, RecordItem } from '../../src/types/domain';

const client: Client = {
  id: 'client',
  name: '王五',
  company: '甲公司',
  phone: '',
  email: '',
  startDate: '',
  endDate: '',
  createdAt: '2026-01-01T00:00:00.000Z',
  groupId: 'group',
};
const clientsById = new Map([[client.id, client]]);

const fee = (patch: Partial<RecordItem> = {}): RecordItem => ({
  id: 'fee-1',
  docId: 'FK-1',
  clientId: 'client',
  start: '2026-12-01',
  end: '2026-12-02',
  recordDate: '2026-12-01',
  fee: 300,
  paid: 100,
  paymentDate: '',
  method: '',
  feeType: '技术服务',
  employee: '张三',
  note: '',
  ...patch,
});

const payment = (patch: Partial<PaymentItem>): PaymentItem => ({
  id: `pay-${patch.amount}`,
  docId: 'FK-1',
  clientId: 'client',
  paymentDate: '2026-12-03',
  method: '银行转账',
  amount: 0,
  note: '',
  ...patch,
});

const cost = (patch: Partial<CostItem>): CostItem => ({
  id: `cost-${patch.amount}`,
  docId: 'FK-1',
  clientId: 'client',
  amount: 0,
  note: '',
  createdAt: '2026-12-01T00:00:00.000Z',
  ...patch,
});

const filters = { startDate: '', endDate: '', employee: '', customerTypeId: '', feeType: '' };

describe('利润分析行与汇总带已收款', () => {
  it('汇总同一单据同一客户的回款，排除其他客户与其他单据', () => {
    const rows = buildProfitAnalysisRows({
      records: [fee()],
      clientsById,
      paymentsByDocId: new Map([
        ['FK-1', [
          payment({ amount: 50 }),
          payment({ amount: 25.5 }),
          payment({ amount: 999, clientId: 'other' }),
          payment({ amount: 888, docId: 'FK-2' }),
        ]],
      ]),
      costsByDocId: new Map([['FK-1', [cost({ amount: 30 }), cost({ amount: 20, clientId: 'other' })]]]),
      filters,
      search: '',
      arrearsOnly: false,
      zeroCostOnly: false,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      revenue: 300,
      received: 175.5,
      arrears: 124.5,
      cost: 30,
      profit: 270,
    });
  });

  it('汇总营收、已收款、欠款、成本与利润五项', () => {
    const rows: ProfitAnalysisRow[] = [
      { id: 'a', clientId: 'client', docId: 'A', projectName: '', startDate: '2026-12-01', endDate: '', client: '甲', feeType: '技术', employee: '张三', revenue: 300, received: 100, cost: 30, profit: 270, arrears: 200, note: '' },
      { id: 'b', clientId: 'client', docId: 'B', projectName: '', startDate: '2026-12-02', endDate: '', client: '甲', feeType: '技术', employee: '张三', revenue: 200, received: 250, cost: 20, profit: 180, arrears: 0, note: '' },
    ];
    expect(summarizeProfitAnalysis(rows)).toEqual({
      revenue: 500,
      received: 350,
      cost: 50,
      profit: 450,
      arrears: 200,
    });
  });

  it('把费用单据的项目名称带入利润分析行，没有项目名时为空串', () => {
    const rows = buildProfitAnalysisRows({
      records: [fee({ projectName: '演示项目' }), fee({ id: 'fee-2', docId: 'FK-2' })],
      clientsById,
      paymentsByDocId: new Map(),
      costsByDocId: new Map(),
      filters,
      search: '',
      arrearsOnly: false,
      zeroCostOnly: false,
    });
    expect(rows.map((row) => [row.docId, row.projectName])).toEqual([['FK-1', '演示项目'], ['FK-2', '']]);
  });

  it('空列表汇总为全零', () => {
    expect(summarizeProfitAnalysis([])).toEqual({ revenue: 0, received: 0, cost: 0, profit: 0, arrears: 0 });
  });
});
