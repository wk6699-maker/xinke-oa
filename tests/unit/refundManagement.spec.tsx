import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// 两个业务主体都按需懒加载且依赖接口，外壳测试只关心页签与面板的分发，主体用替身。
vi.mock('../../src/components/pages/CustomerRefundsView', () => ({
  CustomerRefundsView: ({ sourceId }: { sourceId?: string }) =>
    createElement('div', { 'data-testid': 'customer-refunds-body', 'data-source': sourceId ?? '' }),
}));
vi.mock('../../src/components/pages/InventoryView', () => ({
  InventoryView: ({ view, sourceId }: { view: string; sourceId?: string }) =>
    createElement('div', { 'data-testid': 'supplier-refunds-body', 'data-view': view, 'data-source': sourceId ?? '' }),
}));

import { RefundManagement } from '../../src/components/RefundManagement';

const noop = () => {};

function renderRefunds(overrides: Partial<Parameters<typeof RefundManagement>[0]> = {}) {
  return renderToStaticMarkup(
    createElement(RefundManagement, {
      tab: 'customer',
      onTabChange: noop,
      canViewCustomerRefunds: true,
      canViewSupplierRefunds: true,
      employees: [],
      onViewChange: noop,
      onClient: noop,
      onChanged: noop,
      ...overrides,
    }),
  );
}

describe('退款管理板块外壳', () => {
  it('renders the board header with title and toolbar slot, tabs on their own row', () => {
    const html = renderRefunds();
    // 三层结构：卡片头签行（标题 + 工具条槽位）→ 独立页签行 → 页签内容。
    expect(html).toContain('supplier-accounting-header');
    expect(html).toContain('<h3>退款管理</h3>');
    expect(html).toContain('class="board-header-toolbar" aria-label="退款管理工具栏"');
    expect(html).toContain('funds-tabs-row');
    expect(html).not.toContain('tab-row-with-toolbar');
    expect(html.indexOf('退款管理工具栏')).toBeLessThan(html.indexOf('role="tablist"'));
    expect(html).toContain('role="tablist"');
    expect(html).toContain('供应商退款管理');
    expect(html).toContain('客户退款管理');
    expect(html.indexOf('供应商退款管理')).toBeLessThan(html.indexOf('客户退款管理'));
    // 默认落在客户页签。
    expect(html).toContain('id="refund-panel-customer"');
    expect(html).toContain('data-testid="customer-refunds-body"');
  });

  it('renders only the customer tab when only the customer refund permission is granted', () => {
    const html = renderRefunds({ canViewSupplierRefunds: false });
    expect(html).toContain('客户退款管理');
    expect(html).not.toContain('供应商退款管理');
    expect(html).toContain('role="tablist"');
    expect(html).toContain('data-testid="customer-refunds-body"');
    expect(html).not.toContain('data-testid="supplier-refunds-body"');
    // 只剩一个页签时页签行照常显示。
    expect(html).toContain('role="tab"');
  });

  it('renders only the supplier tab when only the supplier refund permission is granted', () => {
    const html = renderRefunds({
      tab: 'supplier',
      canViewCustomerRefunds: false,
      canViewSupplierRefunds: true,
    });
    expect(html).toContain('供应商退款管理');
    expect(html).not.toContain('客户退款管理');
    expect(html).toContain('role="tablist"');
    expect(html).toContain('data-testid="supplier-refunds-body"');
    // 供应商页签承载 InventoryView 的 financialReturns 形态。
    expect(html).toContain('data-view="financialReturns"');
    expect(html).not.toContain('data-testid="customer-refunds-body"');
  });

  it('renders nothing when neither refund permission is granted', () => {
    const html = renderRefunds({ canViewCustomerRefunds: false, canViewSupplierRefunds: false });
    expect(html).toBe('');
  });

  it('falls back to the first visible tab when the current tab has no permission', () => {
    const html = renderRefunds({ tab: 'supplier', canViewSupplierRefunds: false });
    const customerTab = html.indexOf('id="refund-tab-customer"');
    const supplierTab = html.indexOf('id="refund-tab-supplier"');
    expect(customerTab).toBeGreaterThan(-1);
    expect(supplierTab).toBe(-1);
    // 客户页签被选中，面板可见。
    expect(html).toMatch(/id="refund-tab-customer"[^>]*aria-selected="true"/);
    expect(html).toContain('data-testid="customer-refunds-body"');
  });

  it('passes the source id to both tab bodies so 来源定位 can land on a record', () => {
    const html = renderRefunds({ sourceId: 'doc-42' });
    expect(html).toMatch(/data-testid="customer-refunds-body"[^>]*data-source="doc-42"/);
    expect(html).toMatch(/data-testid="supplier-refunds-body"[^>]*data-source="doc-42"/);
  });
});
