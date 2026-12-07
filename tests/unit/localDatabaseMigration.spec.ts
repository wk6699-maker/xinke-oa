import { expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { localConfig, sourceState, migrate, hash } from '../../scripts/migrate-sqlite-to-mysql.mjs';
import { backupLocal } from '../../scripts/backup-local-migration.mjs';

const env = { MYSQL_HOST: '127.0.0.1', MYSQL_PORT: '3307', MYSQL_DATABASE: 'xinke_oa_local', MYSQL_USER: 'xinke_oa_app', MYSQL_PASSWORD: 'test-only' };
const source = { id: 1, version: 7, payload: JSON.stringify({ customers: [{ id: 'c1', name: '中文😀' }], amount: 12345 }), updated_at: '2026-11-20 01:02:03.456' };

it('accepts only the scoped local database', () => {
  expect(localConfig(env)).toMatchObject({ host: '127.0.0.1', port: 3307, database: 'xinke_oa_local' });
});

it.each([
  { MYSQL_HOST: 'cloud.example' }, { MYSQL_HOST: 'localhost' }, { MYSQL_PORT: '3306' },
  { MYSQL_DATABASE: 'xinke_oa' }, { MYSQL_USER: 'root' }, { MYSQL_PASSWORD: '' },
  { DATABASE_URL: 'mysql://root@127.0.0.1/xinke_oa' }, { MYSQL_URL: 'mysql://root@cloud.example/db' },
])('rejects unsafe configuration before connecting: %j', override => {
  expect(() => localConfig({ ...env, ...override })).toThrow();
});

it('reads an intact singleton without changing payload, IDs, amounts or milliseconds', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'migration-source-'));
  try {
    const path = resolve(dir, 'state.sqlite');
    const db = new DatabaseSync(path);
    db.exec('CREATE TABLE app_state (id INTEGER PRIMARY KEY, version INTEGER, payload TEXT, updated_at TEXT)');
    db.prepare('INSERT INTO app_state VALUES (1, ?, ?, ?)').run(source.version, source.payload, '2026-11-20T01:02:03.456Z');
    expect(sourceState(path)).toEqual(source);
    db.exec('INSERT INTO app_state VALUES (2, 1, \'{}\', \'invalid\')');
    expect(() => sourceState(path)).toThrow('exactly one');
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

function connection(existing = false, mismatch = false) {
  return {
    beginTransaction: vi.fn(async () => {}), commit: vi.fn(async () => {}), rollback: vi.fn(async () => {}),
    execute: vi.fn(async () => {}),
    query: vi.fn().mockResolvedValueOnce([existing ? [{ id: 1 }] : []]).mockResolvedValueOnce([[{ ...source, payload: mismatch ? '{}' : source.payload }]]),
  };
}

it('verifies full state before committing and never performs DDL or upserts', async () => {
  const db = connection();
  expect(await migrate(db, source)).toMatchObject({ fullPayloadVerified: true, payloadSha256: hash(source.payload), version: 7 });
  expect(db.commit).toHaveBeenCalledOnce();
  expect(db.rollback).not.toHaveBeenCalled();
  expect(db.execute).toHaveBeenCalledWith('INSERT INTO app_state (id, version, payload, updated_at) VALUES (1, ?, ?, ?)', [7, source.payload, source.updated_at]);
});

it('refuses nonempty targets without writing', async () => {
  const db = connection(true);
  await expect(migrate(db, source)).rejects.toThrow('not empty');
  expect(db.execute).not.toHaveBeenCalled();
  expect(db.commit).not.toHaveBeenCalled();
  expect(db.rollback).toHaveBeenCalledOnce();
});

it('rolls back if readback differs', async () => {
  const db = connection(false, true);
  await expect(migrate(db, source)).rejects.toThrow('verification failed');
  expect(db.commit).not.toHaveBeenCalled();
  expect(db.rollback).toHaveBeenCalledOnce();
});

it('rolls back database failures instead of falling back to SQLite', async () => {
  const db = connection();
  db.execute.mockRejectedValueOnce(new Error('write failed'));
  await expect(migrate(db, source)).rejects.toThrow('write failed');
  expect(db.commit).not.toHaveBeenCalled();
  expect(db.rollback).toHaveBeenCalledOnce();
});

it('backs up and restores the database and attachment bytes without changing the original', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'migration-backup-'));
  try {
    mkdirSync(resolve(root, 'data'));
    mkdirSync(resolve(root, 'uploads/nested'), { recursive: true });
    writeFileSync(resolve(root, 'uploads/nested/file.txt'), '中文附件');
    const path = resolve(root, 'data/xinke-email.sqlite');
    const db = new DatabaseSync(path);
    db.exec('CREATE TABLE app_state (id INTEGER PRIMARY KEY, version INTEGER, payload TEXT, updated_at TEXT)');
    db.prepare('INSERT INTO app_state VALUES (1, ?, ?, ?)').run(source.version, source.payload, '2026-11-20T01:02:03.456Z');
    db.close();
    const destination = resolve(root, 'backup');
    expect(backupLocal(root, destination)).toMatchObject({ verified: true, restoredCopyVerified: true, attachmentCount: 1, payloadSha256: hash(source.payload) });
    expect(sourceState(path)).toEqual(source);
    expect(sourceState(resolve(destination, 'restore-check/database.sqlite'))).toEqual(source);
    expect(readFileSync(resolve(destination, 'restore-check/uploads/nested/file.txt'), 'utf8')).toBe('中文附件');
    expect(() => backupLocal(root, destination)).toThrow('already exists');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
