import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import mysql from 'mysql2/promise';

const instance = join(process.env.LOCALAPPDATA, 'XinkeOA', 'mariadb-11.8.6', 'instance');
const credentialFile = join(instance, 'tests.json');
const admin = Object.fromEntries(readFileSync(join(instance, 'admin.ini'), 'utf8')
  .split(/\r?\n/).filter(line => /^[a-z]+=/.test(line))
  .map(line => { const index = line.indexOf('='); return [line.slice(0, index), line.slice(index + 1).trim()]; }));
if (admin.host !== '127.0.0.1' || Number(admin.port) !== 3307 || admin.user !== 'root') {
  throw new Error('Only the dedicated native local MariaDB instance is permitted.');
}
const credentials = existsSync(credentialFile)
  ? JSON.parse(readFileSync(credentialFile, 'utf8'))
  : { user: 'xinke_oa_test', password: randomBytes(32).toString('hex') };
if (credentials.user !== 'xinke_oa_test' || !/^[a-f0-9]{64}$/.test(credentials.password)) {
  throw new Error('Unexpected local test credential format.');
}
const connection = await mysql.createConnection({ ...admin, port: 3307 });
try {
  await connection.query('CREATE USER IF NOT EXISTS ?@? IDENTIFIED BY ?', [credentials.user, '127.0.0.1', credentials.password]);
  // Escaped underscores restrict the grant to the fixture's literal schema prefix.
  await connection.query('GRANT ALL PRIVILEGES ON `xinke\\_inventory\\_test\\_%`.* TO ?@?', [credentials.user, '127.0.0.1']);
  if (!existsSync(credentialFile)) writeFileSync(credentialFile, JSON.stringify(credentials), { flag: 'wx', mode: 0o600 });
} finally {
  await connection.end();
}
const probe = await mysql.createConnection({ host: '127.0.0.1', port: 3307, ...credentials });
try {
  let denied = false;
  try { await probe.query('SELECT id FROM xinke_oa_local.app_state LIMIT 1'); }
  catch (error) { if ([1044, 1142].includes(error.errno)) denied = true; else throw error; }
  if (!denied) throw new Error('Test account can access business data; refusing to run.');
} finally {
  await probe.end();
}
console.log('Scoped local test account verified; business database access denied.');
const files = process.argv.slice(2);
if (!files.length || files.some(file => !/^tests\/unit\/[a-zA-Z0-9.-]+\.spec\.ts$/.test(file))) {
  throw new Error('Pass explicit tests/unit/*.spec.ts files.');
}
const child = spawn(process.execPath, [resolve('node_modules/vitest/vitest.mjs'), 'run', ...files, '--pool=threads', '--maxWorkers=2'], {
  cwd: resolve('.'), windowsHide: true, stdio: 'inherit',
  env: { ...process.env, INVENTORY_TEST_MYSQL_PORT: '3307', INVENTORY_TEST_MYSQL_USER: credentials.user, INVENTORY_TEST_MYSQL_PASSWORD: credentials.password },
});
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
