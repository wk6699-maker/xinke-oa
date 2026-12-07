import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import mysql from 'mysql2/promise';

export const hash = value => createHash('sha256').update(value).digest('hex');

export function localConfig(env) {
  if (env.DATABASE_URL || env.MYSQL_URL) throw new Error('Database URLs are not allowed for local migration.');
  if (env.MYSQL_HOST !== '127.0.0.1' || Number(env.MYSQL_PORT) !== 3307 || env.MYSQL_DATABASE !== 'xinke_oa_local') {
    throw new Error('Target must be 127.0.0.1:3307/xinke_oa_local.');
  }
  if (!env.MYSQL_PASSWORD || !['xinke_oa_app', 'xinke_oa_maint'].includes(env.MYSQL_USER)) throw new Error('A scoped local account is required.');
  return { host: env.MYSQL_HOST, port: 3307, database: env.MYSQL_DATABASE, user: env.MYSQL_USER, password: env.MYSQL_PASSWORD, charset: 'utf8mb4', dateStrings: true, connectTimeout: 5000 };
}

export function sourceState(path) {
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
    const date = new Date(row.updated_at);
    if (!Number.isFinite(date.getTime())) throw new Error('Invalid source timestamp.');
    return { ...row, updated_at: date.toISOString().slice(0, 23).replace('T', ' ') };
  } finally { db.close(); }
}

export async function migrate(connection, source) {
  await connection.beginTransaction();
  try {
    // No DDL or upsert: missing/nonempty tables must never be silently changed.
    const [existing] = await connection.query('SELECT id FROM app_state FOR UPDATE');
    if (existing.length) throw new Error('Target app_state is not empty. Overwriting is disabled.');
    await connection.execute('INSERT INTO app_state (id, version, payload, updated_at) VALUES (1, ?, ?, ?)', [source.version, source.payload, source.updated_at]);
    const [rows] = await connection.query('SELECT id, version, payload, updated_at FROM app_state');
    const target = rows[0];
    if (rows.length !== 1 || target.id !== 1 || String(target.version) !== String(source.version) || target.payload !== source.payload || target.updated_at !== source.updated_at) {
      throw new Error('Full state verification failed; rolling back.');
    }
    await connection.commit();
    return { version: source.version, payloadBytes: Buffer.byteLength(source.payload), payloadSha256: hash(source.payload), updatedAt: source.updated_at, fullPayloadVerified: true };
  } catch (error) {
    await connection.rollback();
    throw error;
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 7 || args[0] !== '--local-trial' || args[1] !== '--env-file' || args[3] !== '--source' || args[5] !== '--report') {
    throw new Error('Usage: --local-trial --env-file <local config> --source <SQLite backup> --report <new report file>. No --replace.');
  }
  const env = {};
  for (const line of readFileSync(resolve(args[2]), 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match) env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  const config = localConfig(env);
  const source = sourceState(resolve(args[4]));
  writeFileSync(resolve(args[6]), JSON.stringify({ status: 'started' }), { flag: 'wx' });
  const connection = await mysql.createConnection(config);
  try {
    const result = await migrate(connection, source);
    writeFileSync(resolve(args[6]), JSON.stringify({ status: 'verified', target: '127.0.0.1:3307/xinke_oa_local', ...result }, null, 2));
    console.log(JSON.stringify(result));
  } finally { await connection.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.code || error.message); process.exitCode = 1; });
}
