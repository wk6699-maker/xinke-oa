import { expect, it } from 'vitest';
import { calculateSalary, salaryFields } from '../../server/payroll.mjs';

const salary = () => Object.fromEntries(salaryFields.map((field: string) => [field, 0]));

it('derives gross, deductions and net from integer cents without mutating inputs', () => {
  const data = { ...salary(), base: 1000.01, performance: 100.02, bonus: 0.03, absence: 10.01, tax: 20.02 };
  const before = structuredClone(data);
  expect(calculateSalary(data)).toEqual({ ...data, gross: 1100.06, deduction: 30.03, net: 1070.03 });
  expect(data).toEqual(before);
});

it('accepts zero net but rejects missing, negative, nonfinite and fractional-cent items', () => {
  expect(calculateSalary({ ...salary(), base: 10, tax: 10 }).net).toBe(0);
  for (const value of [undefined, null, '1', NaN, Infinity, -1, 0.001, 10000000.01]) {
    expect(() => calculateSalary({ ...salary(), base: value })).toThrow('金额须为非负数');
  }
  expect(() => calculateSalary({ ...salary(), base: 10, tax: 10.01 })).toThrow('扣款合计不能超过应发工资');
});
