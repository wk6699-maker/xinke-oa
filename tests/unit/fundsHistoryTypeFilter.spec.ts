import { expect, it } from 'vitest';
import { filterBySourceType, fundsIssueLabels, fundsSourceLabels, sourceTypeOptions } from '../../src/services/fundsHistoryPresentation';

const items = [
  { sourceType: 'customerReceipt', issues: ['dateEvidenceMissing'] },
  { sourceType: 'payrollPayment', issues: [] },
  { sourceType: 'customerReceipt', issues: ['amountEvidenceMissing'] },
];

it('lists one option per type field, never per issue', () => {
  const options = sourceTypeOptions();
  expect(options.map(option => option.value)).toEqual(Object.keys(fundsSourceLabels));
  expect(options).toHaveLength(Object.keys(fundsSourceLabels).length);
  const issueKeys = Object.keys(fundsIssueLabels);
  expect(options.some(option => issueKeys.includes(option.value))).toBe(false);
  expect(options.map(option => option.label)).toEqual(Object.values(fundsSourceLabels));
});

it('filters by the type field and keeps every row of that type', () => {
  expect(filterBySourceType(items, 'customerReceipt')).toHaveLength(2);
  expect(filterBySourceType(items, 'payrollPayment')).toHaveLength(1);
});

it('treats the empty value as no filter and never matches a type that is absent', () => {
  expect(filterBySourceType(items, '')).toHaveLength(3);
  expect(filterBySourceType(items, 'borrowing')).toEqual([]);
});

it('does not let an issue key select rows, which is what the old dropdown did', () => {
  expect(filterBySourceType(items, 'dateEvidenceMissing')).toEqual([]);
});
