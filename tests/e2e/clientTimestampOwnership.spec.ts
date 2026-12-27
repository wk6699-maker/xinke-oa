import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

/**
 * 票 #19「客户端不再自己盖 operatorUpdatedAt」的 232 端到端实测。
 *
 * 验的是「不伪造」这件事在真实链路里成立：浏览器点「保存费用明细」→ 请求发出前
 * 那一刻内存里的记录不带时间戳 → 服务端落盘时自己盖 → 刷新后展示的是服务端的值。
 *
 * 关键是**请求发出前**那一帧：如果只断言落盘值，服务端本来就会覆盖，测不出客户端
 * 是否伪造过。所以这里挂 `page.on('request')` 截住 PUT 请求体，直接看它带没带。
 */

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
const WEB = 'http://127.0.0.1:5251';

test.beforeAll(async () => {
  // 「业务经理」「费用类型」都是新增费用的硬性校验项（`useRecordDomain.ts:465-475`），
  // 默认 fixture 里这两个下拉是空的，选不到值就永远发不出 PUT。这里补上。
  api = await inventoryFixture(5250, {
    setupPayload: payload => {
      payload.employees = ['张三'];
      payload.feeTypes = ['服务费'];
    },
  });
  vite = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5251', '--strictPort'],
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
  // 同一浏览器上下文里前一个用例可能已经登录过，localStorage 带着会话，
  // 这时页面上根本没有登录表单。先看一眼顶栏，有就直接进。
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
 * 抓下一次「写 records」的 PUT 请求体，返回其中的 `records` 数组。
 *
 * 票 52 起费用保存走模块级写回（`PUT /api/state/records`，body `{ items }`）；
 * 整包 `PUT /api/state`（body `{ payload }`）只在非模块字段变化时才会发。
 * 这里两种形状都认，抓到的始终是 `records` 集合本身。
 */
function statePutRecords(request: import('@playwright/test').Request): Record<string, unknown>[] | null {
  if (request.method() !== 'PUT') return null;
  const url = request.url();
  const body = request.postDataJSON() as {
    payload?: { records?: Record<string, unknown>[] };
    items?: Record<string, unknown>[];
  };
  if (url.endsWith('/api/state/records')) return body.items ?? [];
  if (url.endsWith('/api/state')) return body.payload?.records ?? [];
  return null;
}

function captureNextStatePut(
  page: import('@playwright/test').Page,
  predicate: (records: Record<string, unknown>[]) => boolean = () => true,
) {
  const captured: Promise<Record<string, unknown>[]> = page.waitForRequest(
    request => {
      const records = statePutRecords(request);
      return records !== null && predicate(records);
    },
    { timeout: 60_000 },
  ).then(request => statePutRecords(request) ?? []);
  return captured;
}

/**
 * 等一次「`records` 里含指定 id」的 PUT，返回那条记录。
 *
 * 页面在保存前后可能还有别的自动落盘（450ms 防抖 + 轮询后的补写），
 * 只按「下一次 PUT」抓会抓错那一次；这里按内容挑，跟顺序无关。
 */
function captureStatePutContaining(page: import('@playwright/test').Page, id: string) {
  const captured: Promise<Record<string, unknown>> = page.waitForRequest(
    request => {
      const records = statePutRecords(request);
      return records !== null && records.some(record => record.id === id);
    },
    { timeout: 60_000 },
  ).then(request => (statePutRecords(request) ?? []).find(record => record.id === id)!);
  return captured;
}

/**
 * 把「添加费用明细」弹窗填到可提交：金额、开始时间、业务经理、费用类型
 * 都是 `useRecordDomain.ts:456-476` 的硬性校验项，缺一项保存就只弹提示、不发请求。
 *
 * 结束时间必须一并填：它的默认值是今天，而这里把开始时间往后推了一天，
 * 不补就会被「结束时间不能早于开始时间」挡下（`useRecordDomain.ts:466`）。
 */
async function fillNewFeeModal(modal: import('@playwright/test').Locator) {
  await modal.getByLabel('费用金额（元）').fill('888');
  await modal.getByLabel('开始时间').fill('2026-12-09');
  await modal.getByLabel('结束时间').fill('2026-12-10');
  await modal.getByLabel('业务经理').selectOption({ index: 1 });
  await modal.getByLabel('费用类型').selectOption({ index: 1 });
}

test('新增费用：发出去的请求体里没有客户端自盖的 operatorUpdatedAt', async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page);
  await openCustomerFees(page);

  await page.getByRole('button', { name: '增加费用' }).click();
  const modal = page.locator('.record-modal');
  await expect(modal).toBeVisible();
  await fillNewFeeModal(modal);

  // 只认「出现了新 id」的那一次 PUT：页面在保存前后还可能有别的自动落盘
  // （防抖写回、轮询后的补写），按「下一次 PUT」抓会抓错那一次。
  const knownIds = new Set(
    ((await api.request('/api/state')).body.payload.records as { id: string }[]).map(record => record.id),
  );
  const put = captureNextStatePut(page, records => records.some(record => !knownIds.has(String(record.id))));
  await modal.getByRole('button', { name: '保存费用明细' }).click();

  const records = await put;
  const created = records.find(record => !knownIds.has(String(record.id)));
  expect(created, '新增的费用记录应该出现在 PUT 请求体里').toBeTruthy();
  // 身份保留：UI 要乐观显示「谁操作的」。
  expect(created.operatorId).toBe('admin');
  expect(created.operatorName).toBeTruthy();
  // 核心断言：客户端没有伪造服务端时间戳。
  expect(created.operatorUpdatedAt).toBeUndefined();

  // 落盘后由服务端权威赋值，且是一个真实可解析的时间。
  await expect.poll(async () => {
    const payload = (await api.request('/api/state')).body.payload;
    const saved = payload.records.find((record: { id: string }) => record.id === created.id);
    return saved?.operatorUpdatedAt ?? null;
  }, { timeout: 30_000 }).not.toBeNull();

  const payload = (await api.request('/api/state')).body.payload;
  const saved = payload.records.find((record: { id: string }) => record.id === created.id);
  expect(Number.isNaN(Date.parse(saved.operatorUpdatedAt))).toBe(false);
});

test('编辑已有费用：客户端不覆盖服务端已给的时间戳', async ({ page }) => {
  test.setTimeout(120_000);
  // fixture 直接塞库，没走服务端 stamp。先做一次真实的 PUT，让服务端给记录盖上
  // 权威时间戳——这才是「服务端已确认过的记录」应有的形状。
  //
  // 只保留 fixture 自带的那条（`id === 'fee'`）：前一个用例新增的记录会留在库里，
  // 留着它会让列表出现两行，「编辑第一条」指向谁就不确定了。
  const snapshot = (await api.request('/api/state')).body;
  const fixtureRecord = snapshot.payload.records.find((record: { id: string }) => record.id === 'fee');
  expect(fixtureRecord, 'fixture 应自带一条 id=fee 的费用记录').toBeTruthy();
  const touched = { ...fixtureRecord, note: `票19-预置-${Date.now()}` };
  const primed = await api.request(
    '/api/state',
    { payload: { ...snapshot.payload, records: [touched] } },
    'PUT',
    { 'if-match': String(snapshot.version) },
  );
  expect(primed.status).toBe(200);

  const before = (await api.request('/api/state')).body.payload.records[0];
  expect(before.operatorUpdatedAt, '预置 PUT 之后记录应带服务端时间戳').toBeTruthy();

  await loginAs(page);
  await openCustomerFees(page);
  await page.getByRole('button', { name: '编辑费用明细', exact: true }).first().click();
  const modal = page.locator('.record-modal');
  await expect(modal).toBeVisible();
  await modal.getByLabel('备注').fill(`票19-${Date.now()}`);

  const put = captureStatePutContaining(page, before.id);
  await modal.getByRole('button', { name: '保存费用明细' }).click();

  const edited = await put;
  expect(edited, '被编辑的记录应该出现在 PUT 请求体里').toBeTruthy();
  // 客户端不改写它：原样带着服务端的值走（服务端 no-op 分支还会再保一次）。
  expect(edited.operatorUpdatedAt).toBe(before.operatorUpdatedAt);
});

test('本地新建的记录在服务端确认前，列表里显示操作员而不是 Invalid Date', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });

  // 把整表 PUT 压后 3 秒再真正发出，制造出「本地已写入、服务端还没确认」的窗口。
  // 不加这一层，PUT 几百毫秒就回来了，断言到的是服务端已盖戳之后的状态——
  // 那时 `operatorUpdatedAt` 有值，缺字段的路径根本没被走到。
  let putHeld = false;
  // 票 52 起保存走模块级 `PUT /api/state/records`；整包 `/api/state` 也一并压后。
  await page.route(/\/api\/state(\/[A-Za-z][A-Za-z0-9_]*)?$/, async route => {
    if (route.request().method() === 'PUT') {
      putHeld = true;
      await new Promise(resolve => setTimeout(resolve, 3_000));
    }
    await route.continue();
  });

  await loginAs(page);
  await openCustomerFees(page);
  await page.getByRole('button', { name: '增加费用' }).click();
  const modal = page.locator('.record-modal');
  await expect(modal).toBeVisible();
  await fillNewFeeModal(modal);
  await modal.getByRole('button', { name: '保存费用明细' }).click();

  // 窗口期：PUT 被扣住，弹窗还在（保存要等真实落盘才关），但列表已经在渲染本地记录。
  await expect.poll(() => putHeld, { timeout: 30_000 }).toBe(true);
  // 弹窗仍在 = 落盘还没确认，此刻看到的就是「本地已写入、服务端未确认」的形状。
  await expect(modal).toBeVisible();
  const body = page.locator('body');
  await expect(body).not.toContainText('Invalid Date');
  await expect(body).not.toContainText('NaN');
  // 乐观显示「谁操作的」：客户端仍带 operatorId / operatorName，不该退化成「未记录」。
  await expect(body).toContainText('测试管理员');

  // 放行后照常收敛：弹窗关闭，仍然没有 Invalid Date。
  await expect(modal).toHaveCount(0, { timeout: 60_000 });
  await expect(body).not.toContainText('Invalid Date');
  expect(errors.filter(text => /Invalid Date|Invalid time/i.test(text))).toHaveLength(0);
});
