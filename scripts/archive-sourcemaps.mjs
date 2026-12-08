#!/usr/bin/env node
/**
 * 把生产构建的 sourcemap 从 `dist/` 挪到仓库外的归档目录：`npm run build:archive-maps`。
 *
 * 为什么要挪：`dist/assets/*.map` 一旦留在产物里，nginx / `server/static.mjs` 就会把它
 * 当普通静态文件发出去 —— 那等于把整个前端源码公开。所以构建完立刻归档，
 * 服务端只在需要还原栈帧时从 `<sourcemapRoot>/<buildId>/` 读（见 server/sourcemaps.mjs）。
 *
 * buildId 的取法：优先 `BUILD_ID` 环境变量（CI / 部署脚本显式给，最可靠），
 * 其次当前 git 短哈希。两者都拿不到就**报错退出** —— 编一个 ID 出来会让归档目录
 * 与构建产物对不上号，比不归档更糟。
 *
 * 幂等：重复跑覆盖同名文件，不报错。这样部署脚本可以无条件调它。
 *
 * 用法：node scripts/archive-sourcemaps.mjs
 * 退出码：0 = 成功（含「没有 .map 可归档」），1 = 拿不到 buildId 或读写失败。
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST_ASSETS = join(ROOT, 'dist', 'assets');
const ARCHIVE_ROOT = join(ROOT, 'var', 'sourcemaps');

/** buildId 会变成目录名，挡掉路径分隔符与 `..`，别让环境变量把文件写到别处去。 */
const SAFE_BUILD_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function resolveBuildId() {
  const fromEnv = (process.env.BUILD_ID ?? '').trim();
  if (fromEnv) return { buildId: fromEnv, source: 'BUILD_ID' };

  try {
    const sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (sha) return { buildId: sha, source: 'git' };
  } catch {
    // 不是 git 仓库、没装 git —— 落到下面统一报错。
  }
  return null;
}

const resolved = resolveBuildId();
if (!resolved) {
  process.stderr.write(
    '归档 sourcemap 中止：拿不到 buildId。请设置 BUILD_ID，或在 git 仓库内运行。\n',
  );
  process.exit(1);
}

const { buildId, source } = resolved;
if (!SAFE_BUILD_ID.test(buildId)) {
  process.stderr.write(
    `归档 sourcemap 中止：buildId ${JSON.stringify(buildId)} 含有不允许的字符（只允许字母数字与 . _ -，且不能以 . 开头）。\n`,
  );
  process.exit(1);
}

const maps = existsSync(DIST_ASSETS)
  ? readdirSync(DIST_ASSETS)
      .filter((name) => name.endsWith('.map'))
      .filter((name) => statSync(join(DIST_ASSETS, name)).isFile())
      .sort()
  : [];

if (maps.length === 0) {
  // 没开 sourcemap 的构建是合法状态（比如本地开发），不该让部署脚本失败。
  process.stderr.write(
    `没有可归档的 sourcemap：${DIST_ASSETS} 下没有 .map 文件（构建是否开启了 build.sourcemap？）\n`,
  );
  process.exit(0);
}

const target = join(ARCHIVE_ROOT, buildId);
mkdirSync(target, { recursive: true });
for (const name of maps) {
  copyFileSync(join(DIST_ASSETS, name), join(target, name));
}

process.stdout.write(
  `已归档 ${maps.length} 个 sourcemap → var/sourcemaps/${buildId}/（buildId 来源：${source}）\n`,
);
