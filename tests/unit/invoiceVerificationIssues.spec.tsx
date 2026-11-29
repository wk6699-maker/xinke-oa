import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { InvoiceVerificationIssues } from '../../src/components/InvoiceVerificationIssues';
import type { InvoiceModel } from '../../shared/invoice-model.mjs';

describe('发票待核实问题入口', () => {
  it('没有问题时不显示入口', () => {
    expect(renderToStaticMarkup(createElement(InvoiceVerificationIssues, { entries: [], onLocate: () => {} }))).toBe('');
  });
  it('展示问题原因，身份歧义时不提供错误定位', () => {
    const model: InvoiceModel = { schemaVersion: 2, invoices: [], allocations: [], issues: [
      { entryId: 'unknown', code: 'missingNumber' }, { entryId: null, code: 'invalidIdentity' },
      { entryId: 'old', code: 'duplicateNumber' },
    ] };
    const html = renderToStaticMarkup(createElement(InvoiceVerificationIssues, { model, entries: [], onLocate: () => {} }));
    expect(html).toContain('待核实问题（3）');
    expect(html).toContain('缺少发票号码');
    expect(html).toContain('有效发票号码重复');
    expect(html).not.toContain('查看登记');
  });
});
