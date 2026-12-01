import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";
import { inventoryFixture } from "../tests/inventory-fixture.mjs";

const API_PORT = 8788;
const VITE_PORT = 5173;
const OUT = "docs/ui-baseline";
mkdirSync(OUT, { recursive: true });

const fixture = await inventoryFixture(API_PORT);
const vite = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--port", String(VITE_PORT), "--strictPort"], { stdio: "ignore" });

for (let i = 0; i < 60; i++) {
  try {
    if ((await fetch(`http://127.0.0.1:${VITE_PORT}/`)).ok) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 500));
}

const cookie = fixture.cookie;
const match = /(?:^|;\s*)([^=]+)=([^;]+)/.exec(cookie ?? "");
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
await context.addCookies([{ name: match[1], value: match[2], domain: "127.0.0.1", path: "/" }]);
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${VITE_PORT}/`, { waitUntil: "networkidle" });

async function shot(name) {
  await page.waitForLoadState("networkidle").catch(() => {});
  for (let i = 0; i < 20; i++) {
    const loading = await page.locator("text=正在加载").count().catch(() => 0);
    if (loading === 0) break;
    await page.waitForTimeout(300);
  }
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log("shot", name, await page.locator("main h1, main .page-title, main h2").first().textContent().catch(() => "?"));
}

await shot("overview");

await page.getByRole("button", { name: /财务管理/ }).first().click({ timeout: 5000 }).catch(() => {});
await page.getByRole("button", { name: /资金账户管理/ }).first().click({ timeout: 5000 }).catch(() => {});
await shot("funds-accounts");

await page.getByRole("button", { name: /发票台账/ }).first().click({ timeout: 5000 }).catch(() => {});
await shot("invoice-ledger");

await page.getByRole("button", { name: /进销存管理/ }).first().click({ timeout: 5000 }).catch(() => {});
await page.getByRole("button", { name: /库存管理/ }).first().click({ timeout: 5000 }).catch(() => {});
await shot("inventory");

await page.getByRole("button", { name: /公司台账管理/ }).first().click({ timeout: 5000 }).catch(() => {});
await page.getByRole("button", { name: /借款还款管理/ }).first().click({ timeout: 5000 }).catch(() => {});
await shot("borrowing");

await browser.close();
vite.kill();
await fixture.close();
console.log("done");
