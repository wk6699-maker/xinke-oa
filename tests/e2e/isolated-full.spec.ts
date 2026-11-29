import { test, expect, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";

const enabled = process.env.TEST_ISOLATED_WRITES === "true";
const password = process.env.TEST_PASSWORD || "";
const marker = `qa-${Date.now()}`;

async function login(request: APIRequestContext, identifier = "admin", secret = password) {
  const response = await request.post("/api/auth/login", { data: { identifier, password: secret } });
  expect(response.status()).toBe(200);
}

async function state(request: APIRequestContext) {
  const response = await request.get("/api/state");
  expect(response.status()).toBe(200);
  return response.json();
}

async function putModule(request: APIRequestContext, key: string, items: unknown[]) {
  const current = await state(request);
  return request.put(`/api/state/${key}`, {
    headers: { "if-match": String(current.version) }, data: { items },
  });
}

test.describe("隔离数据库全流程", () => {
  test.skip(!enabled || !password, "仅在隔离实例明确启用写入测试");

  test("客户、费用、回款、成本、日常费用及客户资料增删改", async ({ request }) => {
    await login(request);
    const fixtures: Record<string, Record<string, unknown>> = {
      clients: { id: `${marker}-client`, name: "测试客户", company: `${marker}有限公司`, phone: "", email: "", startDate: "2026-09-01", endDate: "2026-12-31", createdAt: "2026-09-24", groupId: "g1" },
      records: { id: `${marker}-record`, docId: `${marker}-fee`, clientId: `${marker}-client`, fee: 200, paid: 0, createdAt: "2026-09-24", paymentDate: "2026-10-01", note: "测试" },
      payments: { id: `${marker}-payment`, docId: `${marker}-fee`, clientId: `${marker}-client`, paymentDate: "2026-09-24", method: "银行转账", amount: 50, note: "测试" },
      costs: { id: `${marker}-cost`, docId: `${marker}-cost-doc`, clientId: `${marker}-client`, amount: 20, note: "测试", createdAt: "2026-09-24" },
      dailyExpenses: { id: `${marker}-daily`, docId: `${marker}-daily-doc`, recordDate: "2026-09-24", expenseType: "办公", reimburser: "测试", amount: 10, note: "测试" },
      customerInfos: { id: `${marker}-info`, clientId: `${marker}-client`, name: "测试资料", note: "测试" },
    };
    const originals: Record<string, Record<string, unknown>[]> = {};
    for (const [key, item] of Object.entries(fixtures)) {
      const initial = await state(request);
      const original = initial.payload[key] as Record<string, unknown>[];
      originals[key] = original;
      const created = await putModule(request, key, [...original, item]);
      expect(created.status(), `${key} create: ${await created.text()}`).toBe(200);
      const updated = await putModule(request, key, [...original, { ...item, note: "已修改" }]);
      expect(updated.status(), `${key} update: ${await updated.text()}`).toBe(200);
      expect(((await state(request)).payload[key] as Record<string, unknown>[]).find((row) => row.id === item.id)?.note).toBe("已修改");
      if (key === "clients" || key === "records") continue;
      const deleted = await putModule(request, key, original);
      expect(deleted.status(), `${key} delete: ${await deleted.text()}`).toBe(200);
    }
    const deletedRecord = await putModule(request, "records", originals.records);
    expect(deletedRecord.status(), await deletedRecord.text()).toBe(200);
    const current = await state(request);
    const deletedClient = await request.post(`/api/clients/${fixtures.clients.id}/delete`, {
      data: { operationId: randomUUID(), expectedVersion: current.version },
    });
    expect(deletedClient.status(), await deletedClient.text()).toBe(200);
    expect((await state(request)).payload.clients.some((client: { id: string }) => client.id === fixtures.clients.id)).toBe(false);
  });

  test("公司信息密码隐藏、授权查看、审计、权限组和成员", async ({ request, playwright }) => {
    await login(request);
    const original = (await state(request)).payload.companyInfoEntries;
    const entry = { id: `${marker}-portal`, name: "测试入口", username: "qa", password: "PortalSecret!123", url: "https://example.com", note: "测试" };
    const created = await putModule(request, "companyInfoEntries", [...original, entry]);
    expect(created.status(), await created.text()).toBe(200);
    const publicEntry = (await state(request)).payload.companyInfoEntries.find((item: { id: string }) => item.id === entry.id);
    expect(publicEntry.password).toBe("");
    const reveal = await request.get(`/api/company-info/${entry.id}/password`);
    expect(reveal.status()).toBe(200);
    expect((await reveal.json()).password).toBe(entry.password);
    expect((await state(request)).payload.auditLogs.some((log: { entityId: string; entity: string }) => log.entityId === entry.id && log.entity === "公司信息密码")).toBe(true);

    const groups = (await state(request)).payload.permissionGroups;
    const group = { id: `${marker}-group`, name: `${marker}角色`, permissions: ["companyExpenses", "companyInfo"] };
    expect((await putModule(request, "permissionGroups", [...groups, group])).status()).toBe(200);
    const users = (await state(request)).payload.users;
    const user = { id: `${marker}-user`, name: "测试成员", username: marker, email: `${marker}@example.com`, phone: "", password: "TestUser!123", role: group.name, status: "正常", permissionGroupId: group.id };
    const addedUser = await putModule(request, "users", [...users, user]);
    expect(addedUser.status(), await addedUser.text()).toBe(200);
    const colleague = await playwright.request.newContext({ baseURL: process.env.BASE_URL });
    try {
      await login(colleague, marker, user.password);
      expect((await colleague.get(`/api/company-info/${entry.id}/password`)).status()).toBe(403);
      const latest = await state(colleague);
      const forbidden = await colleague.put("/api/state/companyInfoEntries", { headers: { "if-match": String(latest.version) }, data: { items: [...latest.payload.companyInfoEntries, { ...entry, id: `${marker}-forbidden` }] } });
      expect(forbidden.status()).toBe(403);
      expect((await putModule(request, "permissionGroups", [...groups, { ...group, permissions: [...group.permissions, "companyInfoViewPassword"] }])).status()).toBe(200);
      expect((await colleague.get(`/api/company-info/${entry.id}/password`)).status()).toBe(200);
    } finally {
      await colleague.dispose();
    }
    expect((await putModule(request, "users", users)).status()).toBe(200);
    expect((await putModule(request, "permissionGroups", groups)).status()).toBe(200);
    const updated = await putModule(request, "companyInfoEntries", [...original, { ...entry, password: "", note: "已修改" }]);
    expect(updated.status(), await updated.text()).toBe(200);
    expect((await (await request.get(`/api/company-info/${entry.id}/password`)).json()).password).toBe(entry.password);
    expect((await putModule(request, "companyInfoEntries", original)).status()).toBe(200);
  });

  test("并发冲突、附件上传及邮件配置", async ({ request }) => {
    await login(request);
    const before = await state(request);
    const changed = await putModule(request, "customerInfos", [...before.payload.customerInfos, { id: `${marker}-conflict`, clientId: "", name: "并发", note: "" }]);
    expect(changed.status()).toBe(200);
    const stale = await request.put("/api/state/customerInfos", { headers: { "if-match": String(before.version) }, data: { items: before.payload.customerInfos } });
    expect(stale.status()).toBe(409);
    expect((await putModule(request, "customerInfos", before.payload.customerInfos)).status()).toBe(200);

    const upload = await request.post("/api/uploads", { data: { name: "qa.txt", mime: "text/plain", dataUrl: "data:text/plain;base64,cWE=" } });
    expect(upload.status(), await upload.text()).toBe(201);
    const attachment = (await upload.json()).attachment;
    expect((await request.get(attachment.url)).status()).toBe(200);
    expect((await request.delete(`/api/uploads/${attachment.id}`)).status()).toBe(204);
    const mail = await request.get("/api/email/status");
    expect(mail.status()).toBe(200);
    expect((await mail.json()).configured).toBe(false);
  });
});
