import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

/**
 * 票 #20 的 232 端到端实测：移除一条费用记录的**最后一个附件**，必须真的发出 PUT。
 *
 * 缺陷链（复核 BLOCKER）：`projectServerShape` 在嵌套层把 `attachments: []` 当成
 * 「服务端会省略的缺键」丢掉，于是写回短路的 `upToDate()` 认为本地与 baseline 一致，
 * 不发 PUT —— 而附件文件本体已经在保存流程里 DELETE 掉了（`useRecordDomain.ts:548`）。
 * 结果服务端留着指向已删文件的断链附件，用户的删除被悄悄撤销。
 *
 * 断言点只有两个，但都在关键位置：
 * 1. 确实有 PUT 发出；
 * 2. PUT 体里那条记录的 `attachments` 是空数组（不是缺键，也不是旧的 `[att1]`）。
 *
 * **这条用例不承担反向验证职责**（实测结论，别指望它卡住缺陷）：
 * 把 `stateMerge.ts` 退回修复前，本用例仍然通过。原因是 UI 这一层的 PUT 由多个
 * 与附件无关的差异共同触发，写回短路在真实界面上根本不会命中：
 * - 编辑费用明细必然 `recordAudit`，`auditLogs` 从 `[]` 变成 `[{...}]`；
 * - 客户端补齐了 baseline 里没有的顶层键：`clientGroups`、`clientSubgroups`、
 *   `costTypes`、`dailyExpenseTypes`、`reimbursers`、`emailSchedule` 等。
 * 只要有一处差异，`storedDataMatchesBaseline` 就为 false，PUT 照发不误。
 *
 * 因此「嵌套空数组被当成缺键丢弃」这个缺陷只能靠 `tests/unit/stateMerge.spec.ts`
 * 与 `tests/unit/serverStateSync.spec.ts` 的四条探针卡住（已在 232 上做过反向验证：
 * 退回修复前源码，这四条转红）。本文件的价值是端到端确认「删除附件后服务端确实
 * 不再留着它」这条链路没有断，而不是证明短路逻辑正确。
 */

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
const WEB = 'http://127.0.0.1:5281';
const ATTACHMENT_ID = 'att-keep-1';
const ATTACHMENT_NAME = '凭证.pdf';

test.beforeAll(async () => {
  // fixture 默认那条记录的 attachments 是空的；这里预置一个附件，
  // 才有「删掉最后一个」这个场景。
  api = await inventoryFixture(5280, {
    setupPayload: payload => {
      payload.employees = ['张三'];
      payload.feeTypes = ['服务费'];
      payload.records = payload.records.map(record => ({
        ...record,
        attachments: [{ id: ATTACHMENT_ID, name: ATTACHMENT_NAME, url: `/uploads/${ATTACHMENT_ID}`, size: 1024 }],
      }));
    },
  });
  vite = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5281', '--strictPort'],
    { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } },
  );
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(WEB)).ok) return;
    } catch {
      /* 启动中 */
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Preview failed to start');
});

test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

async function loginAs(page: import('@playwright/test').Page) {
  await page.goto(WEB);
  if (await page.locator('.topbar').isVisible().catch(() => false)) return;
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
}

async function openCustomerFees(page: import('@playwright/test').Page) {
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '费用明细', exact: true }).click();
}

/**
 * 抓「`records` 里含 id=fee」的 PUT，返回那条记录。
 * 票 52 起费用保存走模块级 `PUT /api/state/records`（body `{ items }`），整包
 * `PUT /api/state`（body `{ payload }`）只在非模块字段变化时才会发；两种都认。
 */
function captureStatePutContaining(page: import('@playwright/test').Page, id: string) {
  const recordsOf = (request: import('@playwright/test').Request): Record<string, unknown>[] | null => {
    if (request.method() !== 'PUT') return null;
    const url = request.url();
    const body = request.postDataJSON() as {
      payload?: { records?: Record<string, unknown>[] };
      items?: Record<string, unknown>[];
    };
    if (url.endsWith('/api/state/records')) return body.items ?? [];
    if (url.endsWith('/api/state')) return body.payload?.records ?? [];
    return null;
  };
  return page.waitForRequest(
    request => {
      const records = recordsOf(request);
      return records !== null && records.some(record => record.id === id);
    },
    { timeout: 60_000 },
  ).then(request => (recordsOf(request) ?? []).find(record => record.id === id)!);
}

test('移除记录的最后一个附件后，PUT 确实发出且该记录 attachments 为空', async ({ page }) => {
  test.setTimeout(120_000);

  // 先确认预置生效：服务端确实存着一个附件，否则「删掉最后一个」无从谈起。
  const before = (await api.request('/api/state')).body.payload.records.find(
    (record: { id: string }) => record.id === 'fee',
  );
  expect(before.attachments, 'fixture 应预置一个附件').toHaveLength(1);
  expect(before.attachments[0].id).toBe(ATTACHMENT_ID);

  await loginAs(page);
  await openCustomerFees(page);
  await page.getByRole('button', { name: '编辑费用明细', exact: true }).first().click();
  const modal = page.locator('.record-modal');
  await expect(modal).toBeVisible();
  await expect(modal).toContainText(ATTACHMENT_NAME);

  const put = captureStatePutContaining(page, 'fee');
  await modal.getByRole('button', { name: `删除附件${ATTACHMENT_NAME}` }).click();
  // 弹窗里已经没有附件了，但还没保存 —— 此刻本地是 attachments: []，服务端仍是 [att1]。
  await expect(modal).not.toContainText(ATTACHMENT_NAME);
  await modal.getByRole('button', { name: '保存费用明细' }).click();

  const sent = await put;
  expect(sent, '清空最后一个附件必须真的发出 PUT（修复前写回短路会吞掉它）').toBeTruthy();
  expect(sent.attachments).toEqual([]);

  // 落盘后服务端也不该再留着那个附件。
  await expect.poll(async () => {
    const saved = (await api.request('/api/state')).body.payload.records.find(
      (record: { id: string }) => record.id === 'fee',
    );
    return saved?.attachments?.length ?? -1;
  }, { timeout: 30_000 }).toBe(0);
});
