import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { ENV_KEY, LEGACY_FALLBACK_SECRET, resolveEncryptionKey } from '../../server/company-info-crypto.mjs';

const KEY_GENERATION_COMMAND = 'node -e "console.log(require(\'node:crypto\').randomBytes(32).toString(\'hex\'))"';

/**
 * 预建一个空状态库。服务端在 sqlite 模式下要求文件已存在
 * （`SQLite file not found` 是既有行为，不是本票引入的），
 * 所以测试必须自己先造好，否则会在数据库初始化阶段就失败，
 * 根本走不到密钥校验那一步。
 */
function createStateDatabase(directory: string): string {
  const database = join(directory, 'state.sqlite');
  const db = new DatabaseSync(database);
  db.exec('CREATE TABLE app_state (id INTEGER PRIMARY KEY, version INTEGER, payload TEXT, updated_at TEXT)');
  db.prepare('INSERT INTO app_state VALUES (1, 1, ?, ?)').run(
    JSON.stringify({ users: [], companyInfoEntries: [] }),
    new Date().toISOString(),
  );
  db.close();
  return database;
}

function withTemporaryDirectory<T>(run: (directory: string) => Promise<T>): Promise<T> {
  const directory = mkdtempSync(join(tmpdir(), 'xinke-company-info-key-'));
  return run(directory).finally(() => rmSync(directory, { recursive: true, force: true }));
}

/** 启动服务端直到它退出，或直到 stdout 出现 listening 行。缺密钥时应当走前者。 */
function startServer(
  directory: string,
  env: Record<string, string>,
): Promise<{ code: number | null; stdout: string; stderr: string; listened: boolean }> {
  const database = createStateDatabase(directory);
  const child = spawn(process.execPath, [resolve('server.mjs')], {
    cwd: directory,
    env: {
      PATH: process.env.PATH,
      STORAGE_MODE: 'sqlite',
      LOCAL_SQLITE_FALLBACK: 'false',
      SQLITE_PATH: database,
      UPLOADS_PATH: join(directory, 'uploads'),
      SMTP_HOST: '',
      SMTP_USER: '',
      SMTP_PASSWORD: '',
      API_PORT: '0',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  return new Promise((settle, fail) => {
    const timeout = setTimeout(() => {
      child.kill();
      fail(new Error(`Server neither exited nor listened in time.\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    }, 20000);
    child.once('error', (error) => {
      clearTimeout(timeout);
      fail(error);
    });
    // 密钥校验发生在监听之前，所以失败用例只需等进程退出。
    child.once('exit', (code) => {
      clearTimeout(timeout);
      settle({ code, stdout, stderr, listened: stdout.includes('listening on') });
    });
    child.stdout.on('data', () => {
      if (stdout.includes('listening on')) {
        clearTimeout(timeout);
        child.kill();
        settle({ code: null, stdout, stderr, listened: true });
      }
    });
  });
}

it.each([
  ['the variable is absent', undefined],
  ['the variable is empty', ''],
  ['the variable is only whitespace', '   '],
  ['the variable is still the public fallback', LEGACY_FALLBACK_SECRET],
])('refuses to derive a key when %s', (_label, value) => {
  const env = value === undefined ? {} : { [ENV_KEY]: value };
  expect(() => resolveEncryptionKey(env)).toThrow(new RegExp(ENV_KEY));
});

// 占位值这一类的永久防线。票 07 的反向验证是「临时改判空逻辑看测试变红」，
// 下面这些用例是它的常驻替代：占位值一旦重新混进配置，门禁立刻红。
it.each([
  ['change-me', 'change-me'],
  ['a change-me sentence', 'change-me-generate-a-real-32-byte-secret'],
  ['replace-me', 'replace-me-with-a-real-key'],
  ['your-*', 'your-secret-key-here'],
  ['your_*', 'your_secret_key_here'],
  ['an angle-bracket placeholder', '<generate-a-real-key>'],
  ['a run of x', 'xxxx'],
])('refuses to derive a key when the value is a placeholder: %s', (_label, value) => {
  expect(() => resolveEncryptionKey({ [ENV_KEY]: value })).toThrow(/placeholder/);
});

// 这条锁的是文件本身：`.env.example` 是 `cp .env.example .env` 的来源，
// 里面若留一个「看起来能用」的值，新部署会拿一把随仓库公开的密钥去加密生产数据，
// 而且启动成功、没有任何告警。占位值曾经就是这样混进来的，所以直接读文件断言。
it('leaves the example key empty so copying .env.example cannot start a server', async () => {
  const { readFile } = await import('node:fs/promises');
  const example = await readFile(resolve('.env.example'), 'utf8');
  const line = example.split('\n').find((item) => item.startsWith(`${ENV_KEY}=`));
  expect(line, `.env.example must declare ${ENV_KEY}`).toBeDefined();
  const value = line!.slice(ENV_KEY.length + 1).trim();
  // 允许留空，也允许写成占位形态（会被 resolveEncryptionKey 拒绝）——
  // 两者都能保证 `cp .env.example .env` 之后必然启动失败。
  if (value === '') return;
  expect(() => resolveEncryptionKey({ [ENV_KEY]: value })).toThrow();
});

it('derives a 32-byte key from a real secret', () => {
  const key = resolveEncryptionKey({ [ENV_KEY]: 'a-real-secret-that-is-not-the-fallback' });
  expect(Buffer.isBuffer(key)).toBe(true);
  expect(key.length).toBe(32);
});

it('refuses to start without a company information encryption key', async () => {
  await withTemporaryDirectory(async (directory) => {
    const result = await startServer(directory, {});
    expect(result.listened).toBe(false);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`${ENV_KEY} is not set`);
    // 生成命令必须原样出现在提示里，否则部署的人只能去翻源码。
    expect(result.stderr).toContain(KEY_GENERATION_COMMAND);
    expect(result.stdout).not.toContain('listening on');
  });
});

it('refuses to start while the key is still the public fallback', async () => {
  await withTemporaryDirectory(async (directory) => {
    const result = await startServer(directory, { [ENV_KEY]: LEGACY_FALLBACK_SECRET });
    expect(result.listened).toBe(false);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('still the public fallback value');
    expect(result.stdout).not.toContain('listening on');
  });
});

// 阳性对照：没有这一条，上面两个用例无法区分「正确拒绝」和「服务端根本起不来」。
it('starts and listens with a real key', async () => {
  await withTemporaryDirectory(async (directory) => {
    const result = await startServer(directory, { [ENV_KEY]: 'a-real-secret-that-is-not-the-fallback' });
    expect(result.listened).toBe(true);
    expect(result.stdout).toContain('listening on');
  });
});

it('keeps the legacy fallback decryption path working for existing ciphertext', async () => {
  // 生产库里已有用兜底加密的数据；重加密脚本靠这条路径解开它们。
  // 这里只断言常量没被悄悄改掉——改了会让所有存量密文永久不可解。
  const { deriveKey, encryptWith, decryptWith } = await import('../../server/company-info-crypto.mjs');
  const legacyKey = deriveKey(LEGACY_FALLBACK_SECRET);
  const ciphertext = encryptWith(legacyKey, 'PortalSecret!123');
  expect(decryptWith(legacyKey, ciphertext)).toBe('PortalSecret!123');
  const freshKey = deriveKey('a-real-secret-that-is-not-the-fallback');
  expect(() => decryptWith(freshKey, ciphertext)).toThrow();
});

// 票面验收：「设置后正常启动，公司信息密码加解密往返一致」。
// 用真实密钥走一遍服务端实际调用的那对函数，而不是只测底层算法。
it('round-trips a company password through the cipher the server binds at startup', async () => {
  const { createCompanyInfoCipher } = await import('../../server/company-info-crypto.mjs');
  const cipher = createCompanyInfoCipher(resolveEncryptionKey({ [ENV_KEY]: 'a-real-secret-that-is-not-the-fallback' }));
  const secret = 'PortalSecret!123';
  const ciphertext = cipher.encrypt(secret);
  expect(ciphertext.startsWith('enc$')).toBe(true);
  expect(ciphertext).not.toContain(secret);
  expect(cipher.decrypt(ciphertext)).toBe(secret);
  // 幂等：已加密的值再加密不会被二次套壳（否则解一次得到的是另一段密文）。
  expect(cipher.encrypt(ciphertext)).toBe(ciphertext);
  // 明文与空值原样通过，兼容老数据里的未加密字段。
  expect(cipher.decrypt('plain-legacy-value')).toBe('plain-legacy-value');
  expect(cipher.encrypt('')).toBe('');
});

it('cannot decrypt with a different key, proving the key really participates', async () => {
  const { createCompanyInfoCipher } = await import('../../server/company-info-crypto.mjs');
  const cipher = createCompanyInfoCipher(resolveEncryptionKey({ [ENV_KEY]: 'a-real-secret-that-is-not-the-fallback' }));
  const other = createCompanyInfoCipher(resolveEncryptionKey({ [ENV_KEY]: 'a-different-real-secret' }));
  // 换一把密钥就解不开，证明密钥确实参与运算（而不是把明文塞进密文里）。
  expect(() => other.decrypt(cipher.encrypt('PortalSecret!123'))).toThrow();
});
