import { describe, expect, it, vi } from "vitest";
import { withoutCompanyInfoPasswords, withPendingCompanyInfoPasswords, withoutUserPasswords, withPendingUserPasswords } from "../../src/services/userCredentials";
import { persistStateSnapshot } from "../../src/services/serverStateSync";
import type { StoredData } from "../../src/types/domain";

const user = { id: "u1", name: "Admin", username: "admin", email: "a@example.com", phone: "", role: "管理员" as const, status: "正常" as const };
const entry = { id: "i1", name: "Portal", username: "admin", password: "", url: "", note: "" };
const data = { users: [user], companyInfoEntries: [entry] } as StoredData;

describe("credential transport", () => {
  it("removes legacy passwords before storing either module", () => {
    expect(withoutUserPasswords([{ ...user, password: "secret" }])[0]).not.toHaveProperty("password");
    expect(withoutCompanyInfoPasswords([{ ...entry, password: "secret" }])[0].password).toBe("");
  });

  it("sends pending passwords only in the request, leaving the baseline clean", async () => {
    const baseline = { current: null as StoredData | null };
    let sent: StoredData | undefined;
    const apiFetch = vi.fn(async (_path: string, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body)).payload;
      // 服务端返回规范化后的 payload（明文口令不会进入基线）。
      return new Response(JSON.stringify({ version: 2, payload: data }), { status: 200 });
    });
    await expect(persistStateSnapshot({
      apiFetch, version: { current: 1 }, baseline, initial: data, getLocal: () => data,
      apply: () => {}, preparePayload: (candidate) => withPendingCompanyInfoPasswords(
        withPendingUserPasswords(candidate, new Map([["u1", "user-secret"]])),
        new Map([["i1", "info-secret"]]),
      ),
    })).resolves.toBe(true);
    expect(sent?.users[0].password).toBe("user-secret");
    expect(sent?.companyInfoEntries[0].password).toBe("info-secret");
    expect(baseline.current).toEqual(data);
    expect(JSON.stringify(data)).not.toContain("secret");
  });
});
