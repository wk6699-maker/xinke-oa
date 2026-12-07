import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { InputNumber, isMoneyInput } from '../../src/components/ui';

it('accepts money strings with at most two decimals', () => {
  expect(isMoneyInput('')).toBe(true);
  expect(isMoneyInput('-')).toBe(true);
  expect(isMoneyInput('123')).toBe(true);
  expect(isMoneyInput('12.3')).toBe(true);
  expect(isMoneyInput('12.34')).toBe(true);
  expect(isMoneyInput('12.345')).toBe(false);
  expect(isMoneyInput('abc')).toBe(false);
});

it('renders as a text input carrying the decimal keyboard hint', () => {
  const html = renderToStaticMarkup(<InputNumber aria-label="金额" value="12.34" onChange={() => {}} />);
  expect(html).toContain('inputMode="decimal"');
  expect(html).toContain('type="text"');
  expect(html).toContain('aria-label="金额"');
  expect(html).toContain('value="12.34"');
});