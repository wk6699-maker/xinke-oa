import { test, expect } from "@playwright/test";

const username = process.env.TEST_USERNAME || "admin";
const password = process.env.TEST_PASSWORD || "";

test("管理员可浏览主要页面且日期实时显示", async ({ page }) => {
  test.skip(!password, "未设置 TEST_PASSWORD");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByLabel(/用户名|账号/).fill(username);
  await page.locator('input[autocomplete="current-password"]').fill(password);
  await page.getByRole("button", { name: "进入工作台" }).click();
  await expect(page.locator(".topbar .today")).toContainText(new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric" }).format(new Date()));

  const sidebar = page.locator(".app-sidebar");
  await sidebar.getByRole("button", { name: "客户管理" }).click();
  await expect(page.locator("main h2")).toHaveText("客户管理");
  // 公司台账管理的一级按钮只展开子菜单，不再跳转（费用统计已搬去财务管理）。
  await sidebar.getByRole("button", { name: "公司台账管理" }).click();
  // 票 06：台账组三项 —— 发票台账管理、公司费用管理、公司信息管理。
  await expect(sidebar.getByRole("button", { name: "公司费用管理" })).toBeVisible();
  await expect(sidebar.getByRole("button", { name: "工资管理" })).toHaveCount(0);
  await expect(sidebar.getByRole("button", { name: "日常费用管理" })).toHaveCount(0);
  await expect(page.locator("main h2")).toHaveText("客户管理");
  await sidebar.getByRole("button", { name: "公司费用管理" }).click();
  await expect(page.locator("main h2")).toHaveText("公司费用管理");
  // 进来默认停在日常费用页签；切到工资管理页签能看到工资面板。
  await expect(page.getByRole("tab", { name: "日常费用" })).toBeVisible();
  await sidebar.getByRole("button", { name: "公司信息管理" }).click();
  await expect(page.locator("main h2")).toHaveText("公司信息管理");
  await expect(page.getByText("公司信息记录").first()).toBeVisible();
  await sidebar.getByRole("button", { name: "权限管理" }).click();
  await expect(page.locator("main h2")).toHaveText("权限管理");
  await sidebar.getByRole("button", { name: "总览" }).click();
  await expect(page.locator("main h2")).toHaveText("业务总览");
  expect(errors).toEqual([]);
});
