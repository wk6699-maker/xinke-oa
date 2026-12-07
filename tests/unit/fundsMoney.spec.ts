import { expect, it } from 'vitest';
import { fundsDecimalToMinor, fundsMinorToDecimal } from '../../src/services/fundsMoney';

it('round-trips signed safe integer cents without floating point rounding', () => {
  for (const value of [0, 1, -1, 12025, -100, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER]) {
    expect(fundsDecimalToMinor(fundsMinorToDecimal(value))).toBe(value);
  }
  expect(fundsMinorToDecimal(Number.MAX_SAFE_INTEGER)).toBe('90071992547409.91');
  expect(fundsDecimalToMinor(' 12.3 ')).toBe(1230);
});

it('rejects unsupported amounts instead of rounding silently', () => {
  for (const value of ['', '1.001', '1e3', 'NaN', '1,000', '90071992547409.92', '-90071992547409.92']) expect(() => fundsDecimalToMinor(value)).toThrow();
  expect(() => fundsMinorToDecimal(0.1)).toThrow();
});
