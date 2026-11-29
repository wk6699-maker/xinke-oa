import { expect, test } from '@playwright/test';

for (const scenario of ['complete', 'incompleteInitial', 'incompletePersistent', 'reverified'] as const) {
test(`revokes verification safely through an app dialog: ${scenario}`, async ({ page }) => {
  page.on('pageerror', error => { throw error; });
  const item = { key: 'cost:payment', sourceType: 'costPayment', sourceId: 'cost:payment', documentNumber: 'FK202611280001', fingerprint: 'fixture', amountMinor: 5000, occurredOn: '2026-11-28', method: 'bank', issues: [], status: 'verified', eventId: 'event', eventVersion: 1 };
  let revoked = false;
  const commands: Record<string, unknown>[] = [];
  let reads = 0;
  await page.route('**/api/funds/history', route => {
    reads++;
    const current = scenario === 'incompletePersistent' || scenario === 'incompleteInitial' && reads === 1
      ? { ...item, eventVersion: undefined }
      : scenario === 'reverified' && reads > 1 ? { ...item, eventId: 'new-event' } : item;
    return route.fulfill({ json: { version: 1, pending: revoked ? [{ ...item, status: 'pending' }] : [], verified: revoked ? [] : [current], excluded: [] } });
  });
  await page.route('**/api/funds/commands', async route => {
    commands.push(route.request().postDataJSON());
    revoked = true;
    await route.fulfill({ json: { ok: true } });
  });
  await page.route('**/__funds_revoke_test', route => route.fulfill({ contentType: 'text/html', body: `<div id="root"></div><script type="module">
    import RefreshRuntime from '/@react-refresh';
    RefreshRuntime.injectIntoGlobalHook(window);
    window.$RefreshReg$ = () => {};
    window.$RefreshSig$ = () => type => type;
    window.__vite_plugin_react_preamble_installed__ = true;
    const { default: React } = await import('/node_modules/.vite/deps/react.js');
    const { default: ReactDOM } = await import('/node_modules/.vite/deps/react-dom_client.js');
    const { FundsHistory } = await import('/src/components/FundsHistory.tsx');
    ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(FundsHistory, { userId: 'revoke-test', accounts: [], embedded: true, onClose() {}, onSaved() {} }));
  </script>` }));
  // Simulate browsers that suppress native prompt dialogs.
  await page.addInitScript(() => { window.prompt = () => null; });
  await page.goto('/__funds_revoke_test');
  await page.getByRole('button', { name: '撤销核实', exact: true }).click();
  await expect(page.getByRole('heading', { name: '撤销核实', exact: true })).toBeVisible();
  expect(commands).toHaveLength(0);
  await page.getByRole('button', { name: '取消', exact: true }).click();
  expect(commands).toHaveLength(0);
  await page.getByRole('button', { name: '撤销核实', exact: true }).click();
  await page.getByLabel('撤销原因').fill('账户需要重新核对');
  await page.getByRole('button', { name: '确认撤销', exact: true }).click();
  if (scenario === 'incompletePersistent' || scenario === 'reverified') {
    await expect(page.getByText(scenario === 'incompletePersistent'
      ? '接口未返回完整核实记录编号和版本，请检查本地后端是否已更新并重启'
      : '该单据已重新核实，请关闭弹窗后重新选择', { exact: true })).toBeVisible();
    expect(commands).toHaveLength(0);
    return;
  }
  await expect(page.getByRole('button', { name: '核实归属', exact: true })).toBeVisible();
  expect(commands).toHaveLength(1);
  expect(commands[0]).toMatchObject({ type: 'funds.reconcile.revoke', eventId: 'event', eventVersion: 1, reason: '账户需要重新核对' });
});
}
