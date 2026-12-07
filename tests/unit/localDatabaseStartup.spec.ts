import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

const execute = promisify(execFile);

it.each(['fields', 'url'])('fails closed without creating SQLite when MySQL %s connection fails', async (mode) => {
  const directory = mkdtempSync(join(tmpdir(), 'xinke-storage-startup-'));
  const sqlite = join(directory, 'must-not-exist.sqlite');
  const unavailableDatabase = createServer((socket) => socket.destroy());
  try {
    await new Promise<void>((resolveReady, reject) => {
      unavailableDatabase.once('error', reject);
      unavailableDatabase.listen(0, '127.0.0.1', resolveReady);
    });
    const address = unavailableDatabase.address();
    if (!address || typeof address === 'string') throw new Error('Missing isolated test port');
    const result = await execute(process.execPath, [resolve('server.mjs')], {
      cwd: directory,
      timeout: 15000,
      env: {
        ...process.env,
        STORAGE_MODE: 'mysql',
        LOCAL_SQLITE_FALLBACK: 'false',
        SQLITE_PATH: sqlite,
        UPLOADS_PATH: join(directory, 'uploads'),
        DATABASE_URL: mode === 'url' ? `mysql://fixture@127.0.0.1:${address.port}/startup_guard` : '',
        MYSQL_URL: '',
        MYSQL_HOST: '127.0.0.1',
        MYSQL_PORT: String(address.port),
        MYSQL_DATABASE: 'startup_guard',
        MYSQL_USER: 'fixture',
        MYSQL_PASSWORD: '',
        SMTP_HOST: '',
        SMTP_USER: '',
        SMTP_PASSWORD: '',
      },
    }).then(
      () => { throw new Error('Expected database startup to fail'); },
      (error: { code?: number; killed?: boolean; stderr?: string; stdout?: string }) => error,
    );
    expect(result.code).toBe(1);
    expect(result.killed).not.toBe(true);
    expect(result.stderr).toContain('Unable to initialize MySQL database startup_guard at 127.0.0.1:');
    expect(result.stdout).not.toContain('listening on');
    expect(existsSync(sqlite)).toBe(false);
    expect(existsSync(`${sqlite}-wal`)).toBe(false);
  } finally {
    await new Promise<void>((resolveClosed) => unavailableDatabase.close(() => resolveClosed()));
    rmSync(directory, { recursive: true, force: true });
  }
}, 20000);
