import { describe, expect, it } from 'vitest';
import { matchesPurchaseSearch } from '../../src/services/purchaseSearch';

describe('purchase document search', () => {
  const products = [
    { id: 'first', name: 'Camera', code: 'CAM01', specification: 'Model A' },
    { id: 'second', name: 'Network Switch', code: 'SW02', specification: 'Model B' },
  ];
  const document = { lines: [{ productId: 'first' }, { productId: 'second' }] };

  it.each(['switch', ' NETWORK SWITCH ', 'sw02', 'model b', 'camera', 'Supplier A', 'PO001', 'doc-id', ''])('matches %j across all lines and original fields', search => {
    expect(matchesPurchaseSearch(document, products, ['PO001', 'Supplier A'], 'doc-id', search)).toBe(true);
  });

  it('does not match unrelated products', () => {
    expect(matchesPurchaseSearch(document, products, [], 'doc-id', 'unrelated')).toBe(false);
  });

  it('matches the saved product name when the product no longer exists', () => {
    expect(matchesPurchaseSearch({ lines: [{ productId: 'removed', productName: 'Saved Switch' }] }, [], [], 'doc-id', 'saved')).toBe(true);
  });
});
