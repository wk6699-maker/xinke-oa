/**
 * 一次性重加密脚本（票 07）：把用旧兜底密钥加密的密文换成新密钥。
 *
 * 背景：server.mjs 曾对 COMPANY_INFO_ENCRYPTION_KEY 设硬编码兜底
 * "xinke-oa-company-info-change-me"。移除兜底前，凡是用它加密过的数据都会变成
 * 无法解读的密文，所以必须先转换。
 *
 * 用法：
 *   COMPANY_INFO_ENCRYPTION_KEY=<新密钥> node scripts/reencrypt-company-info.mjs \
 *     --source <生产库副本> --target <新库输出路径> --report <报告 JSON>
 *
 * 设计要点：
 * - 只读打开 --source，绝不原地改生产库；结果写到 --target（必须不存在）。
 * - 递归扫描 payload 里所有以 enc$ 开头的字符串，不写死字段路径，
 *   以后新增加密字段也不会漏。
 * - 写入前先确认「每个密文都能用旧兜底密钥解开」，只要有一个解不开就整体放弃，
 *   避免半途留下混合密钥的库。
 * - 提交后重新全量读回校验：新密钥可解、明文一致、旧密钥解不开。
 * - 退出码 0 表示全部转换成功；非 0 时目标文件不会被创建或已回滚。
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
// 加解密实现与运行时共用同一份定义（server/company-info-crypto.mjs）。
// 这个脚本曾经自带一份副本，等于让「密文格式」有两处真源——
// 副本一旦和运行时悄悄分叉，只有生产数据解不开时才会暴露。
import { LEGACY_FALLBACK_SECRET, deriveKey, encryptWith, decryptWith, isCiphertext } from '../server/company-info-crypto.mjs';

/** 收集所有 enc$ 字符串的路径，返回 [{ path, value }]。数组下标用 [n] 表示。 */
export function collectCiphertexts(node, path = '', out = []) {
  if (typeof node === 'string') {
    if (isCiphertext(node)) out.push({ path: path || '<root>', value: node });
    return out;
  }
  if (Array.isArray(node)) {
    node.forEach((item, index) => collectCiphertexts(item, `${path}[${index}]`, out));
    return out;
  }
  if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) collectCiphertexts(value, path ? `${path}.${key}` : key, out);
  }
  return out;
}

/**
 * 递归重建整棵 payload：遇到 enc$ 字符串就换成新密钥的密文，其余原样保留。
 * 不用「路径字符串回写」是因为字段名可能含 . 或 [，正则拆路径会出错。
 * 回调负责给出替换值，并在解密失败时抛错。
 */
function transform(node, onCiphertext) {
  if (typeof node === 'string') return isCiphertext(node) ? onCiphertext(node) : node;
  if (Array.isArray(node)) return node.map(item => transform(item, onCiphertext));
  if (node && typeof node === 'object') {
    const out = {};
    for (const [key, value] of Object.entries(node)) out[key] = transform(value, onCiphertext);
    return out;
  }
  return node;
}

/**
 * 纯函数：把 payload 里所有密文用 oldKey 解、newKey 重新加密。
 * 先整体试解一遍——任何一个解不开就抛错（说明密钥假设不成立，不能继续），
 * 这样不会留下「一半新密钥一半旧密钥」的库。
 */
export function reencryptPayload(payload, oldKey, newKey) {
  const found = collectCiphertexts(payload);
  if (!found.length) return { payload, converted: [], scanned: 0 };
  const plaintextByCiphertext = new Map();
  for (const item of found) {
    try {
      plaintextByCiphertext.set(item.value, decryptWith(oldKey, item.value));
    } catch {
      throw new Error(`Cannot decrypt ${item.path} with the legacy fallback key; refusing to continue.`);
    }
  }
  const next = transform(payload, ciphertext => encryptWith(newKey, plaintextByCiphertext.get(ciphertext)));
  return {
    payload: next,
    converted: found.map(item => ({ path: item.path, plaintext: plaintextByCiphertext.get(item.value) })),
    scanned: found.length,
  };
}

export function readSource(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const checks = db.prepare('PRAGMA integrity_check').all();
    if (checks.length !== 1 || Object.values(checks[0])[0] !== 'ok') throw new Error('SQLite integrity check failed.');
    const rows = db.prepare('SELECT id, version, payload, updated_at FROM app_state').all();
    if (rows.length !== 1 || rows[0].id !== 1) throw new Error('Expected exactly one app_state row with id 1.');
    const row = rows[0];
    if (!Number.isSafeInteger(row.version) || row.version < 0) throw new Error('Invalid source version.');
    const payload = JSON.parse(row.payload);
    if (!payload || Array.isArray(payload) || typeof payload !== 'object') throw new Error('Expected an object payload.');
    return { ...row, payload };
  } finally {
    db.close();
  }
}

/**
 * 用 VACUUM INTO 从 source 生成 target 的初始副本。
 * 不用 copyFileSync：源库若有未 checkpoint 的 WAL，只复制主库文件会丢数据；
 * VACUUM INTO 走 SQLite 自己的一致性快照，且能在只读连接上执行。
 */
export function snapshotTo(sourcePath, targetPath) {
  const db = new DatabaseSync(sourcePath, { readOnly: true });
  try {
    db.prepare('VACUUM INTO ?').run(targetPath);
  } finally {
    db.close();
  }
}

/**
 * 在 target 上事务内替换 payload。
 * 提交后重新读回做三项校验：新密钥可解、明文一致、旧密钥解不开。
 */
export function writeTarget(sourcePath, targetPath, reencrypted, oldKey, newKey, converted) {
  snapshotTo(sourcePath, targetPath);
  const db = new DatabaseSync(targetPath);
  try {
    const before = db.prepare('SELECT version, updated_at FROM app_state WHERE id = 1').get();
    const nextVersion = Number(before.version) + 1;
    const updatedAt = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('UPDATE app_state SET version = ?, payload = ?, updated_at = ? WHERE id = 1 AND version = ?')
        .run(nextVersion, JSON.stringify(reencrypted), updatedAt, before.version);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    const row = db.prepare('SELECT version, payload FROM app_state WHERE id = 1').get();
    if (Number(row.version) !== nextVersion) throw new Error('Version did not advance; refusing to report success.');
    const payload = JSON.parse(row.payload);
    const after = collectCiphertexts(payload);
    if (after.length !== converted.length) throw new Error(`Ciphertext count changed: ${converted.length} -> ${after.length}.`);
    for (const item of converted) {
      const current = after.find(entry => entry.path === item.path);
      if (!current) throw new Error(`Missing ciphertext at ${item.path} after write.`);
      if (decryptWith(newKey, current.value) !== item.plaintext) throw new Error(`New key cannot reproduce plaintext at ${item.path}.`);
      let legacyStillWorks = true;
      try {
        decryptWith(oldKey, current.value);
      } catch {
        legacyStillWorks = false;
      }
      if (legacyStillWorks) throw new Error(`${item.path} is still readable with the legacy key; re-encryption did not take effect.`);
    }
    return { version: nextVersion, updatedAt, converted: converted.length };
  } finally {
    db.close();
  }
}

async function main() {
  const args = process.argv.slice(2);
  const readFlag = name => {
    const index = args.indexOf(name);
    return index === -1 ? '' : args[index + 1] || '';
  };
  const source = readFlag('--source');
  const target = readFlag('--target');
  const report = readFlag('--report');
  if (!source || !target || !report || args.length !== 6) {
    throw new Error('Usage: --source <sqlite copy> --target <new sqlite file> --report <new report file>. Set COMPANY_INFO_ENCRYPTION_KEY to the new key.');
  }
  if (resolve(source) === resolve(target)) throw new Error('--target must differ from --source; the source is never modified in place.');
  if (existsSync(target)) throw new Error(`Refusing to overwrite existing target: ${target}`);
  if (existsSync(report)) throw new Error(`Refusing to overwrite existing report: ${report}`);

  const newSecret = process.env.COMPANY_INFO_ENCRYPTION_KEY || '';
  if (!newSecret.trim()) throw new Error('COMPANY_INFO_ENCRYPTION_KEY is required (the new key).');
  if (newSecret === LEGACY_FALLBACK_SECRET) throw new Error('The new key equals the public legacy fallback; pick a real secret.');

  const oldKey = deriveKey(LEGACY_FALLBACK_SECRET);
  const newKey = deriveKey(newSecret);
  const sourceState = readSource(resolve(source));
  const { payload, converted, scanned } = reencryptPayload(sourceState.payload, oldKey, newKey);
  const result = writeTarget(resolve(source), resolve(target), payload, oldKey, newKey, converted);
  const summary = {
    status: 'verified',
    source: resolve(source),
    target: resolve(target),
    sourceVersion: sourceState.version,
    targetVersion: result.version,
    scannedCiphertexts: scanned,
    reencrypted: converted.length,
    paths: converted.map(item => item.path),
    undecryptableByLegacyKey: 0,
  };
  writeFileSync(resolve(report), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error.code || error.message);
    process.exitCode = 1;
  });
}
