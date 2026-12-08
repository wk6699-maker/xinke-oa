import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';
import { configDefaults } from 'vitest/config';
import react from '@vitejs/plugin-react';

const apiTarget = process.env.VITE_API_TARGET || 'http://127.0.0.1:8788';

/**
 * 构建标识：遥测事件的一等字段（票 06 引入），票 09 靠它把堆栈对回
 * `var/sourcemaps/<buildId>/` 下的产物。
 *
 * 取值优先级：`BUILD_ID` 环境变量（CI/部署可覆盖）→ git 短哈希 → 拿不到就不注入。
 * 拿不到时**不编造**：不往 define 里放这个键，前端 `typeof __BUILD_ID__` 探测
 * 就会走「没有构建标识」的分支，事件里干脆不带这个字段 —— 一个假值（`unknown`、
 * 空串）会让票 09 去找一个不存在的目录，比缺失更难查。
 *
 * `git` 调用必须能失败：本文件同时被 vitest 加载，而 232 上的目录是 rsync 副本、
 * CI 可能是浅克隆，这些环境里 `.git` 不一定可用。
 */
function resolveBuildId(): string | undefined {
  const fromEnv = process.env.BUILD_ID?.trim();
  if (fromEnv) return fromEnv;
  try {
    const head = execSync('git rev-parse --short HEAD', {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
    return head || undefined;
  } catch {
    return undefined;
  }
}

const buildId = resolveBuildId();

export default defineConfig({
  plugins: [react()],
  define: buildId ? { __BUILD_ID__: JSON.stringify(buildId) } : {},
  test: {
    // Agent worktrees 内含本仓的完整副本（含 tests/unit），不排除会被重复执行。
    exclude: [...configDefaults.exclude, '**/.agents/**'],
  },
  build: {
    // ExcelJS ships a prebundled browser module (~937 kB), loaded only for XLSX actions.
    chunkSizeWarningLimit: 1000,
    /**
     * sourcemap 用 `hidden`（票 09）：产 `.map` 但不写 `//# sourceMappingURL=`，
     * 浏览器不会自动去拉，堆栈里也就不会出现带 .map 的 URL。
     *
     * 不外发由服务端兜底：`server/static.mjs` 对 `.map` 一律 404，无论文件是否
     * 真的存在。两层都要有 —— 少了这层配置，服务端拦的是一个永远不存在的文件；
     * 少了服务端那层，`.map` 会像普通静态资源一样被公网下载。
     *
     * `.map` 不留在 dist/ 里给生产用：`npm run build:archive-maps` 把它们搬到
     * `var/sourcemaps/<buildId>/`，那才是还原函数读的地方。
     */
    sourcemap: 'hidden',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id.replace(/\\/g, '/'))) {
            return 'react-vendor';
          }
        }
      }
    }
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    watch: {
      ignored: /(?:^|[\\/])(?:playwright-report|test-results|\.scratch)(?:[\\/]|$)/
    },
    proxy: {
      '/api': apiTarget,
      '/uploads': apiTarget
    }
  },
  preview: {
    host: '0.0.0.0',
    port: 5175,
    proxy: {
      '/api': apiTarget,
      '/uploads': apiTarget
    }
  }
});
