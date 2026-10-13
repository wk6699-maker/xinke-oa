import { test, expect, type APIRequestContext } from "@playwright/test";

const username = process.env.TEST_USERNAME || "admin";
const password = process.env.TEST_PASSWORD || "";
const allowWrites = process.env.ALLOW_TEST_WRITES === "true";

async function login(request: APIRequestContext) {
  test.skip(!password, "未设置 TEST_PASSWORD，跳过认证业务测试");
  const response = await request.post("/api/auth/login", { data: { identifier: username, password } });
  expect(response.status()).toBe(200);
}

test.describe("业务功能冒烟测试", () => {
  test("角色权限数据结构可读取", async ({ request }) => {
    await login(request);
    const response = await request.get("/api/state");
    expect(response.ok()).toBeTruthy();
    const state = await response.json();
    const groups = state.payload.permissionGroups || [];
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) {
      expect(typeof group.id).toBe("string");
      expect(Array.isArray(group.permissions)).toBe(true);
    }
  });

  test("公司信息记录接口可读取且不返回密码", async ({ request }) => {
    await login(request);
    const response = await request.get("/api/state");
    expect(response.ok()).toBeTruthy();
    const entries = (await response.json()).payload.companyInfoEntries || [];
    for (const entry of entries) expect(entry.password || "").toBe("");
  });

  test("客户、费用和回款数据结构完整", async ({ request }) => {
    await login(request);
    const payload = (await (await request.get("/api/state")).json()).payload;
    expect(Array.isArray(payload.clients)).toBeTruthy();
    expect(Array.isArray(payload.dailyExpenses)).toBeTruthy();
    expect(Array.isArray(payload.payments)).toBeTruthy();
    expect(Array.isArray(payload.records)).toBeTruthy();
  });

  test("附件上传接口需要登录", async ({ request }) => {
    const response = await request.post("/api/uploads", { data: { name: "smoke.txt", mime: "text/plain", dataUrl: "data:text/plain;base64,c21va2U=" } });
    expect(response.status()).toBe(401);
  });

  test("邮件测试接口需要登录且默认不发送邮件", async ({ request }) => {
    const response = await request.post("/api/email/test", { data: { recipients: ["qa@example.invalid"] } });
    expect(response.status()).toBe(401);
  });

  test("多用户同步接口使用版本号冲突控制", async ({ request }) => {
    await login(request);
    const response = await request.get("/api/state");
    expect(response.ok()).toBeTruthy();
    const state = await response.json();
    expect(Number.isInteger(state.version)).toBeTruthy();
    test.skip(!allowWrites, "未设置 ALLOW_TEST_WRITES=true，不执行并发写入测试");
    const conflict = await request.put("/api/state", { headers: { "if-match": String(state.version - 1) }, data: { payload: state.payload } });
    expect(conflict.status()).toBe(409);
  });

  test("隔离公司信息创建、读取与删除", async ({ request }) => {
    test.skip(!allowWrites, "写入测试需要显式设置 ALLOW_TEST_WRITES=true");
    await login(request);
    const before = await (await request.get("/api/state")).json();
    const entry = { id: `business-${Date.now()}`, name: "隔离测试入口", username: "qa", password: "", url: "", note: "测试" };
    const created = await request.put("/api/state/companyInfoEntries", {
      headers: { "if-match": String(before.version) }, data: { items: [...before.payload.companyInfoEntries, entry] },
    });
    expect(created.status()).toBe(200);
    const current = await (await request.get("/api/state")).json();
    expect(current.payload.companyInfoEntries.find((item: { id: string }) => item.id === entry.id)).toMatchObject({ name: entry.name });
    const removed = await request.put("/api/state/companyInfoEntries", {
      headers: { "if-match": String(current.version) }, data: { items: current.payload.companyInfoEntries.filter((item: { id: string }) => item.id !== entry.id) },
    });
    expect(removed.status()).toBe(200);
    expect((await (await request.get("/api/state")).json()).payload.companyInfoEntries.some((item: { id: string }) => item.id === entry.id)).toBe(false);
  });
});
