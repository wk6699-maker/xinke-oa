import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';

const mysqlStateSchema = 'CREATE TABLE app_state (id TINYINT UNSIGNED NOT NULL PRIMARY KEY, version BIGINT UNSIGNED NOT NULL, payload LONGTEXT NOT NULL, updated_at DATETIME(3) NOT NULL, CONSTRAINT app_state_singleton CHECK (id = 1)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

// 服务端在缺少 COMPANY_INFO_ENCRYPTION_KEY 时拒绝启动（票 07），E2E 的 fixture
// 必须自带一把。它只加密这个临时库里的公司信息密码，随 fixture 一起销毁，不构成秘密；
// 外部若显式设了变量则沿用，方便排查线上密文。
const fixtureEncryptionKey = 'e2e-fixture-company-info-key-not-a-secret';

export async function inventoryFixture(port = 18789, { setupPayload } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'xinke-inventory-'));
  const database = join(directory, 'state.sqlite');
  const password = `Test!${randomUUID()}`;
  const mysqlMode = process.env.INVENTORY_TEST_MYSQL_PORT !== undefined;
  const mysqlUser = process.env.INVENTORY_TEST_MYSQL_USER || 'root';
  const schema = `xinke_inventory_test_${randomUUID().replaceAll('-', '')}`;
  let connection;
  const payload = {
    users: [{ id: 'admin', username: 'admin', name: '测试管理员', role: '管理员', status: '正常', password }, { id: 'operator', username: 'operator', name: '仓管', role: '操作员', status: '正常', permissionGroupId: 'warehouse', password }],
    permissionGroups: [{ id: 'warehouse', name: '仓管', permissions: ['inventory', 'inventoryDrafts', 'inventoryDispatch', 'clients', 'inventorySalePrice', 'inventoryExport'] }], suppliers: ['旧供应商'], supplierDetails: { '旧供应商': { contact: '联系人', phone: '123' } },
    clients: [{ id: 'client', name: '测试客户', company: '测试公司', groupId: 'g1', startDate: '2026-10-12', endDate: '2027-10-12', createdAt: '2026-10-12', phone: '', email: '' }],
    records: [{ id: 'fee', docId: 'fee', clientId: 'client', fee: 1000, paid: 0, note: '', start: '2026-10-12', end: '2026-10-12', recordDate: '2026-10-12', paymentDate: '', method: '', feeType: '服务费', attachments: [] }],
    costs: [], payments: [], dailyExpenses: [], customerInfos: [], companyInfoEntries: [], auditLogs: [],
  };
  if (setupPayload) setupPayload(payload);
  if (mysqlMode) {
    try {
      connection = await mysql.createConnection({ host: '127.0.0.1', port: Number(process.env.INVENTORY_TEST_MYSQL_PORT), user: mysqlUser, password: process.env.INVENTORY_TEST_MYSQL_PASSWORD || '', dateStrings: true });
      await connection.query(`CREATE DATABASE \`${schema}\``);
      await connection.query(`USE \`${schema}\``);
    } catch (error) {
      if (connection) {
        await connection.query(`DROP DATABASE IF EXISTS \`${schema}\``).catch(() => {});
        await connection.end();
      }
      rmSync(directory, { recursive: true, force: true });
      throw error;
    }
  } else {
    const db = new DatabaseSync(database);
    db.exec('CREATE TABLE app_state (id INTEGER PRIMARY KEY, version INTEGER, payload TEXT, updated_at TEXT)');
    db.prepare('INSERT INTO app_state VALUES (1, 1, ?, ?)').run(JSON.stringify(payload), new Date().toISOString());
    db.close();
  }
  let child;
  function start(apiPort = port) { return spawn(process.execPath, ['server.mjs'], {
    cwd: resolve('.'), windowsHide: true,
    env: { ...process.env, API_PORT: String(apiPort), STORAGE_MODE: mysqlMode ? 'mysql' : 'sqlite', DATABASE_URL: '', MYSQL_URL: '', LOCAL_SQLITE_FALLBACK: 'false', MYSQL_HOST: '127.0.0.1', MYSQL_PORT: process.env.INVENTORY_TEST_MYSQL_PORT || '3306', MYSQL_USER: mysqlUser, MYSQL_PASSWORD: process.env.INVENTORY_TEST_MYSQL_PASSWORD || '', MYSQL_DATABASE: schema, SQLITE_PATH: database, UPLOADS_PATH: join(directory, 'uploads'), SMTP_HOST: '', SMTP_USER: '', SMTP_PASSWORD: '', COMPANY_INFO_ENCRYPTION_KEY: process.env.COMPANY_INFO_ENCRYPTION_KEY || fixtureEncryptionKey },
    stdio: ['ignore', 'pipe', 'pipe'],
  }); }
  child = start();
  child.stdout.resume();
  let logs = '';
  child.stderr.on('data', data => { logs += data; });
  const baseURL = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    try { await fetch(`${baseURL}/api/auth/me`); ready = true; break; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
  async function close() {
    child.kill();
    await new Promise(resolve => child.exitCode !== null ? resolve() : child.once('exit', resolve));
    try {
      if (connection) await connection.query(`DROP DATABASE IF EXISTS \`${schema}\``);
    } finally {
      if (connection) await connection.end();
      rmSync(directory, { recursive: true, force: true });
    }
  }
  if (!ready) { await close(); throw new Error(`Fixture failed: ${logs}`); }
  if (connection) {
    try {
      await connection.execute('INSERT INTO app_state VALUES (1, 1, ?, NOW(3))', [JSON.stringify(payload)]);
    } catch (error) { await close(); throw error; }
  }
  let cookie = '';
  async function request(path, data, method = data === undefined ? 'GET' : 'POST', extra = {}) {
    const response = await fetch(`${baseURL}${path}`, { method, headers: { 'content-type': 'application/json', cookie, ...extra }, body: data === undefined ? undefined : JSON.stringify(data) });
    const body = await response.json().catch(() => ({}));
    return { status: response.status, body, response };
  }
  const login = await request('/api/auth/login', { identifier: 'admin', password });
  if (login.status !== 200 || !login.response.headers.get('set-cookie')) {
    await close();
    throw new Error(`Fixture login failed: ${login.status}`);
  }
  cookie = login.response.headers.get('set-cookie').split(';')[0];
  async function readPersistedPayload() {
    if (connection) {
      const [rows] = await connection.query('SELECT payload FROM app_state WHERE id = 1');
      return JSON.parse(rows[0].payload);
    }
    const db = new DatabaseSync(database);
    try { return JSON.parse(String(db.prepare('SELECT payload FROM app_state WHERE id = 1').get().payload)); }
    finally { db.close(); }
  }
  return {
    request, baseURL, password, cookie, database,
    readPersistedPayload,
    async updatePersistedPayload(update) {
      const payload = await readPersistedPayload();
      update(payload);
      if (connection) await connection.execute('UPDATE app_state SET payload = ?, version = version + 1 WHERE id = 1', [JSON.stringify(payload)]);
      else {
        const db = new DatabaseSync(database);
        try { db.prepare('UPDATE app_state SET payload = ?, version = version + 1 WHERE id = 1').run(JSON.stringify(payload)); }
        finally { db.close(); }
      }
    },
    command: data => request('/api/inventory/commands', { operationId: randomUUID(), ...data }),
    async withWriteFailure(run) {
      if (mysqlMode) {
        await connection.query("CREATE TRIGGER reject_test_write BEFORE UPDATE ON app_state FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Injected acceptance write failure'");
      } else {
        const db = new DatabaseSync(database);
        db.exec("CREATE TRIGGER reject_test_write BEFORE UPDATE ON app_state BEGIN SELECT RAISE(ABORT, 'Injected acceptance write failure'); END");
        db.close();
      }
      try { await run(); } finally {
        if (mysqlMode) await connection.query('DROP TRIGGER reject_test_write');
        else {
          const db = new DatabaseSync(database);
          db.exec('DROP TRIGGER reject_test_write');
          db.close();
        }
      }
    },
    async withPeer(run) {
      const peer = start(port + 10);
      peer.stdout.resume();
      peer.stderr.resume();
      const peerURL = `http://127.0.0.1:${port + 10}`;
      try {
        let ready = false;
        for (let attempt = 0; attempt < 100; attempt++) {
          try { await fetch(`${peerURL}/api/auth/me`); ready = true; break; } catch { await new Promise(resolve => setTimeout(resolve, 100)); }
        }
        if (!ready) throw new Error('Peer API failed to start');
        const login = await fetch(`${peerURL}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: 'admin', password }) });
        const peerCookie = login.headers.get('set-cookie').split(';')[0];
        await run(async data => {
          const response = await fetch(`${peerURL}/api/inventory/commands`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: peerCookie }, body: JSON.stringify({ operationId: randomUUID(), ...data }) });
          return { status: response.status, body: await response.json() };
        });
      } finally {
        peer.kill();
        await new Promise(resolve => peer.exitCode !== null ? resolve() : peer.once('exit', resolve));
      }
    },
    async restoreBackup() {
      child.kill();
      await new Promise(resolve => child.exitCode !== null ? resolve() : child.once('exit', resolve));
      const backup = join(directory, 'backup.sqlite');
      if (mysqlMode) {
        const [rows] = await connection.query('SELECT id, version, payload, updated_at FROM app_state');
        const snapshot = join(directory, 'backup.json');
        writeFileSync(snapshot, JSON.stringify(rows), { mode: 0o600 });
        await connection.query('DROP TABLE app_state');
        await connection.query(mysqlStateSchema);
        for (const row of JSON.parse(readFileSync(snapshot, 'utf8'))) {
          await connection.execute('INSERT INTO app_state VALUES (?, ?, ?, ?)', [row.id, row.version, row.payload, row.updated_at]);
        }
      } else {
        copyFileSync(database, backup);
        const damaged = new DatabaseSync(database);
        damaged.prepare('UPDATE app_state SET payload = ? WHERE id = 1').run('{}');
        damaged.close();
        copyFileSync(backup, database);
      }
      child = start();
      child.stdout.resume();
      child.stderr.on('data', data => { logs += data; });
      for (let attempt = 0; attempt < 100; attempt++) {
        try { await fetch(`${baseURL}/api/auth/me`); break; } catch { await new Promise(resolve => setTimeout(resolve, 100)); }
      }
      const login = await request('/api/auth/login', { identifier: 'admin', password });
      cookie = login.response.headers.get('set-cookie').split(';')[0];
    },
    close,
  };
}
