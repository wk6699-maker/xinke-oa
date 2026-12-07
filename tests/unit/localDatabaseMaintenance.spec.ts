import { expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

it('backs up state and attachments and preserves business data during local optimization', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'local-db-maintenance-'));
  try {
    for (const name of ['scripts', 'data', 'uploads']) mkdirSync(resolve(root, name));
    copyFileSync(resolve('scripts/optimize-local-database.mjs'), resolve(root, 'scripts/optimize-local-database.mjs'));
    writeFileSync(resolve(root, 'uploads/example.txt'), 'attachment');
    const db = new DatabaseSync(resolve(root, 'data/xinke-email.sqlite'));
    db.exec('CREATE TABLE app_state (id INTEGER PRIMARY KEY, version INTEGER, payload TEXT, updated_at TEXT)');
    const payload = JSON.stringify({ inventory: { movements: [{ id: 'movement-1' }] }, customers: [{ id: 'customer-1' }] });
    db.prepare('INSERT INTO app_state VALUES (1, 7, ?, ?)').run(payload, '2026-11-17');
    db.close();
    execFileSync(process.execPath, [resolve(root, 'scripts/optimize-local-database.mjs')], { env: { ...process.env, DATABASE_URL: 'mysql://invalid-host/never-connect' } });
    const backup = resolve(root, 'backups/database', readdirSync(resolve(root, 'backups/database'))[0]);
    const report = JSON.parse(readFileSync(resolve(backup, 'report.json'), 'utf8'));
    expect(report).toMatchObject({ integrity: 'ok', backupVerified: true, businessDataUnchanged: true, attachmentsBackup: true });
    expect(report.collections).toContainEqual({ path: 'inventory.movements', records: 1, bytes: Buffer.byteLength(JSON.stringify([{ id: 'movement-1' }])) });
    expect(readFileSync(resolve(backup, 'uploads/example.txt'), 'utf8')).toBe('attachment');
    for (const path of [resolve(root, 'data/xinke-email.sqlite'), resolve(backup, 'database.sqlite')]) {
      const check = new DatabaseSync(path, { readOnly: true });
      try { expect(check.prepare('SELECT * FROM app_state').get()).toMatchObject({ version: 7, payload, updated_at: '2026-11-17' }); } finally { check.close(); }
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
