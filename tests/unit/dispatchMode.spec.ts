import { describe, expect, it } from 'vitest';
import { dispatchModeKeywords, dispatchModeLabel } from '../../src/services/dispatchMode';

describe('dispatch mode search labels', () => {
  it.each(['独立商品销售', '独立销售', '商品销售'])('finds sale documents by %s', query => {
    expect(dispatchModeKeywords('sale')).toContain(query);
    expect(dispatchModeKeywords('linked')).not.toContain(query);
  });
  it.each(['关联费用出库', '关联费用单据', '关联费用单'])('finds linked documents by %s', query => {
    expect(dispatchModeKeywords('linked')).toContain(query);
    expect(dispatchModeKeywords('sale')).not.toContain(query);
  });
  it('includes the displayed label and preserves the legacy linked fallback', () => {
    for (const mode of ['sale', 'linked', undefined]) {
      expect(dispatchModeKeywords(mode)).toContain(dispatchModeLabel(mode));
    }
    expect(dispatchModeLabel(undefined)).toBe('关联费用出库');
  });
});
