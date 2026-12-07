import { describe, expect, it } from 'vitest';
import { settlementTotals, type SettlementRow } from '../../src/components/SupplierSettlementDetails';

describe('settlementTotals', () => {
  it('sums every supplied row in cents and separates cash, offsets and outstanding amounts', () => {
    const rows: SettlementRow[] = Array.from({ length: 25 }, (_, index) => ({
      id: String(index), cells: [], settlementAmounts: { total: 0.3, paid: 0.1, offset: 0.1, remaining: 0.1 },
    }));
    expect(settlementTotals(rows)).toEqual({ total: 750, paid: 250, offset: 250, remaining: 250, unknown: 0 });
    expect(settlementTotals(rows.slice(0, 2))).toEqual({ total: 60, paid: 20, offset: 20, remaining: 20, unknown: 0 });
  });

  it('does not treat unverified purchases as unpaid and resets empty results', () => {
    expect(settlementTotals([{ id: 'unknown', cells: [], settlementAmounts: { total: 100, offset: 0 } }]))
      .toEqual({ total: 10000, paid: 0, offset: 0, remaining: 0, unknown: 1 });
    expect(settlementTotals([])).toEqual({ total: 0, paid: 0, offset: 0, remaining: 0, unknown: 0 });
  });
});
