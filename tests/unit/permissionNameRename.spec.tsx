import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { allPermissions } from '../../src/services/appBootstrap';
import { pageTitle } from '../../src/services/pageTitles';

it('权限项清单里 supplierPurchaseView 的显示名改为上下游付款管理，键名不变', () => {
  const option = allPermissions.find(item => item.key === 'supplierPurchaseView');
  expect(option?.label).toBe('上下游付款管理');
  expect(allPermissions.some(item => item.label === '上下游采购结算')).toBe(false);
});

it('上下游付款页的页面标题改为上下游付款管理', () => {
  expect(pageTitle('financial', {
    selected: false, financialView: 'supplierPurchases', inventoryView: 'stock', inventoryTabs: [],
  })).toBe('上下游付款管理');
});
