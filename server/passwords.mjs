// 密码原语：哈希、校验与强度规则。
// 从 server.mjs 抽出（#01），使路由与测试共用同一份实现，
// 避免测试复刻语义后与生产行为悄悄分叉。
import { randomUUID, scryptSync, timingSafeEqual } from "node:crypto";

function passwordHash(password) {
  const salt = randomUUID();
  return `scrypt$${salt}$${scryptSync(password, salt, 64).toString("hex")}`;
}

function verifyPassword(password, stored) {
  if (typeof stored !== "string" || !stored) return false;
  if (!stored.startsWith("scrypt$")) {
    const supplied = Buffer.from(password);
    const expected = Buffer.from(stored);
    return (
      supplied.length === expected.length && timingSafeEqual(supplied, expected)
    );
  }
  const [, salt, encoded] = stored.split("$");
  if (!salt || !encoded) return false;
  const expected = Buffer.from(encoded, "hex");
  const actual = scryptSync(password, salt, expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function validPassword(value) {
  const password = String(value || "");
  const kinds = [
    /[a-z]/.test(password),
    /[A-Z]/.test(password),
    /\d/.test(password),
    /[^A-Za-z0-9\s]/.test(password),
  ].filter(Boolean).length;
  return password.length >= 8 && kinds >= 3;
}

export { passwordHash, verifyPassword, validPassword };
