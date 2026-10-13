import { spawn } from 'node:child_process';
import { inventoryFixture } from '../tests/inventory-fixture.mjs';

const api = await inventoryFixture(18920);
const baseURL = 'http://127.0.0.1:5190';
let vite;
let viteError;
let viteStopped;
try {
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5190', '--strictPort'], {
    windowsHide: true, stdio: 'inherit', env: { ...process.env, VITE_API_TARGET: api.baseURL },
  });
  viteStopped = new Promise(resolve => {
    vite.once('error', error => { viteError = error; resolve(); });
    vite.once('exit', resolve);
  });
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (viteError) throw viteError;
    if (vite.exitCode !== null) throw new Error('Isolated frontend exited before startup');
    try { if ((await fetch(baseURL)).ok) { ready = true; break; } } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!ready) throw new Error('Isolated frontend failed to start');
  const tests = spawn(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '--workers=1', ...process.argv.slice(2)], {
    windowsHide: true, stdio: 'inherit', env: {
      ...process.env, BASE_URL: baseURL, TEST_EXTERNAL_SERVER: 'true', TEST_PASSWORD: api.password,
      TEST_ISOLATED_WRITES: 'true', TEST_ISOLATED_UI: 'true', ALLOW_TEST_WRITES: 'true',
    },
  });
  process.exitCode = await new Promise((resolve, reject) => {
    tests.once('error', reject);
    tests.once('exit', code => resolve(code ?? 1));
  });
} finally {
  try {
    if (vite) {
      vite.kill();
      await viteStopped;
    }
  } finally {
    await api.close();
  }
}
