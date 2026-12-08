#!/usr/bin/env node
/**
 * 文件规模门禁：防止「拆完又长回去」。
 *
 * 判据：单文件超过上限即视为屎山前兆；全局上限 MAX_LINES，个别文件可用 PER_FILE_LIMITS 设更宽但仍是硬上限。
 * - 未豁免且超限 -> error。
 * - 已豁免（EXEMPT）记录当前行数与拆除它的票；豁免只允许持平或下降，
 *   一旦增长立即 error，避免「边拆边长」。
 *
 * 用法：node scripts/check-size.mjs
 * 退出码：0 = 通过，1 = 有 error。
 *
 * 本脚本只数行数。它不解析标识符、不做类型分析，抓不到「调用了没导入的
 * 函数」这类缺陷——那由 eslint 的 no-undef（服务端段）与
 * `npm run typecheck:server` 负责（票 #03 补齐）。
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MAX_LINES = 1200;

/**
 * 按文件的目标上限：比全局上限宽，但同样是硬上限（不是豁免）。
 * App.tsx 在第三刀收口（#19）后目标为 3000 行，后续刀继续下调。
 */
const PER_FILE_LIMITS = new Map([["src/App.tsx", 3000]]);
const CODE_EXT = new Set([".ts", ".tsx", ".mjs"]);

/**
 * 豁免清单：键为仓库相对路径（使用 / 分隔）。
 * 每项必须写明当前行数与拆除它的票；数值只允许随拆解下降。
 */
const EXEMPT = new Map([
  // server.mjs 已在 #20（server.mjs 第二刀）降到 763 行，低于全局上限，不再需要豁免。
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

  const limit = PER_FILE_LIMITS.get(file) ?? MAX_LINES;
  if (lines > limit) {
    errors.push(
      `${file}: ${lines} 行，超过单文件上限 ${limit} 行。` +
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
  `check-size: OK（扫描 ${checked} 个文件，豁免 ${exempted} 个，单文件上限 ${MAX_LINES} 行，App.tsx 目标上限 3000 行）${relRoot === "." ? "" : ` @ ${relRoot}`}`,
);
