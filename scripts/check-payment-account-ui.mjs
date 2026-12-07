import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const origin = process.env.PREVIEW_URL || 'http://127.0.0.1:5173';
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => console.error(error.message));
  await page.route('**/api/funds/accounts', route => route.fulfill({ json: { version: 1, audit: [], accounts: [
    { id: 'bank-a', name: 'Test corporate account', kind: 'bank', enabled: true, effectiveRights: ['post'] },
    { id: 'cash-a', name: 'Test cash account', kind: 'cash', enabled: true, effectiveRights: ['post'] },
  ] } }));
  await page.route('**/__payment-account-check', route => route.fulfill({ contentType: 'text/html', body: `
    <html><head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body><div id="root"></div><script type="module">
    import RefreshRuntime from '/@react-refresh';
    RefreshRuntime.injectIntoGlobalHook(window);
    window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type;
    window.__vite_plugin_react_preamble_installed__ = true;
    </script><script type="module">
    import React from '/node_modules/.vite/deps/react.js';
    import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js';
    import { UnpaidCostsPanel } from '/src/components/UnpaidCostsPanel.tsx';
    import '/src/styles.css'; import '/src/ui-ux-overrides.css'; import '/src/mobile-overrides.css';
    ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(UnpaidCostsPanel, {
      userId:'ui-fixture', costs:[{id:'fixture-cost',docId:'2026112500001',clientId:'fixture-client',supplier:'Test supplier',amount:100,paymentStatus:'unpaid',note:'',createdAt:'2026-11-25'}],
      clients:[{id:'fixture-client',name:'Test customer'}],canPay:true,canEditPayment:false,canDeletePayment:false,
      formatMoney:String,onOpenClient:()=>{},upload:async()=>({id:'fixture-file',name:'voucher.txt',url:'/fixture',size:1,mime:'text/plain'}),removeUpload:async()=>{},onPay:async command=>{window.fixtureCommand=command;}
    }));</script></body></html>` }));
  await page.goto(`${origin}/__payment-account-check`);
  await page.getByRole('button', { name: '登记成本fixture-cost付款', exact: true }).click();
  const group = page.locator('.cost-payment-main-fields');
  await page.getByRole('combobox', { name: '付款方式', exact: true }).selectOption('bank-a');
  assert.equal(await page.locator('.cost-payment-splits').count(), 0);
  await group.locator('input[type=number]').fill('60');
  const boxes = await group.locator(':scope > label').evaluateAll(nodes => nodes.map(node => {
    const r = node.getBoundingClientRect(); return { x:r.x,y:r.y,width:r.width };
  }));
  assert.equal(boxes.length, 3);
  assert.ok(boxes.every(box => Math.abs(box.y-boxes[0].y)<2), JSON.stringify(boxes));
  assert.ok(boxes[1].x > boxes[0].x && boxes[2].x > boxes[1].x);
  await page.screenshot({ path: 'test-results/payment-account-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  const mobile = await group.locator(':scope > label').evaluateAll(nodes => nodes.map(node => {
    const r = node.getBoundingClientRect(); return { x:r.x,y:r.y,right:r.right };
  }));
  assert.ok(mobile[1].y > mobile[0].y && mobile[2].y > mobile[1].y);
  assert.ok(mobile.every(box => box.x >= 0 && box.right <= 390), JSON.stringify(mobile));
  await page.screenshot({ path: 'test-results/payment-account-mobile.png', fullPage: true });
  await page.locator('input[type=file]').setInputFiles({ name:'voucher.txt', mimeType:'text/plain', buffer:Buffer.from('fixture') });
  await page.getByRole('combobox', { name:'付款方式', exact:true }).selectOption('cash-a');
  await page.getByRole('button', { name:'确认付款', exact:true }).click();
  await page.waitForFunction(() => !!window.fixtureCommand);
  const command = await page.evaluate(() => window.fixtureCommand);
  assert.deepEqual(command.funds.splits, [{ accountId:'cash-a', amountMinor:6000 }]);
  assert.equal(command.funds.method, '现金');
  console.log('PASS: desktop/mobile layout, allocation UI removed, selected account receives full amount; mocked submission only.');
} finally { await browser.close(); }
