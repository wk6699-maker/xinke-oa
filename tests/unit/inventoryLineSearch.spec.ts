import { describe, expect, it } from 'vitest';
import { createInventoryLineKeywords } from '../../src/services/inventoryLineSearch';

describe('inventory line search keywords', () => {
  const product = { id: 'p', name: 'Camera', specification: 'MODEL-X' };
  const device = { id: 'd', serial: 'DEVICE-SN', mac: 'DEVICE-MAC' };
  const line = { productId: 'p', productName: 'Saved name', deviceIds: ['d'], serials: [{ serial: 'LINE-SN', mac: 'LINE-MAC' }] };

  it('includes saved names, current names, models, and both serial sources for every line', () => {
    const keywords = createInventoryLineKeywords([product], [device]);
    expect(keywords([line, line])).toEqual(Array(2).fill([
      'Saved name', 'Camera', 'MODEL-X', 'LINE-SN', 'LINE-MAC', 'DEVICE-SN', 'DEVICE-MAC',
    ]).flat());
  });

  it('preserves dataset order, repeated dataset entries, and unique device selection', () => {
    const other = { id: 'other', serial: 'OTHER', mac: '' };
    const keywords = createInventoryLineKeywords([product, { ...product, name: 'Duplicate' }], [device, other, device]);
    expect(keywords([{ ...line, deviceIds: ['other', 'd', 'd', 'missing'], serials: [] }])).toEqual([
      'Saved name', 'Camera', 'MODEL-X', 'DEVICE-SN', 'DEVICE-MAC', 'OTHER', '', 'DEVICE-SN', 'DEVICE-MAC',
    ]);
  });

  it('retains empty slots and saved names when references are missing', () => {
    const keywords = createInventoryLineKeywords([], []);
    expect(keywords([{ ...line, serials: [] }])).toEqual(['Saved name', undefined, undefined]);
    expect(keywords([{ ...line, productName: undefined, serials: [] }])).toEqual([undefined, undefined, undefined]);
    expect(keywords([])).toEqual([]);
  });

  it('does not mutate inputs or retain a previous line selection', () => {
    const input = { products: [product], devices: [device], lines: [line] };
    const original = structuredClone(input);
    const keywords = createInventoryLineKeywords(input.products, input.devices);
    keywords(input.lines);
    expect(keywords([{ ...line, deviceIds: [], serials: [] }])).toEqual(['Saved name', 'Camera', 'MODEL-X']);
    expect(input).toEqual(original);
  });
});
