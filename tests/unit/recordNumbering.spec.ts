import { describe, expect, it } from 'vitest';
import { assignRecordNumbers, normalizeRecordNumbers } from '../../server/record-numbering.mjs';
import { recordNumber } from '../../src/services/recordNumber';

describe('business record numbers', () => {
  it('uses the original numeric inventory document number for existing and new documents', () => {
    const doc = { id: '2026112400001', kind: 'purchase', recordNumber: 'CG-20261124-00001' };
    expect(recordNumber(doc)).toBe(doc.id);
    const next = assignRecordNumbers({ inventory: { documents: [doc] } }, { inventory: { documents: [{ ...doc }, { id: '2026112400002', kind: 'purchase' }] } });
    expect(next.inventory.documents.map(recordNumber)).toEqual(['2026112400001', '2026112400002']);
  });
  const now = new Date('2026-11-23T16:01:00Z');
  it('assigns Shanghai creation dates, consistent format and separate business sequences without changing IDs', () => {
    const next = { records: [{ id: 'fee', docId: 'old-reference' }], payments: [{ id: 'payment', docId: 'old-reference' }], inventory: { documents: [{ id: 'doc', kind: 'purchase', lines: [{ id: 'line' }] }] } };
    assignRecordNumbers({}, next, now);
    expect(recordNumber(next.records[0])).toBe('FY-20261124-00001');
    expect(recordNumber(next.payments[0])).toBe('HK-20261124-00001');
    expect(recordNumber(next.inventory.documents[0])).toBe('CG-20261124-00001');
    expect(recordNumber(next.inventory.documents[0].lines[0])).toBe('MX-20261124-00001');
    expect(next.records[0].docId).toBe('old-reference');
    expect(next.records[0].id).toBe('fee');
  });
  it('preserves historical records and rejects client-supplied numbers and counters', () => {
    const next = { records: [{ id: 'old', recordNumber: 'spoof' }, { id: 'new', recordNumber: 'spoof' }], recordNumbering: { counters: { 'FY-20261124': 999 } } };
    assignRecordNumbers({ records: [{ id: 'old' }] }, next, now);
    expect(next.records[0].recordNumber).toBeUndefined();
    expect(next.records[1].recordNumber).toBe('FY-20261124-00001');
  });
  it('keeps numbers on edit, does not reuse deleted numbers, and restores omitted metadata', () => {
    const first = assignRecordNumbers({}, { records: [{ id: 'a' }, { id: 'b' }] }, now);
    const second = assignRecordNumbers(first, { records: [{ id: 'b', recordNumber: 'spoof' }, { id: 'c' }] }, now);
    expect(second.records.map(recordNumber)).toEqual(['FY-20261124-00002', 'FY-20261124-00003']);
    const third = assignRecordNumbers(second, { records: [{ id: 'a' }] }, now);
    expect(third.records.map(recordNumber)).toEqual(['FY-20261124-00001']);
  });
  it('numbers duplicate projections of a payment only once', () => {
    const next = assignRecordNumbers({}, { costs: [{ id: 'a', paymentRecords: [{ id: 'shared' }] }, { id: 'b', paymentRecords: [{ id: 'shared' }] }] }, now);
    expect(next.costs[0].paymentRecords[0].recordNumber).toBe(next.costs[1].paymentRecords[0].recordNumber);
    expect(next.costs[0].paymentRecords[0].recordNumber).toBe('FK202611240001');
    expect(next.recordNumbering.counters['costPayment-FK-20261124']).toBe(1);
  });
  it('increments cost payment IDs per Shanghai creation day and preserves them on edit and deletion', () => {
    const first = assignRecordNumbers({}, { costs: [{ id: 'c', paymentRecords: [{ id: 'a' }, { id: 'b' }] }] }, now);
    expect(first.costs[0].paymentRecords.map(recordNumber)).toEqual(['FK202611240001', 'FK202611240002']);
    const edited = assignRecordNumbers(first, { costs: [{ id: 'c', paymentRecords: [{ id: 'b', recordNumber: 'fake' }, { id: 'c' }] }] }, now);
    expect(edited.costs[0].paymentRecords.map(recordNumber)).toEqual(['FK202611240002', 'FK202611240003']);
    const tomorrow = assignRecordNumbers(edited, { costs: [{ id: 'c', paymentRecords: [{ id: 'b' }, { id: 'd' }] }] }, new Date('2026-11-24T16:01:00Z'));
    expect(tomorrow.costs[0].paymentRecords.map(recordNumber)).toEqual(['FK202611240002', 'FK202611250001']);
  });
  it('does not alter old payment IDs or collide with other payment numbering formats', () => {
    const current = { costs: [{ id: 'c', paymentRecords: [{ id: 'old', recordNumber: 'FK-20261124-00001' }] }] };
    const next = assignRecordNumbers(current, { costs: [{ id: 'c', paymentRecords: [{ id: 'old' }, { id: 'new' }] }], dailyExpenses: [{ id: 'e', paymentRecords: [{ id: 'expense' }] }] }, now);
    expect(next.costs[0].paymentRecords.map(recordNumber)).toEqual(['FK-20261124-00001', 'FK202611240001']);
    expect(next.dailyExpenses[0].paymentRecords[0].recordNumber).toBe('FK-20261124-00001');
  });
  it('rejects cost payment sequence overflow instead of producing a fifth digit', () => {
    expect(() => assignRecordNumbers({ recordNumbering: { counters: { 'costPayment-FK-20261124': 9999 }, assigned: {} } }, { costs: [{ id: 'c', paymentRecords: [{ id: 'new' }] }] }, now)).toThrow('四位编号已用完');
  });
  it('numbers a borrowing record that arrived without one', () => {
    const current = { funds: { borrowingRecords: [{ id: 'b1', type: '借出', occurredOn: '2026-11-20' }] } };
    const next = { funds: { borrowingRecords: [{ id: 'b1', type: '借出', occurredOn: '2026-11-20' }] } };
    assignRecordNumbers(current, next, now);
    expect(next.funds.borrowingRecords[0].recordNumber).toBe('JK-20261120-00001');
  });
  it('keeps numbers out of other collections that already existed without one', () => {
    const current = { records: [{ id: 'r1' }] };
    const next = assignRecordNumbers(current, { records: [{ id: 'r1' }] }, now);
    expect(next.records[0].recordNumber).toBeUndefined();
  });
  it('uses different identities for lines from different documents', () => {
    const next = assignRecordNumbers({}, { inventory: { documents: [{ id: 'a', lines: [{ id: 'line' }] }, { id: 'b', lines: [{ id: 'line' }] }] } }, now);
    expect(next.inventory.documents[0].lines[0].recordNumber).not.toBe(next.inventory.documents[1].lines[0].recordNumber);
  });
  it('numbers each payroll installment on its own, and a new one does not renumber the settled ones', () => {
    const first = assignRecordNumbers({}, { payroll: { records: [{ id: 'salary', paymentRecords: [{ id: 'p1' }, { id: 'p2' }] }] } }, now);
    expect(first.payroll.records[0].paymentRecords.map(recordNumber)).toEqual(['FK-20261124-00001', 'FK-20261124-00002']);
    // 已核实那一笔的单号在补登记新的一笔时保持不变——单号变化不能改到已入账证据。
    const settled = structuredClone(first);
    settled.payroll.records[0].paymentRecords[0].status = 'verified';
    const second = assignRecordNumbers(settled, { payroll: { records: [{ id: 'salary', paymentRecords: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }] }] } }, new Date('2026-11-24T16:01:00Z'));
    expect(second.payroll.records[0].paymentRecords.map(recordNumber)).toEqual(['FK-20261124-00001', 'FK-20261124-00002', 'FK-20261125-00001']);
  });
  // 存量工资在单号机制上线前就存在，从来没有单号；不补号它们永远显示不出「来源编号」。
  it('backfills numbers for historical payroll records and installments from their own creation date', () => {
    const before = {
      payroll: {
        records: [{
          id: 'old-salary',
          month: '2026-08',
          createdAt: '2026-08-15T02:30:00.000Z',
          paymentRecords: [{ id: 'old-pay', amountMinor: 100, createdAt: '2026-08-20T03:00:00.000Z' }],
        }],
      },
    };
    const next = structuredClone(before);
    next.payroll.records[0].note = 'edited';
    assignRecordNumbers(before, next, now);
    // 日期取记录自己的创建日（上海时区），不是补号那天的日期，否则 72 条历史工资会挤在同一天。
    expect(next.payroll.records[0].recordNumber).toBe('GZ-20260815-00001');
    expect(next.payroll.records[0].paymentRecords[0].recordNumber).toBe('FK-20260820-00001');
  });
  it('keeps a backfilled payroll number stable across later writes', () => {
    const before = { payroll: { records: [{ id: 's1', createdAt: '2026-08-15T02:30:00.000Z' }] } };
    const first = structuredClone(before);
    assignRecordNumbers(before, first, now);
    expect(first.payroll.records[0].recordNumber).toBe('GZ-20260815-00001');
    const second = structuredClone(first);
    second.payroll.records[0].note = 'again';
    assignRecordNumbers(first, second, new Date('2026-12-20T00:00:00Z'));
    expect(second.payroll.records[0].recordNumber).toBe('GZ-20260815-00001');
  });
  it('gives manual costs their own supplier expense number series, separate from purchase orders', () => {
    const next = assignRecordNumbers({}, { costs: [{ id: 'manual', createdAt: '2026-11-20T02:00:00.000Z' }], inventory: { documents: [{ id: 'purchase', kind: 'purchase', lines: [] }] } }, now);
    expect(next.costs[0].recordNumber).toMatch(/^[A-Z]{2}-20261120-\d{5}$/);
    expect(next.costs[0].recordNumber).not.toBe(next.inventory.documents[0].recordNumber);
    expect(next.inventory.documents[0].recordNumber).toBe('CG-20261124-00001');
  });
  it('backfills a supplier expense number for a historical manual cost, replacing the legacy cost number', () => {
    const before = { costs: [{ id: 'old', createdAt: '2026-10-05T02:00:00.000Z', recordNumber: 'CB-20261005-00001' }] };
    const next = structuredClone(before);
    assignRecordNumbers(before, next, now);
    expect(next.costs[0].recordNumber).toMatch(/^[A-Z]{2}-20261005-\d{5}$/);
    expect(next.costs[0].recordNumber).not.toBe('CB-20261005-00001');
    const later = structuredClone(next);
    later.costs[0].note = 'edited';
    assignRecordNumbers(next, later, new Date('2026-12-20T00:00:00Z'));
    expect(later.costs[0].recordNumber).toBe(next.costs[0].recordNumber);
  });
  it('keeps inventory-generated costs on the old cost numbering and does not number them as supplier expenses', () => {
    const next = assignRecordNumbers({}, { costs: [{ id: 'auto', sourceId: 'doc-1', costType: '商品出库', createdAt: '2026-11-20T02:00:00.000Z' }] }, now);
    expect(next.costs[0].recordNumber).toBe('CB-20261124-00001');
    const current = { costs: [{ id: 'legacy-auto', sourceId: 'doc-2', costType: '商品出库', createdAt: '2026-10-01T02:00:00.000Z' }] };
    const written = assignRecordNumbers(current, structuredClone(current), now);
    expect(written.costs[0].recordNumber).toBeUndefined();
  });
  it('normalizes legacy manual costs on the read path without a write, yielding the same number each read', () => {
    const legacy = () => ({ costs: [{ id: 'legacy', createdAt: '2026-10-05T02:00:00.000Z' }] });
    const first = normalizeRecordNumbers(legacy()) as { costs: { recordNumber?: string }[] };
    expect(first.costs[0].recordNumber).toMatch(/^[A-Z]{2}-20261005-\d{5}$/);
    const again = normalizeRecordNumbers(legacy()) as { costs: { recordNumber?: string }[] };
    expect(again.costs[0].recordNumber).toBe(first.costs[0].recordNumber);
  });
  it('leaves payloads without unnumbered manual costs untouched', () => {
    const payload = { costs: [{ id: 'auto', sourceId: 'doc-1', createdAt: '2026-10-05T02:00:00.000Z' }] };
    expect(normalizeRecordNumbers(payload)).toBe(payload);
    expect((payload.costs[0] as { recordNumber?: string }).recordNumber).toBeUndefined();
  });
});
