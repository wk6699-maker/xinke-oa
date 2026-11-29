import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createConnection } from 'node:net';
import mysql from 'mysql2/promise';
import { backupLocal } from './backup-local-migration.mjs';
import { localConfig, sourceState } from './migrate-sqlite-to-mysql.mjs';

const parse = text => Object.fromEntries(text.split(/\r?\n/).filter(line => /^[A-Z_]+=/.test(line)).map(line => {
  const index = line.indexOf('='); return [line.slice(0, index), line.slice(index + 1).trim()];
}));
const root = resolve('.');
const instance = join(process.env.LOCALAPPDATA, 'XinkeOA', 'mariadb-11.8.6', 'instance');
const settings = parse(readFileSync(join(instance, 'application.env'), 'utf8'));
const config = localConfig(settings);
if (settings.STORAGE_MODE !== 'mysql' || settings.LOCAL_SQLITE_FALLBACK !== 'false') throw new Error('Unsafe prepared settings.');
const envPath = join(root, '.env');
const original = readFileSync(envPath, 'utf8');
const current = parse(original);
if (current.STORAGE_MODE !== 'sqlite') throw new Error('Only an explicit SQLite-to-MySQL switch is supported.');
const updates = { ...settings, DATABASE_URL: '', MYSQL_URL: '' };
for (const [key, value] of Object.entries(updates)) {
  if (process.env[key] !== undefined && process.env[key] !== value) throw new Error(`Ambient ${key} would override the local switch.`);
}
const listening = await new Promise((resolve, reject) => {
  const socket = createConnection({ host: '127.0.0.1', port: Number(current.API_PORT || 8788) });
  socket.once('connect', () => { socket.destroy(); resolve(true); });
  socket.once('error', error => error.code === 'ECONNREFUSED' ? resolve(false) : reject(error));
  socket.setTimeout(2000, () => { socket.destroy(); reject(new Error('API port probe timed out.')); });
});
if (listening) throw new Error('Stop the local API and all writers before switching.');
const database = await mysql.createConnection({ ...config, dateStrings: true });
try {
  const verify = async () => {
    const source = sourceState(join(root, 'data', 'xinke-email.sqlite'));
    const [rows] = await database.query('SELECT id, version, payload, updated_at FROM app_state');
    if (rows.length !== 1 || rows[0].id !== 1 || Number(rows[0].version) !== source.version || rows[0].payload !== source.payload || rows[0].updated_at !== source.updated_at) {
      throw new Error('Trial database differs from SQLite; no configuration was changed.');
    }
    return source.version;
  };
  const version = await verify();
  const backup = join(instance, `switch-backup-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  await backupLocal(root, backup);
  copyFileSync(envPath, join(backup, 'application.env.before'));
  await verify();
  if (readFileSync(envPath, 'utf8') !== original) throw new Error('Configuration changed during backup.');
  const seen = new Set();
  const lines = original.split(/\r?\n/).map(line => {
    const key = line.match(/^([A-Z_]+)=/)?.[1];
    if (!Object.hasOwn(updates, key)) return line;
    if (seen.has(key)) throw new Error(`Duplicate configuration key: ${key}`);
    seen.add(key); return `${key}=${updates[key]}`;
  });
  for (const [key, value] of Object.entries(updates)) if (!seen.has(key)) lines.push(`${key}=${value}`);
  writeFileSync(envPath, lines.join('\r\n'), { mode: 0o600 });
  console.log(JSON.stringify({ switched: true, version, backup, host: config.host, port: config.port, database: config.database, fallback: false }));
} finally {
  await database.end();
}
