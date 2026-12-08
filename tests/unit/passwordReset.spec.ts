// #01：管理员重置密码全链路。修复前 handleResetPassword 调用未导入的
// requireAnyPermission，ReferenceError 被 catch 吞成 400「Password reset failed」，
// 本用例因此失败；补上 import 后通过。密码原语用生产的真实实现，
// 不复刻语义，避免测试与 scrypt 行为悄悄分叉。
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { passwordHash, verifyPassword, validPassword } from '../../server/passwords.mjs';
import { createRouter } from '../../server/router.mjs';
import { sessions } from '../../server/session.mjs';

function createState() {
  const seed = () => ({
    users: [
      { id: 'admin', username: 'admin', role: '管理员', status: '正常', password: 'admin123' },
      { id: 'clerk', username: 'clerk', role: '文员', status: '正常', password: 'clerk123' },
      // id 与 username 故意取不同值：生产库里 id 是 u3、username 是 xunmian，
      // 接口按 id 匹配。若两者相同，测试就分不出 handler 用的是哪个字段。
      { id: 'u3', username: 'target', role: '文员', status: '正常', password: 'old12345' },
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
    // 每个用例都从同一份种子状态开始，避免前一个用例改掉 target 的密码。
    reset: () => {
      version = 1;
      payload = seed();
    },
  };
}

let server: Server;
let base: string;
let state: ReturnType<typeof createState>;

beforeAll(async () => {
  state = createState();
  const route = createRouter({
    readState: state.readState,
    writeState: state.writeState,
    passwordHash,
    verifyPassword,
    validPassword,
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
});

async function login(identifier: string, password: string) {
  const response = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const cookie = response.headers.get('set-cookie')?.split(';')[0] ?? '';
  return { status: response.status, cookie };
}

async function resetPassword(cookie: string, userId: string, password: string) {
  const response = await fetch(`${base}/api/users/${userId}/reset-password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ password }),
  });
  return { status: response.status, body: await response.json() };
}

it('lets an administrator reset another user password and the new password logs in', async () => {
  const admin = await login('admin', 'admin123');
  expect(admin.status).toBe(200);

  const reset = await resetPassword(admin.cookie, 'u3', 'Reset123!');
  expect(reset.status).toBe(200);
  expect(reset.body.user).toMatchObject({ id: 'u3', username: 'target' });
  expect(reset.body.user.passwordHash).toBeUndefined();
  expect(reset.body.user.password).toBeUndefined();

  expect((await login('target', 'Reset123!')).status).toBe(200);
  expect((await login('target', 'old12345')).status).toBe(401);
});

it('refuses the reset for a signed-in user without the users permission', async () => {
  const clerk = await login('clerk', 'clerk123');
  expect(clerk.status).toBe(200);

  const reset = await resetPassword(clerk.cookie, 'u3', 'Reset123!');
  expect(reset.status).toBe(403);

  expect((await login('target', 'old12345')).status).toBe(200);
});
