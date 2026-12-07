import { describe, expect, it } from 'vitest';
import { calculateCostDraftProfit, calculateFeeSettlement } from '../../src/services/feeSettlement';

const fee = { docId: 'fee', clientId: 'client', fee: 100, paid: 20 };
const amount = (value: number) => ({ docId: 'fee', clientId: 'client', amount: value });

describe('fee settlement', () => {
  it('previews the whole fee profit while replacing only the edited cost', () => {
    const record = { ...fee, fee: 30000 };
    const costs = [520, -520, 520, 500, 2000, 500, 600, 1000].map((value, index) => ({ ...amount(value), id: `cost-${index}` }));
    expect(calculateCostDraftProfit(record, costs, 500, 'cost-3')).toBe(24880);
    expect(calculateCostDraftProfit(record, costs, 800, 'cost-3')).toBe(24580);
    expect(calculateCostDraftProfit(record, costs, 100)).toBe(24780);
    expect(calculateCostDraftProfit(record, [...costs, { ...amount(999), id: 'other', clientId: 'other' }], 500, 'cost-3')).toBe(24880);
  });
  it('combines base payments, multiple receipts and costs', () => {
    expect(calculateFeeSettlement(fee, [amount(30), amount(10)], [amount(25), amount(5)]))
      .toEqual({ revenue: 100, received: 60, cost: 30, profit: 70, arrears: 40, refundable: 0 });
  });
  it('accounts for refunds and returned inventory costs', () => {
    expect(calculateFeeSettlement({ ...fee, fee: 50 }, [amount(80), amount(-30)], [amount(40), amount(-15)]))
      .toEqual({ revenue: 50, received: 70, cost: 25, profit: 25, arrears: 0, refundable: 20 });
  });
  it('excludes another customer with the same number and another fee of this customer', () => {
    const unrelated = [{ ...amount(999), clientId: 'other' }, { ...amount(999), docId: 'other' }];
    expect(calculateFeeSettlement(fee, unrelated, unrelated))
      .toEqual({ revenue: 100, received: 20, cost: 0, profit: 100, arrears: 80, refundable: 0 });
  });
  it('does not mutate financial records or impose rounding on legacy amounts', () => {
    const record = Object.freeze({ ...fee, fee: 0.5, paid: 0 });
    const payments = Object.freeze([Object.freeze(amount(0.125))]);
    expect(calculateFeeSettlement(record, payments).received).toBe(0.125);
  });
});
