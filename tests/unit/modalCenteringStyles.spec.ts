import { existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { expect, it } from 'vitest';

/**
 * 票 54：弹窗遮罩透明、弹窗无阴影、遮罩在 .main 里仍铺满视口。
 * 票 58：改为轻遮罩（--ui-overlay-soft，很淡不模糊）+ 弹窗柔和投影（--ui-modal-shadow），底色不变。
 *
 * 验的是全局样式与组件样式的层叠结果（.main > :not(.modal-backdrop) 规则、ui-ux-overrides 里的
 * 遮罩/阴影覆盖），必须在真实浏览器里算 computed style：
 * - 232（Ubuntu）：Playwright 浏览器已装好，走本文件的 Playwright 分支，完整执行。
 * - 本机（macOS）：按项目约定不装 Playwright 浏览器，这条用例跳过，由 e2e
 *   `tests/e2e/modal-centering.spec.ts` 在 232 上以真实页面覆盖同一断言。
 */
const PLAYWRIGHT_BROWSERS_PRESENT = (() => {
  try {
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();

const STYLE_FILES = ['tokens.css', 'styles.css', 'permission-panel-overrides.css', 'dashboard-overrides.css', 'region-directory.css', 'ui-ux-overrides.css', 'board-header-toolbar.css', 'record-attachments.css', 'mobile-overrides.css'];
const GLOBAL_STYLES = STYLE_FILES.map(file => readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8')).join('\n');
const INVENTORY_STYLES = readFileSync(new URL('../../src/components/InventoryPanel.css', import.meta.url), 'utf8');

// 弹窗都渲染在 <main class="main"> 内（RootModals 在 PageAssembly 里），正是 .main > * 规则压窄遮罩的场景。
const FIXTURE_HTML = `<div class="app-shell"><main class="main">
  <div class="panel">普通内容</div>
  <div class="modal-backdrop confirm-backdrop"><div class="modal confirm-modal"><div class="modal-head"><h3>确认</h3></div><p class="confirm-message">确认内容</p></div></div>
  <div class="inventory-overlay"><section role="dialog" class="inventory-dialog"><header><h3>库存弹窗</h3></header></section></div>
</main></div>`;

type Box = { backdrop: number[]; background: string; filter: string; position: string; shadow: string; bgColor: string; dx: number; dy: number; panelWidth: number; viewportWidth: number; scrollWidth: number };

async function measure(page: import('playwright').Page, backdropSelector: string, dialogSelector: string): Promise<Box> {
  return page.evaluate(([backdropSel, dialogSel]) => {
    const backdrop = document.querySelector(backdropSel) as HTMLElement;
    const dialog = document.querySelector(dialogSel) as HTMLElement;
    const backdropStyle = getComputedStyle(backdrop);
    const dialogStyle = getComputedStyle(dialog);
    const backdropRect = backdrop.getBoundingClientRect();
    const dialogRect = dialog.getBoundingClientRect();
    return {
      backdrop: [backdropRect.x, backdropRect.y, backdropRect.width, backdropRect.height].map(Math.round),
      background: backdropStyle.backgroundColor,
      filter: backdropStyle.backdropFilter,
      position: backdropStyle.position,
      shadow: dialogStyle.boxShadow,
      bgColor: dialogStyle.backgroundColor,
      dx: dialogRect.x + dialogRect.width / 2 - innerWidth / 2,
      dy: dialogRect.y + dialogRect.height / 2 - innerHeight / 2,
      panelWidth: (document.querySelector('.panel') as HTMLElement).getBoundingClientRect().width,
      viewportWidth: innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
    };
  }, [backdropSelector, dialogSelector]);
}

const SOFT_OVERLAY = 'rgba(16, 59, 58, 0.16)';
const MODAL_SHADOW = 'rgba(16, 59, 58, 0.18) 0px 18px 44px 0px, rgba(16, 59, 58, 0.08) 0px 4px 12px 0px';

it.skipIf(!PLAYWRIGHT_BROWSERS_PRESENT)('遮罩铺满视口且为轻遮罩不模糊，弹窗有柔和投影且底色不变，并在三档视口居中', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of [{ width: 1400, height: 900 }, { width: 1024, height: 768 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport });
      await page.setContent(`<style>${GLOBAL_STYLES}\n${INVENTORY_STYLES}</style>${FIXTURE_HTML}`);
      const modal = await measure(page, '.modal-backdrop', '.modal');
      expect(modal.backdrop).toEqual([0, 0, viewport.width, viewport.height]);
      expect(modal.background).toBe(SOFT_OVERLAY);
      expect(modal.filter).toBe('none');
      expect(modal.position).toBe('fixed');
      expect(modal.shadow).toBe(MODAL_SHADOW);
      expect(modal.bgColor).toBe('rgb(255, 255, 255)');
      expect(Math.abs(modal.dx)).toBeLessThanOrEqual(1);
      expect(Math.abs(modal.dy)).toBeLessThanOrEqual(1);
      expect(modal.scrollWidth).toBe(viewport.width);

      const inventory = await measure(page, '.inventory-overlay', '.inventory-dialog');
      expect(inventory.backdrop).toEqual([0, 0, viewport.width, viewport.height]);
      expect(inventory.background).toBe(SOFT_OVERLAY);
      expect(inventory.shadow).toBe(MODAL_SHADOW);
      expect(inventory.bgColor).toBe('rgb(255, 255, 255)');
      expect(Math.abs(inventory.dx)).toBeLessThanOrEqual(1);
      expect(Math.abs(inventory.dy)).toBeLessThanOrEqual(1);

      // 排除遮罩后，普通内容仍按 .main > * 的宽度规则排版（≥761 时不是满宽），不被误伤。
      if (viewport.width >= 761) expect(modal.panelWidth).toBeLessThan(viewport.width * 0.95);
      else expect(modal.panelWidth).toBeGreaterThan(0);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}, 30000);

it.skipIf(PLAYWRIGHT_BROWSERS_PRESENT)('本机无 Playwright 浏览器时，由 e2e modal-centering 承担同一断言', () => {
  expect(existsSync(new URL('../../tests/e2e/modal-centering.spec.ts', import.meta.url))).toBe(true);
});
