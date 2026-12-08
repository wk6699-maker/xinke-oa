#!/usr/bin/env node
/**
 * 模块边界门禁 v2：按目录分层的「层级全序」检查。
 *
 * v1（#01）只断言当前代码已满足的 5 条特例；v2（#06 裁决 Q2-A）改为一张层级表：
 * 来源层只许 import 更内层或同层，禁止「内层 → 外层」的反向依赖。
 * 规则细节见 docs/module-boundaries.md。
 *
 * 前端层序（数字越小越内层）：
 *   shared(0) ← types(1) ← services(2) ← hooks(3) ← components(4) ← App/main(5)
 *
 * 服务端层序：
 *   server.mjs(装配, 2) → server/*.mjs(领域, 1)；领域模块禁止 import server.mjs（防环）。
 *
 * src 根只允许 App.tsx（装配层）与 main.tsx（入口）；其他根文件一律报 src-root-unclassified。
 *
 * 本脚本只做一件事：**import 方向**。它不解析标识符、不做类型分析，
 * 因此抓不到「调用了没导入的函数」这类缺陷——那是 eslint 的 no-undef
 * （server.mjs / server/ / shared/ 段）与 tsconfig.server.json 的
 * `npm run typecheck:server` 负责的范围（票 #03 补齐）。
 * 三者的覆盖面互不重叠，别把任一条当成另一条的替代品。
 *
 * 用法：node scripts/check-boundaries.mjs
 * 退出码：0 = 通过，1 = 有违规。
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CODE_EXT = new Set([".ts", ".tsx", ".mjs", ".js"]);
const SCAN_ROOTS = ["src", "server", "shared", "scripts"];

/** @typedef {{ spec: string, typeOnly: boolean, index: number }} ImportRef */
/** @typedef {{ group: string, layer: number, transitional?: boolean }} Node */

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

function extractImports(content) {
  /** @type {ImportRef[]} */
  const refs = [];

  // import { a } from "..." / import type { A } from "..."
  const staticImport = /import\s+(type\s+)?[^;]*?\bfrom\s*["']([^"']+)["']/g;
  // export { a } from "..." / export type { A } from "..."
  const reExport = /export\s+(type\s+)?[^;]*?\bfrom\s*["']([^"']+)["']/g;
  // import("...") / require("...")
  const dynamic = /(?:import|require)\s*\(\s*["']([^"']+)["']\s*\)/g;

  /** @type {RegExpExecArray | null} */
  let match;
  while ((match = staticImport.exec(content)) !== null) {
    refs.push({ spec: match[2], typeOnly: Boolean(match[1]), index: match.index });
  }
  while ((match = reExport.exec(content)) !== null) {
    refs.push({ spec: match[2], typeOnly: Boolean(match[1]), index: match.index });
  }
  while ((match = dynamic.exec(content)) !== null) {
    // `typeof import("...")` 是类型查询，不产生运行时依赖。
    const before = content.slice(Math.max(0, match.index - 16), match.index);
    refs.push({
      spec: match[1],
      typeOnly: /\btypeof\s*$/.test(before),
      index: match.index,
    });
  }
  return refs;
}

/** 把 import spec 解析成仓库相对路径（/ 分隔）；裸模块返回 null。 */
function resolveTarget(file, spec) {
  if (!spec.startsWith(".") && !spec.startsWith("/")) return null;
  const abs = resolve(dirname(join(ROOT, file)), spec);
  const rel = relative(ROOT, abs).split(sep).join("/");
  if (rel === "" || rel === ".." || rel.startsWith("../")) return null;
  return rel;
}

/** 文件 → 层；scripts/ 等工具不属于分层，返回 null。 */
function classify(file) {
  if (file.startsWith("shared/")) return { group: "shared", layer: 0 };
  if (file === "server.mjs") return { group: "server-entry", layer: 2 };
  if (file.startsWith("server/")) return { group: "server-domain", layer: 1 };
  if (file.startsWith("src/types/")) return { group: "types", layer: 1 };
  if (file.startsWith("src/services/")) return { group: "services", layer: 2 };
  if (file.startsWith("src/hooks/")) return { group: "hooks", layer: 3 };
  if (file.startsWith("src/components/")) return { group: "components", layer: 4 };
  if (file === "src/App.tsx" || file === "src/main.tsx") {
    return { group: "app", layer: 5 };
  }
  if (file.startsWith("src/")) {
    return { group: "unclassified", layer: 9 };
  }
  return null;
}

const SRC_GROUPS = new Set(["types", "services", "hooks", "components", "app"]);

const errors = [];
const ruleHits = new Map();
let checked = 0;

function addError(file, line, ruleId, target, why) {
  errors.push(`${file}:${line} [${ruleId}] import "${target}"\n  ${why}`);
  ruleHits.set(ruleId, (ruleHits.get(ruleId) || 0) + 1);
}

for (const file of walkAllSorted()) {
  const from = classify(file);
  if (from && from.group === "unclassified") {
    addError(
      file,
      1,
      "src-root-unclassified",
      file,
      "src 根只允许 App.tsx（装配层）与 main.tsx（入口）；请把文件放入 types/services/hooks/components",
    );
  }
  if (!from) continue; // scripts/ 工具脚本不参与分层

  const content = readFileSync(join(ROOT, file), "utf8");
  const refs = extractImports(content);
  checked += 1;

  for (const ref of refs) {
    const target = resolveTarget(file, ref.spec);
    const line = content.slice(0, ref.index).split("\n").length;
    const to = target ? classify(target) : null;

    // 1) 裸模块：types 层不得 value-import 第三方运行时
    if (!target && ref.typeOnly === false && from.group === "types") {
      addError(
        file,
        line,
        "types-no-runtime",
        ref.spec,
        "src/types/ 不得 value-import 裸模块（会拖入运行时依赖），只允许 import type",
      );
      continue;
    }

    if (!to) continue;

    // 2) shared 纯共享层：不得反向依赖 src/server
    if (from.group === "shared" && to.group !== "shared") {
      addError(
        file,
        line,
        "shared-pure",
        ref.spec,
        "shared/ 只能依赖 shared/ 自身与裸模块，不得依赖 src/ 或 server/",
      );
      continue;
    }

    // 3) 服务端不得依赖前端
    if (from.group.startsWith("server") && SRC_GROUPS.has(to.group)) {
      addError(
        file,
        line,
        "server-no-src",
        ref.spec,
        "server.mjs 与 server/ 不得依赖 src/",
      );
      continue;
    }

    // 4) 服务端领域模块不得反向依赖装配层（防环）
    if (from.group === "server-domain" && to.group === "server-entry") {
      addError(
        file,
        line,
        "server-no-entry-cycle",
        ref.spec,
        "server/*.mjs 是领域模块，不得 import server.mjs（装配层反向依赖会成环）",
      );
      continue;
    }

    // 5) 前端层级全序：只许指向更内层或同层
    if (SRC_GROUPS.has(from.group) && SRC_GROUPS.has(to.group)) {
      if (to.layer > from.layer) {
        addError(
          file,
          line,
          "layer-direction",
          ref.spec,
          `${from.group}(层 ${from.layer}) 不能依赖更外层 ${to.group}(层 ${to.layer})；依赖只能指向更内层`,
        );
      }
    }
  }
}

function walkAllSorted() {
  const files = new Set();
  for (const root of SCAN_ROOTS) {
    for (const file of walk(root)) files.add(file);
  }
  if (existsSync(join(ROOT, "server.mjs"))) files.add("server.mjs");
  return [...files].sort();
}

for (const error of errors) console.error(`[error] ${error}`);

if (errors.length > 0) {
  const summary = [...ruleHits.entries()]
    .map(([id, n]) => `${id}=${n}`)
    .join(" / ");
  console.error(
    `\ncheck-boundaries: FAILED（扫描 ${checked} 个文件，违规 ${errors.length} 条：${summary}）`,
  );
  process.exit(1);
}

console.log(
  `check-boundaries: OK（扫描 ${checked} 个文件，层级 shared<types<services<hooks<components<App；src 根仅 App/main）`,
);
