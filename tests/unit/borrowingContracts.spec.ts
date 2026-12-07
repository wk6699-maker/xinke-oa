import { describe, expect, it } from 'vitest';
import { assignRecordNumbers } from '../../server/record-numbering.mjs';

const TODAY = new Date(2026, 11, 1); // 2026-12-01
const base = () => ({ funds: { borrowingRecords: [] } });

const record = (id: string, type: string, occurredOn: string) => ({
  id,
  type,
  borrowerId: 'b1',
  amountMinor: 100000,
  accountId: 'a1',
  occurredOn,
  status: 'pending',
  attachments: [{ id: 'f1', url: '/uploads/f1.png' }],
});

describe('borrowing record numbering contract', () => {
  it('derives the date segment from the occurrence date, not from the save date', () => {
    const next = { ...base(), funds: { borrowingRecords: [record('r1', '借出', '2026-11-20')] } };
    assignRecordNumbers(base(), next, TODAY);
    expect(next.funds.borrowingRecords[0].recordNumber).toBe('JK-20261120-00001');
  });

  it('uses JK for lending and HS for repayment, with per-date sequences', () => {
    const next = {
      ...base(),
      funds: {
        borrowingRecords: [record('r1', '借出', '2026-11-20'), record('r2', '借出', '2026-11-20'), record('r3', '收回', '2026-11-20'), record('r4', '归还', '2026-11-21')],
      },
    };
    assignRecordNumbers(base(), next, TODAY);
    expect(next.funds.borrowingRecords.map((row: { recordNumber: string }) => row.recordNumber)).toEqual([
      'JK-20261120-00001',
      'JK-20261120-00002',
      'HS-20261120-00001',
      'HS-20261121-00001',
    ]);
  });

  it('never reuses a number after a record is deleted, and keeps the number when editing', () => {
    const first = { ...base(), funds: { borrowingRecords: [record('r1', '借出', '2026-11-20')] } };
    assignRecordNumbers(base(), first, TODAY);
    expect(first.funds.borrowingRecords[0].recordNumber).toBe('JK-20261120-00001');

    const second = { ...base(), funds: { borrowingRecords: [record('r2', '借出', '2026-11-20')] } };
    assignRecordNumbers(first, second, TODAY);
    expect(second.funds.borrowingRecords[0].recordNumber).toBe('JK-20261120-00002');

    const edited = { ...second, funds: { borrowingRecords: [{ ...record('r2', '收回', '2026-11-20') }] } };
    assignRecordNumbers(second, edited, TODAY);
    expect(edited.funds.borrowingRecords[0].recordNumber).toBe('JK-20261120-00002');
  });
});
