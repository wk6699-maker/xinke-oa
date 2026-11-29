import { describe, expect, it } from 'vitest';
import { amountInWords, dispatchPrintHtml } from '../../src/services/dispatchPrint';
import type { InventoryData, InventoryDocument } from '../../src/types/inventory';

export const printData = { products: [{ id: 'p', name: '光纤设备', specification: 'MODEL-X', unit: '台' }], clients: [{ id: 'c', company: '测试客户' }] } as unknown as InventoryData;
export const printDocument = { id: 'XS-001', kind: 'dispatch', status: 'confirmed', clientId: 'c', date: '2026-11-15', mode: 'sale', note: '<script>alert(1)</script>', lines: Array.from({ length: 9 }, () => ({ productId: 'p', quantity: 2, unitPrice: 8, cost: 999999, serials: [{ serial: 'SN-001', mac: '' }], deviceIds: [] })) } as unknown as InventoryDocument;

describe('客户出库打印', () => {
  it('分页小计与整单合计独立，不包含成本且转义外部文字', () => {
    const html = dispatchPrintHtml(printDocument, printData, '操作员', true);
    expect(html).toContain('第 1/2 页');
    expect(html).toContain('第 2/2 页');
    expect(html).toContain('本页小计：128.00 元');
    expect(html).toContain('本页小计：16.00 元');
    expect(html).toContain('整单合计：144.00 元');
    expect(html).toContain('壹佰肆拾肆元整');
    expect(html).toContain('MODEL-X');
    expect(html).toContain('SN-001');
    expect(html).not.toContain('999999');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });
  it('无销售价格权限或关联费用出库不展示价格及总额', () => {
    for (const html of [dispatchPrintHtml(printDocument, printData, '', false), dispatchPrintHtml({ ...printDocument, mode: 'linked' }, printData, '', true)]) {
      expect(html).not.toContain('销售单价');
      expect(html).not.toContain('整单合计');
      expect(html).toContain('商品型号');
    }
  });
  it('空价与零价明确提示，不自动视为赠品', () => {
    const html = dispatchPrintHtml({ ...printDocument, lines: [{ ...printDocument.lines[0], unitPrice: '' }, { ...printDocument.lines[0], unitPrice: 0 }] }, printData, '', true);
    expect(html).toContain('未填写');
    expect(html).toContain('零价（待核实）');
    expect(html).toContain('整单已知金额');
    expect(html).not.toContain('整单合计');
  });
  it('仅允许已确认出库单', () => {
    expect(() => dispatchPrintHtml({ ...printDocument, status: 'draft' }, printData, '', true)).toThrow();
    expect(() => dispatchPrintHtml({ ...printDocument, kind: 'purchase' }, printData, '', true)).toThrow();
  });
  it('金额大写处理零、角分及跨万位', () => {
    expect(amountInWords(40600)).toBe('肆佰零陆元整');
    expect(amountInWords(0)).toBe('零元整');
    expect(amountInWords(10001)).toBe('壹佰元零壹分');
    expect(amountInWords(100000001)).toBe('壹佰万元零壹分');
    expect(amountInWords(10001000100)).toBe('壹亿零壹万零壹元整');
    expect(amountInWords(110)).toBe('壹元壹角');
  });
});
