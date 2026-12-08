// #06：登录防暴破限流 + 会话 Cookie 的 Secure 标记。
//
// 两层验证：
//   1. 纯函数层——直接调 server/login-rate-limit.mjs 的导出，覆盖窗口过期、
//      锁定到期、成功清零、容量淘汰四个分支（票面明确要求）。
//   2. 接口层——真起一个 http 服务、走 /api/auth/login，验证 429 / Retry-After
//      与「被锁时不泄露账号是否存在」，以及明文老账号升级这条最容易误伤的路径。
//
// 反向验证锚点（票面要求「把失败上限临时调大后测试必须变红」）：
//   FAILURE_LIMIT 由模块导出，接口层的 429 断言依赖它等于 5。把它改成 100，
//   「第 6 次返回 429」这条立刻变红——这正是本文件存在的意义。
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import {
  BUCKET_CACHE_LIMIT,
  FAILURE_LIMIT,
  FAILURE_WINDOW_MS,
  LOCKOUT_MS,
  checkLoginAllowed,
  clearLoginFailures,
  createLoginLimiter,
  recordLoginFailure,
} from '../../server/login-rate-limit.mjs';
import { passwordHash, validPassword, verifyPassword } from '../../server/passwords.mjs';
import { createRouter } from '../../server/router.mjs';
import { isSecureRequest, sessionCookie, sessions } from '../../server/session.mjs';

// ---------------------------------------------------------------------------
// 票面口径：把「15 分钟 / 5 次 / 锁 15 分钟」这三个数字本身钉死
//
// 这一组是本文件的反向验证锚点。上面那些用例都用常量驱动循环，测的是
// 「第 N 次之后会锁」这个不变式——把 FAILURE_LIMIT 从 5 改成 100，它们照样全绿，
// 因为循环也跟着变长了。只有下面这几条断言「具体数字」，改大上限当场变红。
//
// 票面写的是设计口径，不是随手取的值：5 次在宽松侧（避免误伤共用出口 IP 的
// 公司内网），15 分钟窗口与 15 分钟锁定期等长。有人想放宽时，必须同时改这里，
// 也就必须回答「为什么放宽」。
// ---------------------------------------------------------------------------

it('pins the ticket numbers: 5 failures, 15-minute window, 15-minute lock', () => {
  expect(FAILURE_LIMIT).toBe(5);
  expect(FAILURE_WINDOW_MS).toBe(15 * 60 * 1000);
  expect(LOCKOUT_MS).toBe(15 * 60 * 1000);
});

it('blocks exactly the sixth attempt, no earlier and no later', () => {
  // 不引用 FAILURE_LIMIT，直接写死 6：这是「票面口径」在行为层的镜像。
  const limiters = createLoginLimiter();
  const key = { address: '203.0.113.7', account: 'admin' };
  const now = 9_000_000;

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    expect(checkLoginAllowed(limiters, key, now).allowed).toBe(true);
    recordLoginFailure(limiters, key, now);
  }
  // 第 6 次必须被挡。
  expect(checkLoginAllowed(limiters, key, now).allowed).toBe(false);
});

it('keeps the lock for exactly 900 seconds', () => {
  // Retry-After 直接暴露给客户端，数字错了用户会提前重试、继续撞锁。
  const limiters = createLoginLimiter();
  const key = { address: '203.0.113.7', account: 'admin' };
  const now = 10_000_000;
  failTimes(limiters, key, 5, now);
  expect(checkLoginAllowed(limiters, key, now).retryAfterSeconds).toBe(900);
});

// ---------------------------------------------------------------------------
// 第一层：纯函数
// ---------------------------------------------------------------------------

/** 连记 n 次失败，全部落在同一时刻，便于精确推算窗口与锁定边界。 */
function failTimes(limiters: ReturnType<typeof createLoginLimiter>, key: { address?: string; account?: string }, times: number, nowMs: number) {
  for (let index = 0; index < times; index += 1) recordLoginFailure(limiters, key, nowMs);
}

it('allows the first FAILURE_LIMIT attempts and blocks the one after', () => {
  const limiters = createLoginLimiter();
  const key = { address: '203.0.113.7', account: 'admin' };
  const now = 1_000_000;

  // 前 5 次：每次判定都在「还没到上限」时进行，必须放行。
  for (let attempt = 0; attempt < FAILURE_LIMIT; attempt += 1) {
    expect(checkLoginAllowed(limiters, key, now)).toEqual({ allowed: true });
    recordLoginFailure(limiters, key, now);
  }

  // 第 6 次：已到上限，拒绝，并给出正数的 Retry-After。
  const verdict = checkLoginAllowed(limiters, key, now);
  expect(verdict.allowed).toBe(false);
  expect(verdict.retryAfterSeconds).toBeGreaterThan(0);
  // 锁定整整 15 分钟，取整后就是 900 秒。
  expect(verdict.retryAfterSeconds).toBe(Math.ceil(LOCKOUT_MS / 1000));
});

it('lifts the lock once LOCKOUT_MS has passed', () => {
  const limiters = createLoginLimiter();
  const key = { address: '203.0.113.7', account: 'admin' };
  const now = 2_000_000;
  failTimes(limiters, key, FAILURE_LIMIT, now);
  expect(checkLoginAllowed(limiters, key, now).allowed).toBe(false);

  // 差 1 毫秒：仍锁着。这条防止把比较写成 >= 时差一位。
  expect(checkLoginAllowed(limiters, key, now + LOCKOUT_MS - 1).allowed).toBe(false);
  // 正好到期：放行。
  expect(checkLoginAllowed(limiters, key, now + LOCKOUT_MS).allowed).toBe(true);
});

it('lets the sliding window expire the failures even before the lock ends', () => {
  // 窗口与锁定等长时，两者同时失效。这里把「窗口过期」单独钉住：
  // 用比 LOCKOUT_MS 更长的跨度验证 failures 会被过滤掉，
  // 且此时计数从零开始——再连记 5 次仍需要满 5 次才锁。
  const limiters = createLoginLimiter();
  const key = { address: '203.0.113.7', account: 'admin' };
  const now = 3_000_000;
  failTimes(limiters, key, FAILURE_LIMIT, now);

  const later = now + FAILURE_WINDOW_MS;
  expect(checkLoginAllowed(limiters, key, later).allowed).toBe(true);

  // 窗口滑走之后，之前的 5 次不再累计：记 4 次仍不锁。
  failTimes(limiters, key, FAILURE_LIMIT - 1, later);
  expect(checkLoginAllowed(limiters, key, later).allowed).toBe(true);
  // 第 5 次才锁。
  recordLoginFailure(limiters, key, later);
  expect(checkLoginAllowed(limiters, key, later).allowed).toBe(false);
});

it('clears both dimensions on a successful login', () => {
  const limiters = createLoginLimiter();
  const key = { address: '203.0.113.7', account: 'admin' };
  const now = 4_000_000;
  // 记到「再差一次就锁」的位置。
  failTimes(limiters, key, FAILURE_LIMIT - 1, now);
  expect(checkLoginAllowed(limiters, key, now).allowed).toBe(true);

  clearLoginFailures(limiters, key);

  // 清零之后，计数从零开始：再记 4 次仍放行。
  failTimes(limiters, key, FAILURE_LIMIT - 1, now);
  expect(checkLoginAllowed(limiters, key, now).allowed).toBe(true);
  // 桶被彻底删除，而不是留一条空记录。
  expect(limiters.byAddress.size).toBe(1);
  expect(limiters.byAccount.size).toBe(1);
});

it('counts the address dimension and the account dimension independently', () => {
  const now = 5_000_000;
  const limiters = createLoginLimiter();

  // 单 IP 打多个账号：地址维度到 5 次，锁的只是这个 IP。
  for (let index = 0; index < FAILURE_LIMIT; index += 1) {
    recordLoginFailure(limiters, { address: '203.0.113.7', account: `user${index}` }, now);
  }
  expect(checkLoginAllowed(limiters, { address: '203.0.113.7', account: 'fresh' }, now).allowed).toBe(false);
  // 换一个 IP 打同一个账号，账号维度各自独立、尚未超限。
  expect(checkLoginAllowed(limiters, { address: '198.51.100.9', account: 'fresh' }, now).allowed).toBe(true);

  // 反向：多 IP 打同一个账号，账号维度到 5 次后锁的是这个账号。
  const second = createLoginLimiter();
  for (let index = 0; index < FAILURE_LIMIT; index += 1) {
    recordLoginFailure(second, { address: `10.0.0.${index}`, account: 'admin' }, now);
  }
  expect(checkLoginAllowed(second, { address: '10.0.0.99', account: 'admin' }, now).allowed).toBe(false);
  // 同一个新 IP 打别的账号仍放行——账号维度的锁不波及无关账号。
  expect(checkLoginAllowed(second, { address: '10.0.0.99', account: 'other' }, now).allowed).toBe(true);
});

it('reports the later of the two locks when both dimensions are locked', () => {
  // 早解一条也没用，Retry-After 必须按最晚到期的那条给。
  const limiters = createLoginLimiter();
  const now = 6_000_000;
  failTimes(limiters, { address: '203.0.113.7', account: 'admin' }, FAILURE_LIMIT, now);
  // 账号维度再晚 60 秒锁定。
  failTimes(limiters, { account: 'admin' }, FAILURE_LIMIT, now + 60_000);

  const verdict = checkLoginAllowed(limiters, { address: '203.0.113.7', account: 'admin' }, now + 60_000);
  expect(verdict.allowed).toBe(false);
  expect(verdict.retryAfterSeconds).toBe(Math.ceil(LOCKOUT_MS / 1000));
});

it('keeps the bucket cache bounded and evicts stale buckets before active ones', () => {
  const limiters = createLoginLimiter();
  const now = 7_000_000;
  const stale = now - FAILURE_WINDOW_MS - 1000;

  // 先用过期记录把缓存撑到上限以上。
  for (let index = 0; index < BUCKET_CACHE_LIMIT; index += 1) {
    recordLoginFailure(limiters, { address: `stale-${index}` }, stale);
  }
  expect(limiters.byAddress.size).toBeLessThanOrEqual(BUCKET_CACHE_LIMIT);

  // 再压一个活跃地址到锁定状态。
  failTimes(limiters, { address: 'active' }, FAILURE_LIMIT, now);

  expect(limiters.byAddress.size).toBeLessThanOrEqual(BUCKET_CACHE_LIMIT);
  // 活跃地址不能被过期清理顺手带走，否则限流被绕过。
  expect(limiters.byAddress.has('ip:active')).toBe(true);
  expect(checkLoginAllowed(limiters, { address: 'active' }, now).allowed).toBe(false);
});

it('does not leave a bucket for a key that never failed', () => {
  // 攻击者用海量一次性 key 打过来时，不能靠「空记录」把容量占满。
  const limiters = createLoginLimiter();
  expect(checkLoginAllowed(limiters, { address: '203.0.113.7' }, 8_000_000)).toEqual({ allowed: true });
  expect(limiters.byAddress.size).toBe(0);
  expect(limiters.byAccount.size).toBe(0);
});

// ---------------------------------------------------------------------------
// 第二层：真起服务走登录接口
// ---------------------------------------------------------------------------

function createState() {
  const seed = () => ({
    users: [
      // 明文老账号：password 字段直接存明文、没有 passwordHash。
      // 票面要求限流上线后这类账号仍能登录并完成升级。
      { id: 'legacy', username: 'legacy', role: '文员', status: '正常', password: 'old12345' },
      { id: 'admin', username: 'admin', role: '管理员', status: '正常', passwordHash: passwordHash('Admin2026!') },
      // 停用账号：与「密码错误」共用同一个 401 口径。
      { id: 'off', username: 'off', role: '文员', status: '停用', password: 'off12345' },
    ],
    permissionGroups: [],
  });
  let version = 1;
  let payload = seed();
  return {
    readState: async () => ({ version, payload: structuredClone(payload) }),
    writeState: async (expected: number, next: typeof payload) => {
      if (expected !== version) return null;
      version += 1;
      payload = structuredClone(next);
      return { version, payload: structuredClone(payload) };
    },
    current: () => payload,
    reset: () => {
      version = 1;
      payload = seed();
    },
  };
}

let server: Server;
let base: string;
let state: ReturnType<typeof createState>;
let loginLimiter: ReturnType<typeof createLoginLimiter>;

beforeAll(async () => {
  state = createState();
  loginLimiter = createLoginLimiter();
  const route = createRouter({
    readState: state.readState,
    writeState: state.writeState,
    passwordHash,
    verifyPassword,
    validPassword,
    // 注入独立限流器：用例之间互不干扰，也不会污染生产那个模块级实例。
    loginLimiter,
  });
  server = createServer((req, res) => route(req, res));
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const address = server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((closed) => server.close(() => closed()));
});

beforeEach(() => {
  sessions.clear();
  state.reset();
  loginLimiter.byAddress.clear();
  loginLimiter.byAccount.clear();
});

async function login(
  identifier: string,
  password: string,
  headers: Record<string, string> = {},
) {
  const response = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ identifier, password }),
  });
  return {
    status: response.status,
    body: (await response.json()) as { error?: string; retryAfterSeconds?: number; user?: { id: string } },
    setCookie: response.headers.get('set-cookie') ?? '',
    retryAfter: response.headers.get('retry-after'),
  };
}

it('returns 429 with Retry-After after FAILURE_LIMIT wrong passwords from one address', async () => {
  // 同一个地址、同一个账号连错 5 次。
  for (let attempt = 0; attempt < FAILURE_LIMIT; attempt += 1) {
    const result = await login('admin', 'wrong-password', { 'x-real-ip': '203.0.113.7' });
    expect(result.status).toBe(401);
  }
  const blocked = await login('admin', 'wrong-password', { 'x-real-ip': '203.0.113.7' });
  expect(blocked.status).toBe(429);
  expect(blocked.retryAfter).toBe(String(blocked.body.retryAfterSeconds));
  expect(Number(blocked.retryAfter)).toBeGreaterThan(0);
  // 文案面向用户、中文，且说的是「太频繁」而不是「密码错」。
  expect(blocked.body.error).toMatch(/登录尝试过于频繁/);
  expect(blocked.body.error).toMatch(/秒后重试/);
});

it('returns 429 for one account attacked from many addresses', async () => {
  // 每次换一个地址，账号维度仍然累计到 5 次。
  for (let attempt = 0; attempt < FAILURE_LIMIT; attempt += 1) {
    const result = await login('admin', 'wrong-password', { 'x-real-ip': `10.0.0.${attempt}` });
    expect(result.status).toBe(401);
  }
  const blocked = await login('admin', 'wrong-password', { 'x-real-ip': '10.0.0.99' });
  expect(blocked.status).toBe(429);
  expect(blocked.retryAfter).toBeTruthy();

  // 反向：同一个新地址打别的账号不受牵连。
  expect((await login('legacy', 'old12345', { 'x-real-ip': '10.0.0.99' })).status).toBe(200);
});

it('clears the counters after a successful login', async () => {
  const address = { 'x-real-ip': '203.0.113.7' };
  // 先错 4 次（差一次就锁）。
  for (let attempt = 0; attempt < FAILURE_LIMIT - 1; attempt += 1) {
    expect((await login('admin', 'wrong-password', address)).status).toBe(401);
  }
  // 成功一次。
  expect((await login('admin', 'Admin2026!', address)).status).toBe(200);

  // 计数已清零：再错 4 次仍不该被锁。
  for (let attempt = 0; attempt < FAILURE_LIMIT - 1; attempt += 1) {
    expect((await login('admin', 'wrong-password', address)).status).toBe(401);
  }
  expect((await login('admin', 'Admin2026!', address)).status).toBe(200);
});

it('does not distinguish an unknown account from a wrong password when locked', async () => {
  // 票面要求：被锁时的错误响应不区分「用户不存在」与「密码错误」。
  const address = { 'x-real-ip': '203.0.113.7' };
  for (let attempt = 0; attempt < FAILURE_LIMIT; attempt += 1) {
    await login('admin', 'wrong-password', address);
  }
  const existing = await login('admin', 'wrong-password', address);
  const missing = await login('nobody-here', 'wrong-password', address);

  expect(existing.status).toBe(429);
  expect(missing.status).toBe(429);
  // 两条响应的可见部分必须完全一致，否则账号是否存在就泄露了。
  expect(missing.body.error).toBe(existing.body.error);
  expect(missing.retryAfter).toBe(existing.retryAfter);
});

it('locks a nonexistent account just like a real one, so probing stays rate limited', async () => {
  // 若只给存在的账号计数，攻击者用不存在的账号试探时就不受限。
  const address = { 'x-real-ip': '203.0.113.7' };
  for (let attempt = 0; attempt < FAILURE_LIMIT; attempt += 1) {
    expect((await login('ghost', 'whatever', address)).status).toBe(401);
  }
  expect((await login('ghost', 'whatever', address)).status).toBe(429);
});

it('lets a legacy plaintext account log in and upgrades it to a hash', async () => {
  // 票面最易误伤的一条：限流上线后老账号必须仍能登录并完成升级。
  const before = state.current().users.find((item) => item.id === 'legacy');
  expect(before?.password).toBe('old12345');
  expect(before?.passwordHash).toBeUndefined();

  const result = await login('legacy', 'old12345');
  expect(result.status).toBe(200);
  expect(result.setCookie).toContain('xinke_session=');

  const after = state.current().users.find((item) => item.id === 'legacy');
  // 升级：明文被换成 scrypt$ hash，明文被清空。
  expect(after?.passwordHash?.startsWith('scrypt$')).toBe(true);
  expect(after?.password).toBeUndefined();
  // 升级后的 hash 与原文匹配。
  expect(verifyPassword('old12345', after?.passwordHash)).toBe(true);

  // 升级之后仍能用同一个密码登录（走新分支）。
  expect((await login('legacy', 'old12345')).status).toBe(200);
});

it('still rejects a legacy account with the wrong password and counts the failure', async () => {
  // 明文账号走等值比较，但错密码同样计入限流，不能成为绕过通道。
  const address = { 'x-real-ip': '203.0.113.7' };
  for (let attempt = 0; attempt < FAILURE_LIMIT; attempt += 1) {
    expect((await login('legacy', 'wrong', address)).status).toBe(401);
  }
  expect((await login('legacy', 'old12345', address)).status).toBe(429);
  // 明文密码原封不动，没有被错误的尝试改写。
  expect(state.current().users.find((item) => item.id === 'legacy')?.password).toBe('old12345');
});

it('treats a disabled account as a counted failure without revealing why', async () => {
  const address = { 'x-real-ip': '203.0.113.7' };
  const result = await login('off', 'off12345', address);
  expect(result.status).toBe(401);
  expect(result.body.error).toBe('Invalid credentials');
  expect(loginLimiter.byAddress.size).toBe(1);
});

it('sets the session cookie without Secure over plain HTTP', async () => {
  // 本地开发与 E2E 都跑在 http://127.0.0.1 上。若这里带上 Secure，浏览器会
  // 直接丢弃 cookie，登录「返回 200 但没登进去」——而 npm run gate 不跑 E2E，
  // 这种失效在门禁里看不出来，只会在跑 E2E 时才炸。
  const result = await login('admin', 'Admin2026!');
  expect(result.status).toBe(200);
  expect(result.setCookie).toContain('xinke_session=');
  expect(result.setCookie).toContain('HttpOnly');
  expect(result.setCookie).toContain('SameSite=Strict');
  expect(result.setCookie).not.toContain('Secure');
});

it('sets the session cookie with Secure when the proxy reports HTTPS', async () => {
  // 生产走 nginx + HTTPS，反代会写 X-Forwarded-Proto。这条证明条件判断真的生效：
  // 无条件不加 Secure 会让生产失去这层保护，无条件加则会让上面的用例变红。
  const result = await login('admin', 'Admin2026!', { 'x-forwarded-proto': 'https' });
  expect(result.status).toBe(200);
  expect(result.setCookie).toContain('xinke_session=');
  expect(result.setCookie).toContain('Secure');
});

it('takes the first entry of a multi-hop X-Forwarded-Proto', async () => {
  // 多级代理会写成 "https, http"：最左项是离客户端最近的一跳写入的原始协议。
  const secure = await login('admin', 'Admin2026!', { 'x-forwarded-proto': 'https, http' });
  expect(secure.setCookie).toContain('Secure');

  const insecure = await login('admin', 'Admin2026!', { 'x-forwarded-proto': 'http, https' });
  expect(insecure.setCookie).not.toContain('Secure');
});

it('mirrors the Secure flag when clearing the cookie on logout', async () => {
  // 清 cookie 的 Set-Cookie 必须与下发时属性一致，否则浏览器认为是两个 cookie，
  // 旧的删不掉。HTTPS 下登出也必须带 Secure。
  const login1 = await login('admin', 'Admin2026!', { 'x-forwarded-proto': 'https' });
  const cookie = login1.setCookie.split(';')[0];
  const response = await fetch(`${base}/api/auth/logout`, {
    method: 'POST',
    headers: { cookie, 'x-forwarded-proto': 'https' },
  });
  expect(response.status).toBe(204);
  const cleared = response.headers.get('set-cookie') ?? '';
  expect(cleared).toContain('xinke_session=;');
  expect(cleared).toContain('Max-Age=0');
  expect(cleared).toContain('Secure');

  // HTTP 下登出则不带 Secure。
  const login2 = await login('admin', 'Admin2026!');
  const cookie2 = login2.setCookie.split(';')[0];
  const plain = await fetch(`${base}/api/auth/logout`, {
    method: 'POST',
    headers: { cookie: cookie2 },
  });
  expect(plain.status).toBe(204);
  expect(plain.headers.get('set-cookie') ?? '').not.toContain('Secure');
});

// ---------------------------------------------------------------------------
// 时序侧信道：账号不存在与密码错误必须在**响应时间**上也不可区分
//
// 票面第 5 条写的是「不区分用户不存在与密码错误」。只做到响应体一致是不够的：
// 修前实测（20 次取平均）账号不存在 0.001ms、账号存在 17.653ms，差 4 个数量级。
// 攻击者不用猜密码，测响应时间就能枚举出哪些账号存在。
//
// 根因是 verifyPassword 对空凭据第一行就 return（server/passwords.mjs:11），
// 而真实账号要跑一次 scryptSync。修法是让「账号不存在」也跑一次 scrypt
// （server/handlers/auth.mjs 的 TIMING_EQUALIZER_HASH）。
// ---------------------------------------------------------------------------

it('spends a scrypt on a missing account, so timing cannot reveal which accounts exist', async () => {
  // 直接在接口层量：两条路径的耗时必须同量级。
  // 阈值取 5ms 而不是「严格相等」——scrypt 实测 17ms 上下，5ms 是安全下限，
  // 任何真实抖动都影响不到这个判断；而如果哪天有人把陪跑 hash 去掉，
  // 不存在的账号会掉到 0.0x ms，这条立刻变红。
  const address = { 'x-real-ip': '203.0.113.7' };
  const sample = async (identifier: string) => {
    const timings: number[] = [];
    for (let round = 0; round < 5; round += 1) {
      // 每轮先清计数，避免被限流挡住（429 不跑 scrypt，会污染测量）。
      loginLimiter.byAddress.clear();
      loginLimiter.byAccount.clear();
      const started = performance.now();
      await login(identifier, 'wrong-password', address);
      timings.push(performance.now() - started);
    }
    timings.sort((a, b) => a - b);
    return timings[Math.floor(timings.length / 2)];
  };

  const missingMedian = await sample('nobody-here');
  const existingMedian = await sample('admin');

  // 不存在的账号必须也跑满一次 scrypt。5ms 是保守下限（实测约 17ms）。
  expect(missingMedian).toBeGreaterThan(5);
  // 两条路径同量级：允许网络与调度带来的抖动，但不允许数量级差异。
  expect(missingMedian).toBeGreaterThan(existingMedian * 0.5);
  expect(missingMedian).toBeLessThan(existingMedian * 2);
});


// ===========================================================================
// 会话 Cookie 的 Secure 标记按请求协议条件化（票面第 7 条）
//
// 票面原文是「会话 Cookie 带 Secure 标记」，按字面写死会让整个 E2E 全红：
// playwright.config.ts 的 baseURL 是 http://127.0.0.1:5173，而浏览器会直接丢弃
// HTTP 页面上的 Secure cookie（Chromium 只豁免 localhost 与 *.localhost，
// 127.0.0.1 不在豁免之列）。后果是登录返回 200 但 cookie 没落地、后续全 401，
// 而 npm run gate 不跑 E2E，这个失败在门禁里完全看不出来。
//
// 所以验收口径改成：HTTPS 送达时必须带 Secure，HTTP 送达时必须不带，三个
// Set-Cookie 调用点（登录下发、会话续期、登出清除）必须一致。这比原票面更严格
// 地锁定了生产行为——原文没说清 HTTP 下怎么办。
//
// 用生产的真实实现，不复刻语义。
// ===========================================================================

// 只造 isSecureRequest 与 sessionCookie 真正读到的字段，其余留空：
// 假 req 越接近真实 req，测试越容易在无关字段改名时跟着碎。
function fakeRequest({ forwardedProto, encrypted } = {}) {
  const headers = {};
  if (forwardedProto !== undefined) headers['x-forwarded-proto'] = forwardedProto;
  return { headers, socket: { encrypted } };
}

// ---------------------------------------------------------------------------
// isSecureRequest 的四个分支
// ---------------------------------------------------------------------------

it('treats a request forwarded over https as secure', () => {
  // 生产形态：nginx 用 proxy_set_header X-Forwarded-Proto $scheme 写入真实协议。
  expect(isSecureRequest(fakeRequest({ forwardedProto: 'https' }))).toBe(true);
});

it('treats a request forwarded over http as not secure', () => {
  // 本地与 E2E 形态。这里必须是 false，否则 Secure 会被加上，cookie 被丢弃。
  expect(isSecureRequest(fakeRequest({ forwardedProto: 'http' }))).toBe(false);
});

it('reads the leftmost value when a proxy chain appends to the header', () => {
  // 多级代理时该头可能写成 "https, http"：最左项是离客户端最近的一跳写入的
  // 原始协议，取它。取错了会把真实 HTTPS 请求判成 HTTP，Secure 静默丢失。
  expect(isSecureRequest(fakeRequest({ forwardedProto: 'https, http' }))).toBe(true);
  expect(isSecureRequest(fakeRequest({ forwardedProto: 'http, https' }))).toBe(false);
});

it('falls back to the socket when the header is absent', () => {
  // 直连 HTTPS 不经过反代，没有该头，只能看套接字是否加密。
  expect(isSecureRequest(fakeRequest({ encrypted: true }))).toBe(true);
  expect(isSecureRequest(fakeRequest({ encrypted: false }))).toBe(false);
});

it('stays tolerant of a missing request instead of throwing', () => {
  // 判断函数宽容、使用函数严格：纯判断函数被误用时不该崩，
  // 真正决定下发内容的地方（sessionCookie）才抛错。
  expect(isSecureRequest(undefined)).toBe(false);
  expect(isSecureRequest({})).toBe(false);
});

// ---------------------------------------------------------------------------
// sessionCookie 的三种输出
// ---------------------------------------------------------------------------

it('omits Secure over HTTP so the browser keeps the cookie', () => {
  const cookie = sessionCookie('tok123', 1800, fakeRequest({ forwardedProto: 'http' }));
  expect(cookie).toBe(
    'xinke_session=tok123; HttpOnly; Path=/; SameSite=Strict; Max-Age=1800',
  );
  expect(cookie).not.toContain('Secure');
});

it('adds Secure over HTTPS', () => {
  const cookie = sessionCookie('tok123', 1800, fakeRequest({ forwardedProto: 'https' }));
  expect(cookie).toBe(
    'xinke_session=tok123; HttpOnly; Path=/; SameSite=Strict; Max-Age=1800; Secure',
  );
});

it('keeps the logout cookie attribute-identical so the old one is actually removed', () => {
  // 浏览器按 (name, domain, path) 匹配 cookie。清 cookie 的 Set-Cookie 若少了
  // 下发时的 Secure，属性对不上，旧 cookie 删不掉——用户点了退出仍然登录着。
  const issued = sessionCookie('tok123', 1800, fakeRequest({ forwardedProto: 'https' }));
  const cleared = sessionCookie('', 0, fakeRequest({ forwardedProto: 'https' }));
  const attributes = (cookie) =>
    cookie
      .split(';')
      .map((part) => part.trim())
      .filter((part) => !part.startsWith('Max-Age=') && !part.startsWith('xinke_session='))
      .sort();
  expect(attributes(cleared)).toEqual(attributes(issued));
  expect(cleared).toContain('Max-Age=0');
});

it('throws when req is missing, so a forgotten argument cannot silently drop Secure', () => {
  // 漏传 req 时 isSecureRequest(undefined) 返回 false，HTTPS 下也不加 Secure，
  // 而且没有任何报错——gate 不跑 HTTPS，这个降级在门禁里看不出来。
  // 这条测试的价值不在于测「函数会抛错」，而在于把「漏传会静默丢 Secure」
  // 这个认知固化下来：下一个人看到它就知道为什么不能省这个参数。
  expect(() => sessionCookie('tok')).toThrow(/req/);
  expect(() => sessionCookie('tok', 1800)).toThrow(TypeError);
  expect(() => sessionCookie('tok', 1800, null)).toThrow(/req/);
});
