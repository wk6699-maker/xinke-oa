import { describe, expect, it } from 'vitest';
import {
  borrowingCsvFilename,
  borrowingCsvRows,
  borrowingSummary,
  emptyBorrowingFilters,
  filterBorrowingRecords,
  sortBorrowingRecords,
} from '../../src/services/borrowingQuery';
import type { Borrower } from '../../src/types/domain';
import type { BorrowingAccount, BorrowingRecord } from '../../src/services/borrowingApi';

const borrowers: Borrower[] = [
  { id: 'b1', name: '张三', cardLast4: '1234', bank: '工商银行', status: '启用' },
  { id: 'b2', name: '李四', cardLast4: '', bank: '', status: '启用' },
];
const accounts: BorrowingAccount[] = [
  { id: 'a1', name: '基本户', kind: '银行', enabled: true, openingDate: '2026-01-01' },
  { id: 'a2', name: '现金', kind: '现金', enabled: true, openingDate: '2026-01-01' },
];

const record = (overrides: Partial<BorrowingRecord>): BorrowingRecord => ({
  id: 'r1',
  version: 1,
  type: '借出',
  borrowerId: 'b1',
  amountMinor: 100000,
  accountId: 'a1',
  occurredOn: '2026-11-20',
  externalDocNumber: '',
  note: '',
  attachments: [{ id: 'f1', name: '凭证.pdf', url: '/uploads/f1.pdf' }],
  status: 'pending',
  ...overrides,
});

describe('borrowing ledger query', () => {
  it('filters by date range, status and keyword across borrower, account, note and external number', () => {
    const records = [
      record({ id: 'r1', occurredOn: '2026-11-01', status: 'verified' }),
      record({ id: 'r2', occurredOn: '2026-11-15', status: 'pending', note: '临时周转', externalDocNumber: 'JKX-9' }),
      record({ id: 'r3', occurredOn: '2026-12-01', status: 'rejected', borrowerId: 'b2', accountId: 'a2', note: '作废' }),
      record({ id: 'r4', occurredOn: '2026-11-20', status: 'verified', type: '收回', borrowerId: 'b2' }),
    ];
    expect(filterBorrowingRecords(records, emptyBorrowingFilters, borrowers, accounts)).toHaveLength(4);
    expect(filterBorrowingRecords(records, { ...emptyBorrowingFilters, start: '2026-11-10', end: '2026-11-20' }, borrowers, accounts).map(item => item.id)).toEqual(['r2', 'r4']);
    expect(filterBorrowingRecords(records, { ...emptyBorrowingFilters, status: 'verified' }, borrowers, accounts).map(item => item.id)).toEqual(['r1', 'r4']);
    expect(filterBorrowingRecords(records, { ...emptyBorrowingFilters, keyword: '李四' }, borrowers, accounts).map(item => item.id)).toEqual(['r3', 'r4']);
    expect(filterBorrowingRecords(records, { ...emptyBorrowingFilters, keyword: '现金' }, borrowers, accounts).map(item => item.id)).toEqual(['r3']);
    expect(filterBorrowingRecords(records, { ...emptyBorrowingFilters, keyword: 'jkx' }, borrowers, accounts).map(item => item.id)).toEqual(['r2']);
    expect(filterBorrowingRecords(records, { ...emptyBorrowingFilters, keyword: '九折' }, borrowers, accounts)).toHaveLength(0);
  });

  it('sorts by occurred date, record number and amount in both directions', () => {
    const records = [
      record({ id: 'r1', occurredOn: '2026-11-01', amountMinor: 300, recordNumber: 'JK-20261101-00001' }),
      record({ id: 'r2', occurredOn: '2026-11-15', amountMinor: 100, recordNumber: 'JK-20261115-00002' }),
      record({ id: 'r3', occurredOn: '2026-11-20', amountMinor: 200, recordNumber: 'HS-20261120-00001' }),
    ];
    expect(sortBorrowingRecords(records, 'occurredOn', 'desc').map(item => item.id)).toEqual(['r3', 'r2', 'r1']);
    expect(sortBorrowingRecords(records, 'occurredOn', 'asc').map(item => item.id)).toEqual(['r1', 'r2', 'r3']);
    expect(sortBorrowingRecords(records, 'amountMinor', 'asc').map(item => item.id)).toEqual(['r2', 'r3', 'r1']);
    expect(sortBorrowingRecords(records, 'recordNumber', 'desc').map(item => item.id)).toEqual(['r2', 'r1', 'r3']);
  });

  it('counts only verified records and keeps the lend and borrow directions separate', () => {
    const records = [
      record({ id: 'r1', type: '借出', amountMinor: 500000, status: 'verified' }),
      record({ id: 'r2', type: '收回', amountMinor: 120000, status: 'verified' }),
      record({ id: 'r3', type: '借入', amountMinor: 30000, status: 'verified' }),
      record({ id: 'r4', type: '归还', amountMinor: 10000, status: 'pending' }),
      record({ id: 'r5', type: '借出', amountMinor: 900000, status: 'rejected' }),
    ];
    expect(borrowingSummary(records)).toEqual({
      lentOutMinor: 500000,
      lentBackMinor: 120000,
      lentOutstandingMinor: 380000,
      borrowedMinor: 30000,
      borrowedBackMinor: 0,
      borrowedOutstandingMinor: 30000,
      pendingCount: 1,
      verifiedCount: 3,
    });
  });

  it('builds CSV rows with the page column order and Chinese headers', () => {
    const records = [record({ id: 'r1', type: '归还', borrowerId: 'b2', amountMinor: 20500, occurredOn: '2026-11-20', status: 'verified', externalDocNumber: 'JD-1', note: '已结清', recordNumber: 'JK-20261120-00001' })];
    const rows = borrowingCsvRows(records, borrowers, accounts);
    expect(rows[0]).toEqual(['单据号', '类型', '借款人', '金额（元）', '资金账户', '发生日期', '核实状态', '外部单据号', '备注']);
    expect(rows[1]).toEqual(['JK-20261120-00001', '归还', '李四', '205.00', '基本户', '2026-11-20', '已核实', 'JD-1', '已结清']);
    expect(rows[1][0]).toBe('JK-20261120-00001');
    expect(borrowingCsvFilename(new Date(2026, 10, 29))).toBe('借款还款记录-20261129.csv');
  });

  it('sorts by borrower snapshot name and status', () => {
    const records = [
      record({ id: 'r1', borrowerId: 'b1', borrowerName: 'A客户', status: 'verified' }),
      record({ id: 'r2', borrowerId: 'b2', borrowerName: 'C客户', status: 'pending' }),
      record({ id: 'r3', borrowerId: 'b1', borrowerName: 'B客户', status: 'rejected' }),
    ];
    expect(sortBorrowingRecords(records, 'borrowerName', 'asc').map(item => item.borrowerName)).toEqual(['A客户', 'B客户', 'C客户']);
    expect(sortBorrowingRecords(records, 'status', 'asc').map(item => item.status)).toEqual(['pending', 'rejected', 'verified']);
    expect(sortBorrowingRecords(records, 'borrowerName', 'desc')[0].id).toBe('r2');
  });
});
