import { test, expect } from "@playwright/test";

const username = process.env.TEST_USERNAME || "admin";
const password = process.env.TEST_PASSWORD || "";

test.describe("网站基础冒烟测试", () => {
  test("前端页面可以加载", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(/昕科网络-OA办公系统/);
    await expect(page.locator("body")).toContainText(/登录|用户名/);
  });

  test("未登录不能读取状态接口", async ({ request }) => {
    const response = await request.get("/api/state");
    expect(response.status()).toBe(401);
  });

  test("登录接口返回明确结果", async ({ request }) => {
    test.skip(!password, "未设置 TEST_PASSWORD，跳过需要凭据的登录测试");
    const response = await request.post("/api/auth/login", { data: { identifier: username, password } });
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body).toHaveProperty("user");
  });

  test("登录后可以访问状态数据", async ({ page }) => {
    test.skip(!password, "未设置 TEST_PASSWORD，跳过需要凭据的登录测试");
    await page.goto("/");
    await page.getByLabel(/用户名|账号/).fill(username);
    await page.locator('input[autocomplete="current-password"]').fill(password);
    await page.getByRole("button", { name: "进入工作台" }).click();
    await expect(page.locator("body")).not.toContainText(/登录服务暂时不可用/);
    await expect(page.locator("body")).toContainText(/总览|客户|费用/);
  });
});
