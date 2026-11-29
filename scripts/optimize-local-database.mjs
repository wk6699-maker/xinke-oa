import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
// Deliberately ignore database URLs and .env: this tool must never reach MySQL.
const source = resolve(root, 'data/xinke-email.sqlite');
const destination = resolve(root, 'backups/database', new Date().toISOString().replace(/[:.]/g, '-') + '-' + process.pid);
const digest = row => createHash('sha256').update(JSON.stringify(row)).digest('hex');
const state = db => db.prepare('SELECT id, version, payload, updated_at FROM app_state ORDER BY id').all();
const check = db => {
  const result = db.prepare('PRAGMA integrity_check').all();
  if (result.length !== 1 || Object.values(result[0])[0] !== 'ok') throw new Error('Database integrity check failed');
};

if (!existsSync(source)) throw new Error('Local SQLite database not found');
mkdirSync(destination, { recursive: true });
const db = new DatabaseSync(source);
let transaction = false;
try {
  db.exec('PRAGMA busy_timeout = 5000');
  check(db);
  const snapshot = resolve(destination, 'database.sqlite');
  // VACUUM INTO produces a consistent snapshot, including committed WAL data.
  db.prepare('VACUUM INTO ?').run(snapshot);
  const copy = new DatabaseSync(snapshot, { readOnly: true });
  let backedUpState;
  try { check(copy); backedUpState = state(copy); } finally { copy.close(); }
  const uploads = resolve(root, 'uploads');
  if (existsSync(uploads)) cpSync(uploads, resolve(destination, 'uploads'), { recursive: true, errorOnExist: true, force: false });
  db.exec('BEGIN IMMEDIATE');
  transaction = true;
  const before = state(db);
  if (digest(before) !== digest(backedUpState)) throw new Error('Local data changed during backup. Retry while local preview is idle.');
  const started = performance.now();
  const payload = JSON.parse(before.find(row => row.id === 1)?.payload || '{}');
  const parseMs = performance.now() - started;
  const collections = [];
  const visit = (value, path) => {
    if (Array.isArray(value)) collections.push({ path, records: value.length, bytes: Buffer.byteLength(JSON.stringify(value)) });
    else if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) visit(child, path ? `${path}.${key}` : key);
  };
  visit(payload, '');
  db.exec('PRAGMA optimize');
  check(db);
  if (digest(before) !== digest(state(db))) throw new Error('Business data verification failed');
  db.exec('COMMIT');
  transaction = false;
  const report = { source, backup: destination, integrity: 'ok', backupVerified: true, businessDataUnchanged: true, payloadBytes: Buffer.byteLength(JSON.stringify(payload)), parseMs, collections: collections.sort((a, b) => b.bytes - a.bytes), attachmentsBackup: existsSync(uploads) };
  writeFileSync(resolve(destination, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  if (transaction) db.exec('ROLLBACK');
  db.close();
}
