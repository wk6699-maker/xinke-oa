import { describe, expect, it } from 'vitest';
import { followInvoiceTotalAmount, invoiceAllocationAmountMinor } from '../../src/services/invoiceAllocationAmounts';

const row = (key: string, amountMinor: number, maxMinor: number) => ({ key, amountMinor, maxMinor });

describe('发票总金额变化时分配金额按比例跟随', () => {
  it('按当前分配比例重算已勾选的业务来源', () => {
    const result = followInvoiceTotalAmount(18000, [row('a', 8000, 10000), row('b', 10000, 10000)]);
    expect(result).toEqual({ a: 8000, b: 10000 });
  });

  it('合计始终精确等于发票总金额，余数按小数部分分配', () => {
    const result = followInvoiceTotalAmount(10000, [row('a', 10000, 100000), row('b', 10000, 100000), row('c', 10000, 100000)]);
    expect(result).toEqual({ a: 3334, b: 3333, c: 3333 });
    expect(Object.values(result!).reduce((sum, value) => sum + value, 0)).toBe(10000);
  });

  it('按比例分到的份额超过可登记金额时封顶，剩余额度再分给其它来源', () => {
    const result = followInvoiceTotalAmount(25000, [row('a', 10000, 10000), row('b', 5000, 100000)]);
    expect(result).toEqual({ a: 10000, b: 15000 });
  });

  it('所有来源可登记金额都装不下时，全部封顶并保留超出部分', () => {
    const result = followInvoiceTotalAmount(25000, [row('a', 10000, 10000), row('b', 5000, 10000)]);
    expect(result).toEqual({ a: 10000, b: 10000 });
  });

  it('当前分配金额都是 0 时按可登记金额比例分摊', () => {
    const result = followInvoiceTotalAmount(30000, [row('a', 0, 10000), row('b', 0, 20000)]);
    expect(result).toEqual({ a: 10000, b: 20000 });
  });

  it('总金额为空、非正数或没有勾选业务来源时不改分配金额', () => {
    expect(followInvoiceTotalAmount(0, [row('a', 8000, 10000)])).toBeNull();
    expect(followInvoiceTotalAmount(Number.NaN, [row('a', 8000, 10000)])).toBeNull();
    expect(followInvoiceTotalAmount(10000, [])).toBeNull();
  });

  it('把输入框里的元金额换算成分，非法输入返回 null', () => {
    expect(invoiceAllocationAmountMinor('180')).toBe(18000);
    expect(invoiceAllocationAmountMinor('0.01')).toBe(1);
    expect(invoiceAllocationAmountMinor('')).toBeNull();
    expect(invoiceAllocationAmountMinor('abc')).toBeNull();
    expect(invoiceAllocationAmountMinor('-5')).toBeNull();
    expect(invoiceAllocationAmountMinor('1.234')).toBeNull();
  });
});
