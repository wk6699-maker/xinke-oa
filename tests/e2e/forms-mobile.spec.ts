import { test, expect, type Page } from "@playwright/test";

const enabled = process.env.TEST_ISOLATED_UI === "true";
const password = process.env.TEST_PASSWORD || "";
const marker = `ui-${Date.now()}`;

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel(/用户名|账号/).fill("admin");
  await page.locator('input[autocomplete="current-password"]').fill(password);
  await page.getByRole("button", { name: "进入工作台" }).click();
  await expect(page.locator(".app-sidebar")).toBeVisible();
}

test.describe("隔离前端表单和移动端回归", () => {
  test.skip(!enabled || !password, "仅在隔离前后端启用");
  test.setTimeout(90_000);

  test("公司信息表单校验、增改查删和密码审计", async ({ page }) => {
    await signIn(page);
    await page.locator(".app-sidebar").getByRole("button", { name: "公司台账管理" }).click();
    await page.locator(".app-sidebar").getByRole("button", { name: "公司信息管理" }).click();
    await page.getByRole("button", { name: "添加信息记录" }).click();
    const modal = page.locator(".modal").last();
    await modal.getByRole("button", { name: "保存信息" }).click();
    await expect(page.locator(".toast")).toContainText("请填写名称");
    await modal.getByLabel("名称").fill(marker);
    await modal.getByLabel("用户名").fill("qa");
    await modal.getByLabel("密码", { exact: true }).fill("PortalSecret!123");
    await modal.getByLabel("确认密码").fill("mismatch");
    await modal.getByLabel("网址").fill("example.com");
    await modal.getByLabel("备注").fill("初始备注");
    await modal.getByRole("button", { name: "保存信息" }).click();
    await expect(page.locator(".toast")).toContainText("两次密码输入不一致");
    await modal.getByLabel("确认密码").fill("PortalSecret!123");
    await modal.getByRole("button", { name: "保存信息" }).click();
    await expect(modal).toHaveCount(0);
    await page.getByLabel("搜索公司信息记录").locator("input").fill(marker);
    const row = page.locator(".company-info-row").filter({ hasText: marker });
    await expect(row).toBeVisible();
    await expect(row.locator("a")).toHaveAttribute("href", "https://example.com");
    await row.getByRole("button", { name: `查看${marker}密码` }).click();
    await expect(row).toContainText("PortalSecret!123");
    await row.getByRole("button", { name: `编辑${marker}` }).click();
    const edit = page.locator(".modal").last();
    await edit.getByLabel("备注").fill("修改后的备注");
    await edit.getByRole("button", { name: "保存信息" }).click();
    await expect(row).toContainText("修改后的备注");
    page.once("dialog", (dialog) => dialog.accept());
    await row.getByRole("button", { name: `删除${marker}` }).click();
    await expect(row).toHaveCount(0);
  });

  test("成员表单必填、密码校验和创建", async ({ page }) => {
    await signIn(page);
    await page.locator(".app-sidebar").getByRole("button", { name: "权限管理" }).click();
    await page.getByRole("button", { name: "添加成员" }).click();
    const modal = page.locator(".modal").last();
    await modal.getByRole("button", { name: "添加成员" }).click();
    await expect(page.locator(".toast")).toContainText("请完整填写成员信息");
    await modal.getByLabel("姓名").fill("测试成员");
    await modal.getByLabel("用户名").fill(marker);
    await modal.getByLabel("邮箱").fill(`${marker}@example.com`);
    await modal.getByLabel("手机号").fill("13800001234");
    await modal.getByRole("button", { name: "添加成员" }).click();
    await expect(page.locator(".toast")).toContainText("请设置成员初始密码");
    await modal.getByLabel("初始密码").fill("short");
    await modal.getByRole("button", { name: "添加成员" }).click();
    await expect(page.locator(".toast")).toContainText("密码至少8位");
    await modal.getByLabel("初始密码").fill("TestUser!123");
    await modal.getByRole("button", { name: "添加成员" }).click();
    await expect(modal).toHaveCount(0);
    await expect(page.locator(".users-table")).toContainText(marker);
    await expect.poll(async () => {
      const response = await page.request.get("/api/state");
      const state = await response.json();
      return state.payload.users.find((user: { username: string }) => user.username === marker);
    }).toMatchObject({ username: marker });
  });

  test("角色新增、编辑入口和权限面板展开", async ({ page }) => {
    await signIn(page);
    await page.locator(".app-sidebar").getByRole("button", { name: "权限管理" }).click();
    await page.getByRole("button", { name: "角色权限" }).click();
    const modal = page.locator(".permission-modal");
    await modal.getByPlaceholder("新增角色名称").fill(`${marker}-角色`);
    await modal.getByRole("button", { name: "添加角色" }).click();
    await expect(modal).toContainText(`${marker}-角色`);
    await modal.getByRole("button", { name: `编辑${marker}-角色` }).click();
    await expect(modal.getByPlaceholder("修改角色名称")).toHaveValue(`${marker}-角色`);
    const permissionSection = modal.getByRole("button", { name: /角色可访问板块与标签/ });
    if (await permissionSection.getAttribute("aria-expanded") === "true") await permissionSection.click();
    await permissionSection.click();
    await expect(modal.locator(".permission-checks")).toBeVisible();
    await modal.getByRole("button", { name: "完成" }).click();
  });

  test("客户表单校验、创建、编辑和删除", async ({ page }) => {
    await signIn(page);
    await page.locator(".app-sidebar").getByRole("button", { name: "客户管理" }).click();
    await page.getByRole("button", { name: "添加客户" }).first().click();
    const modal = page.locator(".modal").last();
    await modal.getByRole("button", { name: "保存客户" }).click();
    await expect(page.locator(".toast")).toContainText("请填写公司名称和客户姓名");
    await modal.getByLabel("公司名称").fill(`${marker}有限公司`);
    await modal.getByLabel("客户姓名").fill("测试客户");
    await modal.getByRole("button", { name: "保存客户" }).click();
    await expect(modal).toHaveCount(0);
    await expect(page.locator(".detail-head")).toContainText(`${marker}有限公司`);
    await page.getByRole("button", { name: "返回客户管理" }).click();
    await page.getByRole("button", { name: /客户目录.*按地区/ }).click();
    await page.locator(".directory-search input").fill(marker);
    const row = page.locator(".region-client-grid .directory-client").filter({ hasText: `${marker}有限公司` });
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: "编辑测试客户" }).click();
    await page.locator(".modal").last().getByLabel("联系电话").fill("13800001234");
    await page.locator(".modal").last().getByRole("button", { name: "保存客户" }).click();
    await expect(row).toContainText("13800001234");
    page.once("dialog", (dialog) => dialog.accept());
    await row.getByRole("button", { name: "删除测试客户" }).click();
    await expect(row).toHaveCount(0);
  });

  test("日常费用表单校验、附件、增改删", async ({ page }) => {
    await signIn(page);
    const sidebar = page.locator(".app-sidebar");
    await sidebar.getByRole("button", { name: "公司台账管理" }).click();
    // 票 06：「日常费用管理」并入「公司费用管理」的日常费用页签。
    await sidebar.getByRole("button", { name: "公司费用管理" }).click();
    await page.getByRole("tab", { name: "日常费用" }).click();
    await page.getByRole("button", { name: "添加日常费用" }).click();
    const modal = page.locator(".modal").last();
    const docId = await modal.getByLabel("费用单据ID").inputValue();
    await modal.getByRole("button", { name: "保存日常费用" }).click();
    await expect(page.locator(".toast")).toContainText(/请选择|请输入/);
    await modal.getByLabel("时间选择").fill("2026-09-24");
    await modal.getByLabel("费用类型").selectOption({ index: 1 });
    await modal.getByLabel("报销人").selectOption({ index: 1 });
    await modal.getByLabel("成本费用（元）").fill("12.5");
    await modal.getByLabel("备注").fill(marker);
    await modal.getByRole("button", { name: "保存日常费用" }).click();
    await expect(page.locator(".toast")).toContainText("请先添加至少一个附件作为费用凭证");
    await modal.locator('input[type="file"]').setInputFiles({ name: "receipt.txt", mimeType: "text/plain", buffer: Buffer.from("test receipt") });
    await expect(modal.getByText("receipt.txt")).toBeVisible();
    await expect(modal.getByRole("button", { name: "保存日常费用" })).toBeEnabled();
    await modal.getByRole("button", { name: "保存日常费用" }).click();
    await expect(modal).toHaveCount(0);
    const row = page.locator(".daily-expense-row").filter({ hasText: docId });
    await expect(row).toContainText(marker);
    await expect(row.getByRole("link", { name: "receipt.txt" })).toHaveAttribute("href", /\/uploads\//);
    await row.getByRole("button", { name: `编辑${docId}` }).click();
    await page.locator(".modal").last().getByLabel("备注").fill(`${marker}-edited`);
    await page.locator(".modal").last().getByRole("button", { name: "保存日常费用" }).click();
    await expect(row).toContainText(`${marker}-edited`);
    page.once("dialog", (dialog) => dialog.accept());
    await row.getByRole("button", { name: `删除${docId}` }).click();
    await expect(row).toHaveCount(0);
  });

  test("客户详情费用、回款、成本和运维资料表单", async ({ page }) => {
    await signIn(page);
    await page.locator(".app-sidebar").getByRole("button", { name: "客户管理" }).click();
    await page.getByRole("button", { name: "添加客户" }).first().click();
    const clientName = `${marker}-业务客户`;
    let modal = page.locator(".modal").last();
    await modal.getByLabel("公司名称").fill(clientName);
    await modal.getByLabel("客户姓名").fill("业务测试");
    await modal.getByRole("button", { name: "保存客户" }).click();
    await expect(page.locator(".detail-head")).toContainText(clientName);

    await page.getByRole("button", { name: "费用明细", exact: true }).click();
    await page.getByRole("button", { name: "增加费用" }).click();
    modal = page.locator(".modal").last();
    await modal.getByRole("button", { name: "保存费用明细" }).click();
    await expect(page.locator(".toast")).toBeVisible();
    await modal.getByLabel("费用类型").selectOption({ index: 1 });
    await modal.getByLabel("开始时间").fill("2026-09-24");
    await modal.getByLabel("业务经理").selectOption({ index: 1 });
    await modal.getByLabel("费用金额（元）").fill("100");
    await expect(modal.getByLabel("支付金额（元）")).toHaveCount(0);
    await expect(modal.getByLabel("支付方式", { exact: true })).toHaveCount(0);
    await modal.getByRole("button", { name: "保存费用明细" }).click();
    await expect(modal).toHaveCount(0);

    const accountsResponse = await page.request.get('/api/funds/accounts');
    expect(accountsResponse.ok()).toBe(true);
    const accounts = await accountsResponse.json();
    const createdAccount = await page.request.post('/api/funds/commands', { data: { type: 'funds.account.save', operationId: `${marker}-receipt-account`, version: accounts.version, data: { name: `${marker}-receipt-cash`, kind: 'cash', ownership: 'corporate', custodian: 'Fixture', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 0, enabled: true, grants: [] } } });
    expect(createdAccount.ok()).toBe(true);
    const accountId = (await createdAccount.json()).result.account.id;
    await page.getByRole("button", { name: "添加回款" }).first().click();
    modal = page.locator(".modal").last();
    await modal.getByRole("button", { name: "添加回款" }).click();
    await expect(modal).toBeVisible();
    await modal.getByLabel("收款时间").fill("2026-09-24");
    await modal.getByLabel("剩余尾款支付时间").fill("2026-09-30");
    await modal.getByLabel("收款方式").selectOption(accountId);
    await modal.getByLabel("收款金额（元）").fill("25");
    await modal.getByLabel("备注信息").fill("回归回款");
    await modal.locator('input[type="file"]').setInputFiles({ name: "payment.txt", mimeType: "text/plain", buffer: Buffer.from("payment") });
    await expect(modal.getByRole("link", { name: "payment.txt" })).toBeVisible();
    await modal.getByRole("button", { name: "添加回款" }).click();
    await expect(modal).toHaveCount(0);

    await page.getByRole("button", { name: "成本明细" }).click();
    await page.getByRole("button", { name: "添加成本", exact: true }).click();
    modal = page.locator(".modal").last();
    await modal.getByRole("button", { name: "保存成本费用" }).click();
    await expect(page.locator(".toast")).toBeVisible();
    await modal.locator(".supplier-field select").selectOption({ index: 1 });
    await modal.getByLabel("报销人").selectOption({ index: 1 });
    await modal.getByLabel("费用类型").selectOption({ index: 1 });
    await modal.getByLabel("时间选择").fill("2026-09-24");
    await modal.getByLabel("成本费用（元）").fill("10");
    await modal.getByLabel("备注").fill("回归成本");
    await modal.locator('input[type="file"]').setInputFiles({ name: "cost.txt", mimeType: "text/plain", buffer: Buffer.from("cost") });
    await expect(modal.getByRole("link", { name: "cost.txt" })).toBeVisible();
    await modal.getByRole("button", { name: "保存成本费用" }).click();
    await expect(modal).toHaveCount(0);

    await page.getByRole("button", { name: "运维资料" }).click();
    await page.getByRole("button", { name: "添加运维资料" }).click();
    modal = page.locator(".modal").last();
    await modal.getByRole("button", { name: "保存运维资料" }).click();
    await expect(page.locator(".toast")).toBeVisible();
    await modal.getByLabel("名称").fill(`${marker}-合同`);
    await modal.getByLabel("备注").fill("回归测试");
    await modal.getByRole("button", { name: "保存运维资料" }).click();
    await expect(modal).toHaveCount(0);
    await expect(page.locator(".customer-info-list")).toContainText(`${marker}-合同`);
  });

  test("移动端宽度矩阵与弹窗边界", async ({ page }) => {
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 844 });
      if (width === 320) await signIn(page);
      else await page.goto("/");
      await expect(page.locator("main h2")).toBeVisible();
      if (await page.locator("main h2").textContent() !== "客户管理") {
        await page.getByRole("button", { name: "打开菜单" }).click();
        await page.locator(".app-sidebar").getByRole("button", { name: "客户管理" }).click();
      }
      await page.getByRole("button", { name: "添加客户" }).first().click();
      const modal = page.locator(".modal").last();
      const bounds = await modal.boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.x).toBeGreaterThanOrEqual(-1);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
      await expect(modal.getByRole("button", { name: "保存客户" })).toBeVisible();
      await modal.getByRole("button", { name: "取消" }).click();
      await page.reload();
    }
  });

  test("移动端主要页面、导航和表单可视区域", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    const menu = page.getByRole("button", { name: "打开菜单" });
    await menu.click();
    await expect(page.locator(".app-sidebar")).toBeVisible();
    await page.locator(".app-sidebar").getByRole("button", { name: "客户管理" }).click();
    await expect(page.locator("main h2")).toHaveText("客户管理");
    await page.getByRole("button", { name: "添加客户" }).first().click();
    const modal = page.locator(".modal").last();
    await expect(modal).toBeVisible();
    const bounds = await modal.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(-1);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(391);
    await modal.getByRole("button", { name: "取消" }).click();
    await page.getByRole("button", { name: "打开菜单" }).click();
    await page.locator(".app-sidebar").getByRole("button", { name: "公司台账管理" }).click();
    await page.getByRole("button", { name: "打开菜单" }).click();
    await page.locator(".app-sidebar").getByRole("button", { name: "公司费用管理" }).click();
    await expect(page.locator("main h2")).toHaveText("公司费用管理");
    await page.getByRole("tab", { name: "日常费用" }).click();
    await page.getByRole("button", { name: "添加日常费用" }).click();
    await expect(page.locator(".modal").last()).toBeVisible();
    await page.locator(".modal").last().getByRole("button", { name: "取消" }).click();
  });
});
