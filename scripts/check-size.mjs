#!/usr/bin/env node
/**
 * 文件规模门禁：防止「拆完又长回去」。
 *
 * 判据：单文件超过 MAX_LINES 行即视为屎山前兆。
 * - 未豁免且超限 -> error。
 * - 已豁免（EXEMPT）记录当前行数与拆除它的票；豁免只允许持平或下降，
 *   一旦增长立即 error，避免「边拆边长」。
 *
 * 用法：node scripts/check-size.mjs
 * 退出码：0 = 通过，1 = 有 error。
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MAX_LINES = 1200;
const CODE_EXT = new Set([".ts", ".tsx", ".mjs"]);

/**
 * 豁免清单：键为仓库相对路径（使用 / 分隔）。
 * 每项必须写明当前行数与拆除它的票；数值只允许随拆解下降。
 */
const EXEMPT = new Map([
  [
    "src/App.tsx",
    {
      lines: 3197,
      ticket: "#04 App.tsx 第一刀、#14 第二刀（2A/2B/2C）、#15 客户域 hooks（a/b/c）、#17 记录与回款域 hooks、#18 成本/日常费用/类型名册域 hooks、#19 页面/弹窗 JSX 与权限管理域（进行中）；后续刀见 P0 结构治理地图",
    },
  ],
  [
    "server.mjs",
    {
      lines: 1350,
      ticket: "#09 server.mjs 第一刀：路由装配与 handler 外提",
    },
  ],
]);

const SCAN_ROOTS = ["src", "server", "shared", "scripts"];

function walk(relDir) {
  const absDir = join(ROOT, relDir);
  if (!existsSync(absDir)) return [];
  const entries = readdirSync(absDir, { withFileTypes: true });
  const out = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const rel = `${relDir}/${entry.name}`;
    if (entry.isDirectory()) {
      out.push(...walk(rel));
    } else if (CODE_EXT.has(extname(entry.name))) {
      out.push(rel);
    }
  }
  return out;
}

function countLines(content) {
  if (content.length === 0) return 0;
  const parts = content.split("\n").length;
  return content.endsWith("\n") ? parts - 1 : parts;
}

const files = new Set();
for (const root of SCAN_ROOTS) {
  for (const file of walk(root)) files.add(file);
}
if (existsSync(join(ROOT, "server.mjs"))) files.add("server.mjs");

const errors = [];
const warnings = [];
let checked = 0;
let exempted = 0;

for (const file of [...files].sort()) {
  const abs = join(ROOT, file);
  const lines = countLines(readFileSync(abs, "utf8"));
  checked += 1;

  const exemption = EXEMPT.get(file);
  if (exemption) {
    exempted += 1;
    if (lines > exemption.lines) {
      errors.push(
        `${file}: ${lines} 行，超过豁免基线 ${exemption.lines} 行（正在变长）。` +
          `目标：${exemption.ticket}。请拆解，不要提高基线。`,
      );
    } else if (lines < exemption.lines) {
      warnings.push(
        `${file}: 已降到 ${lines} 行（基线 ${exemption.lines}）。请把 scripts/check-size.mjs 中该豁免的 lines 改为 ${lines}，锁定成果。`,
      );
    }
    continue;
  }

  if (lines > MAX_LINES) {
    errors.push(
      `${file}: ${lines} 行，超过单文件上限 ${MAX_LINES} 行。` +
        `若要保留现状，必须在 scripts/check-size.mjs 的 EXEMPT 中显式登记（含行数与拆除它的票）。`,
    );
  }
}

const relRoot = relative(ROOT, ROOT) || ".";
for (const warning of warnings) console.warn(`[warn] ${warning}`);
for (const error of errors) console.error(`[error] ${error}`);

if (errors.length > 0) {
  console.error(
    `\ncheck-size: FAILED（扫描 ${checked} 个文件，豁免 ${exempted} 个，错误 ${errors.length} 条）`,
  );
  process.exit(1);
}

console.log(
  `check-size: OK（扫描 ${checked} 个文件，豁免 ${exempted} 个，单文件上限 ${MAX_LINES} 行）${relRoot === "." ? "" : ` @ ${relRoot}`}`,
);
