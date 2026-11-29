import { expect, it } from 'vitest';
import { queryFundsLedger } from '../../src/services/fundsLedgerQuery';

const options = { query: '', accountName: '公司账户', dateOrder: 'desc' as const };
const entry = {
  id: 'entry', occurredOn: '2026-11-26', kind: 'income', category: null,
  amountMinor: 123456, counterpartyName: '客户公司', note: '尾款',
  source: {
    type: 'receipt', id: 'receipt-source', label: '客户收款',
    records: [{ id: 'record-id', documentId: '2026112400007', paymentId: 'payment-id',
      clientId: null, date: null, sourceNumber: 'HK-20261125-00002', inventoryDocumentId: 'stock-id' }],
  },
};

it('searches displayed account, counterparty, note, date, category and decimal amount', () => {
  for (const query of ['公司账户', '客户公司', '尾款', '2026-11', '实际收入', '1234.56']) {
    expect(queryFundsLedger([entry], { ...options, query })).toEqual([entry]);
  }
  expect(queryFundsLedger([entry], { ...options, query: '不存在' })).toEqual([]);
  expect(queryFundsLedger([{ ...entry, category: 'transferFee' }], { ...options, query: '转账手续费' })).toHaveLength(1);
});

it('searches source numbers and linked identifiers ignoring whitespace and case', () => {
  for (const query of ['客户收款', 'RECEIPT-SOURCE', '  hk-20261125-00002  ', '2026112400007', 'record-id', 'payment-id', 'stock-id']) {
    expect(queryFundsLedger([entry], { ...options, query })).toEqual([entry]);
  }
});

it('prefers an explicit account name and tolerates missing optional source fields', () => {
  const row = { ...entry, accountName: '现金', source: undefined, note: undefined, counterpartyName: undefined };
  expect(queryFundsLedger([row], { ...options, query: '现金' })).toEqual([row]);
  expect(queryFundsLedger([row], { ...options, query: '公司账户' })).toEqual([]);
  expect(queryFundsLedger([row], { ...options, query: 'unknown' })).toEqual([]);
});

it('sorts before pagination, keeps equal dates stable and undated rows last in both directions', () => {
  const rows = [
    { ...entry, id: 'missing-1', occurredOn: '' },
    { ...entry, id: 'early', occurredOn: '2026-11-01' },
    { ...entry, id: 'late-1' }, { ...entry, id: 'late-2' },
    { ...entry, id: 'missing-2', occurredOn: '' },
  ];
  expect(queryFundsLedger(rows, options).map(row => row.id)).toEqual(['late-1', 'late-2', 'early', 'missing-1', 'missing-2']);
  expect(queryFundsLedger(rows, { ...options, dateOrder: 'asc' }).map(row => row.id)).toEqual(['early', 'late-1', 'late-2', 'missing-1', 'missing-2']);
  expect(rows.map(row => row.id)).toEqual(['missing-1', 'early', 'late-1', 'late-2', 'missing-2']);
});

it('returns a separate array for blank searches and empty results', () => {
  const rows = [entry];
  expect(queryFundsLedger(rows, { ...options, query: '  ' })).toEqual(rows);
  expect(queryFundsLedger(rows, options)).not.toBe(rows);
  expect(queryFundsLedger([], options)).toEqual([]);
});
