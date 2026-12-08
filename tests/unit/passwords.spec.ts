// #06：密码原语。票面要求「明文密码老账号仍能正常登录并完成密码升级」，
// 而升级的判据就落在 verifyPassword 的分支上：非 scrypt$ 前缀走明文等值比较，
// 校验通过后 handleLogin 才把明文换成 hash。这里把那条分支单独钉住，
// 免得将来有人「顺手清理历史兼容代码」时把老账号挡在门外。
//
// 用生产的真实实现，不复刻语义——复刻出来的测试只会验证自己。
import { expect, it } from 'vitest';
import { passwordHash, validPassword, verifyPassword } from '../../server/passwords.mjs';

it('accepts a legacy plaintext credential by exact comparison', () => {
  // 老数据里 password 字段存的就是明文，passwordHash 不存在。
  expect(verifyPassword('old12345', 'old12345')).toBe(true);
});

it('rejects a legacy plaintext credential that differs in any character', () => {
  expect(verifyPassword('old12345', 'old1234')).toBe(false);
  expect(verifyPassword('old123456', 'old12345')).toBe(false);
  expect(verifyPassword('old12345', 'Old12345')).toBe(false);
  expect(verifyPassword('old1234', 'old12345')).toBe(false);
  // 长度不同必须直接 false，不能落到 timingSafeEqual（它对不同长度会抛错）。
  expect(() => verifyPassword('a', 'abcdefgh')).not.toThrow();
});

it('rejects an empty or missing stored credential without throwing', () => {
  expect(verifyPassword('admin123', '')).toBe(false);
  expect(verifyPassword('admin123', undefined)).toBe(false);
  expect(verifyPassword('admin123', null)).toBe(false);
});

it('produces a scrypt$ credential that verifies against its own password only', () => {
  const stored = passwordHash('Admin2026!');
  expect(stored.startsWith('scrypt$')).toBe(true);
  // 格式：scrypt$<salt>$<hex>，盐用 randomUUID，三段。
  expect(stored.split('$')).toHaveLength(3);
  expect(verifyPassword('Admin2026!', stored)).toBe(true);
  expect(verifyPassword('Admin2026?', stored)).toBe(false);
});

it('salts every hash, so the same password never yields the same credential', () => {
  // 无盐 hash 会让「两个用户密码相同」在库里一眼可见。
  const first = passwordHash('Same2026!');
  const second = passwordHash('Same2026!');
  expect(first).not.toBe(second);
  expect(verifyPassword('Same2026!', first)).toBe(true);
  expect(verifyPassword('Same2026!', second)).toBe(true);
});

it('treats a malformed scrypt credential as a mismatch instead of crashing', () => {
  // 库里被截断或手工改坏的行不该让登录接口 500。
  expect(verifyPassword('x', 'scrypt$')).toBe(false);
  expect(verifyPassword('x', 'scrypt$onlysalt')).toBe(false);
  expect(verifyPassword('x', 'scrypt$$')).toBe(false);
});

it('enforces length and character-class rules for new passwords', () => {
  expect(validPassword('Newpass2026')).toBe(true);
  expect(validPassword('Admin123!')).toBe(true);
  // 7 位不足长度。
  expect(validPassword('Abc123!')).toBe(false);
  // 8 位但只有两类字符（小写 + 数字）。
  expect(validPassword('newpass2026')).toBe(false);
  // 只有大小写两类。
  expect(validPassword('Newpassword')).toBe(false);
  expect(validPassword('')).toBe(false);
  expect(validPassword(undefined)).toBe(false);
});
