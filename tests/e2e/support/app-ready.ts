/**
 * reload 之后等应用真正挂载完成。
 *
 * 为什么需要：`page.reload()` 返回的是 `load` 事件，而 Vite dev server 下
 * 应用是「HTML 骨架 + 几十个 ESM 模块」两段式到达的。`load` 只代表骨架到了，
 * 模块图可能还在陆续返回，此时 `#root` 是空的、React 尚未挂载。2026-12-12
 * 全量 e2e 里 `invoice-allocation.spec.ts:232` 与 `supplierSettlementTabs.spec.ts:140`
 * 两条失败都是这个时序：trace 最后一帧 DOM 只有 `["DIV", {"id": "root"}]`，
 * 网络里 756 条请求 failures 为 0，模块仍在陆续到达 —— 页面没错，是断言早于挂载。
 *
 * 为什么不用 `waitForLoadState('networkidle')`：本仓 `useServerSync.ts:220` 与
 * `InventoryPanel.tsx:167` 都有 15s 轮询，networkidle 要等 500ms 静默窗口，
 * 长跑时模块多、窗口不好等，且它不直接回答「React 挂载了没有」。
 * 直接等 `#root` 有子节点是更贴近事实的信号。
 *
 * 第二层原因（2026-12-12 全量实测）：单纯等待不够。同一个 spec 单独跑 18 passed、
 * 和 `funds-accounts` 一起跑 38 passed，只有跑到全量第 106 条时才失败；失败那次
 * trace 里 `#root` 空了整整 15s，console 打出 5–8 次 `net::ERR_INSUFFICIENT_RESOURCES`
 * （`RecordFilter.css`、`inventoryActualRecovery.ts`、`SupplierPaymentFunds.css`、
 * `fundsHistoryPresentation.ts`、`purchaseSettlement.ts`）。这是 Chromium 跨 test
 * 累积的资源耗尽 —— 模块请求被内核直接拒绝，页面永久白屏，等多久都不会挂载。
 * `mobile-layout.spec.ts:325` 早就记过同一个现象，那里的修法是每 5 次换新 context。
 * 这里不能换 context（会丢 localStorage 与登录态），改用「检测到资源耗尽就卸载重载」：
 * 先 `goto('about:blank')` 让该 renderer 释放已占资源，再导航回原地址。
 * 实测只 reload 不卸载仍然失败，卸载后能通过。
 */
import { expect, type Page } from '@playwright/test';

/** Chromium 资源耗尽时模块请求失败的固定错误码。 */
const RESOURCE_EXHAUSTED = 'ERR_INSUFFICIENT_RESOURCES';

/**
 * 等到 `#root` 里出现真实内容（React 已挂载）。
 *
 * 默认 15s：正常挂载在 1s 内完成，长跑变慢时给足余量；
 * 真挂不上时这个超时会直接失败，不会把问题掩盖成后续断言的怪错。
 */
export async function waitForAppMounted(page: Page, timeout = 15_000): Promise<void> {
  await expect(page.locator('#root')).not.toBeEmpty({ timeout });
}

/**
 * reload 并等到应用挂载完成，替代裸 `page.reload()`。
 *
 * 遇到 `ERR_INSUFFICIENT_RESOURCES` 时卸载重载（最多 3 轮）。只在确实观察到该
 * 错误码时重试，因此不会把真正的挂载失败（代码报错、白屏 bug）掩盖成「重试就好」。
 */
export async function reloadAndWaitForApp(page: Page, timeout = 15_000): Promise<void> {
  const target = page.url();
  const exhausted: string[] = [];
  const onConsole = (message: { type(): string; text(): string }) => {
    if (message.type() === 'error' && message.text().includes(RESOURCE_EXHAUSTED)) {
      exhausted.push(message.text());
    }
  };
  page.on('console', onConsole);
  try {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        // 用 goto 而非 reload：重试时页面可能停在 about:blank，goto 对两种状态都成立。
        await page.goto(target);
        await waitForAppMounted(page, timeout);
        return;
      } catch (error) {
        if (exhausted.length === 0 || attempt === 3) throw error;
        // 资源耗尽：卸载到空白页释放该 renderer 的占用，下一轮再导航回来。
        exhausted.length = 0;
        await page.goto('about:blank');
      }
    }
  } finally {
    page.off('console', onConsole);
  }
}
