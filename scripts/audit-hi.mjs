import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const src = join(root, "src");
const quiet = process.argv.includes("--quiet");

function walk(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      walk(full, files);
    } else files.push(full);
  }
  return files;
}

const rel = (file) => relative(root, file).replaceAll("\\", "/");

// 1) ESLint：全量 JSON，统计 error/warning 与按规则、按目录的分布。
const eslintJson = execFileSync(
  process.execPath,
  [join(root, "node_modules/eslint/bin/eslint.js"), ".", "--format", "json"],
  { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
);
const lint = JSON.parse(eslintJson);
const lintTotals = { errors: 0, warnings: 0, files: 0, rules: {}, dirs: {} };
for (const file of lint) {
  lintTotals.files += 1;
  const dir = rel(file.filePath).split("/").slice(0, 2).join("/");
  lintTotals.dirs[dir] ??= { errors: 0, warnings: 0 };
  for (const message of file.messages) {
    const bucket = message.severity === 2 ? "errors" : "warnings";
    lintTotals[bucket] += 1;
    lintTotals.dirs[dir][bucket] += 1;
    lintTotals.rules[message.ruleId ?? "(fatal)"] = (lintTotals.rules[message.ruleId ?? "(fatal)"] ?? 0) + 1;
  }
}

// 2) 文档覆盖：组件/服务/钩子的文件头文档与 JSDoc 比例；模块目录是否有 README。
const codeFiles = walk(src).filter((f) => /\.(ts|tsx)$/.test(f) && !/\.(spec|test)\.(ts|tsx)$/.test(f));
const docStats = { files: codeFiles.length, headerDocs: 0, jsdocFiles: 0, missing: [] };
for (const file of codeFiles) {
  const text = readFileSync(file, "utf8");
  const head = text.split("\n").slice(0, 12).join("\n");
  const hasHeader = /^\s*(\/\*\*|\/\/)/m.test(head);
  const hasJsDoc = /\/\*\*[\s\S]{20,}?\*\//.test(text);
  if (hasHeader) docStats.headerDocs += 1;
  if (hasJsDoc) docStats.jsdocFiles += 1;
  if (!hasHeader) docStats.missing.push(rel(file));
}
const moduleDirs = ["components", "components/ui", "services", "hooks", "types"].map((name) => join(src, name));
docStats.moduleDocs = moduleDirs.map((dir) => ({
  dir: rel(dir),
  hasDoc: walk(dir).some((file) => /README|\.md$/i.test(file) || rel(file) === `${rel(dir)}/index.ts`),
}));

// 3) 测试登记：tests/unit 与 tests/e2e 下每个用例是否被 docs/ 下任一 md 引用（提到完整相对路径）。
// 两个目录都要查。此前只查 tests/unit，导致 e2e 新增文件漏登记永远不会被门禁发现，
// 而 docs/tests-registry.md 开头承诺的是「test:unit 与 test:e2e 的全部用例都登记在此」（t30 F-02）。
const testDirs = ["tests/unit", "tests/e2e"].map((name) => join(root, name));
const testFilesByDir = testDirs.map((dir) => ({
  dir: rel(dir),
  files: walk(dir).filter((f) => /\.(spec|test)\.(ts|tsx)$/.test(f)),
}));
const tests = testFilesByDir.flatMap((entry) => entry.files);
const docs = walk(join(root, "docs")).filter((f) => f.endsWith(".md"));
const docsText = docs.map((file) => readFileSync(file, "utf8")).join("\n");
const unregistered = tests.filter((file) => !docsText.includes(relative(root, file).replaceAll("\\", "/")));
const unregisteredSet = new Set(unregistered);
const unregisteredTests = {
  total: tests.length,
  unregistered: unregistered.length,
  names: unregistered.map(rel),
  byDir: testFilesByDir.map((entry) => ({
    dir: entry.dir,
    total: entry.files.length,
    unregistered: entry.files.filter((file) => unregisteredSet.has(file)).length,
  })),
};

// 4) UI 样式：硬编码颜色/间距/字号/尺寸（排除设计令牌与覆盖层）。
const OFF = new Set([
  "src/tokens.css",
  "src/styles.css",
  "src/ui-ux-overrides.css",
  "src/dashboard-overrides.css",
  "src/mobile-overrides.css",
  "src/record-attachments.css",
]);
const cssFiles = walk(src).filter((f) => f.endsWith(".css"));
const ui = { files: cssFiles.length, hex: 0, pxSpacing: 0, pxFont: 0, pxSizes: 0, violations: 0 };
for (const file of cssFiles) {
  if (OFF.has(rel(file))) continue;
  const text = readFileSync(file, "utf8");
  ui.hex += (text.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).length;
  ui.pxSpacing += (text.match(/\b(padding|margin|gap)\s*:\s*[^;{]*\d+px/g) ?? []).length;
  ui.pxFont += (text.match(/\bfont-size\s*:\s*[^;{]*\d+px/g) ?? []).length;
  ui.pxSizes += (text.match(/\b(width|height|min-width|max-width|min-height|max-height)\s*:\s*[^;{]*\d+px/g) ?? []).length;
}
try {
  execFileSync(process.execPath, [join(root, "scripts/check-ui.mjs")], { cwd: root, encoding: "utf8" });
} catch {
  ui.violations = 1;
}

// 5) 规模红线：超过 1200 行的文件（App.tsx 目标 3000 单列）。
const longFiles = walk(src)
  .filter((f) => /\.(ts|tsx|mjs)$/.test(f))
  .map((file) => ({ file: rel(file), lines: readFileSync(file, "utf8").split("\n").length }))
  .filter((row) => row.lines > 1200)
  .sort((a, b) => b.lines - a.lines);

const report = {
  generatedAt: new Date().toISOString(),
  lint: lintTotals,
  docs: { ...docStats, missing: docStats.missing.slice(0, 40) },
  tests: unregisteredTests,
  ui,
  longFiles,
};

const summary = [
  `# 审计报告（${report.generatedAt}）`,
  "",
  `## ESLint`,
  `- 扫描文件 ${lintTotals.files}，error ${lintTotals.errors}，warning ${lintTotals.warnings}`,
  `- 目录分布：${Object.entries(lintTotals.dirs).map(([dir, v]) => `${dir} (e${v.errors}/w${v.warnings})`).join("；")}`,
  `- 规则分布：${Object.entries(lintTotals.rules).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([rule, count]) => `${rule} ${count}`).join("；")}`,
  "",
  `## 文档覆盖`,
  `- 代码文件 ${docStats.files}，有文件头文档 ${docStats.headerDocs}，有 JSDoc ${docStats.jsdocFiles}`,
  `- 模块目录文档：${docStats.moduleDocs.map((m) => `${m.dir} ${m.hasDoc ? "有" : "无"}`).join("；")}`,
  `- 缺文件头文档（前 40）：${docStats.missing.slice(0, 40).join("，") || "无"}`,
  "",
  `## 测试登记`,
  `- 测试用例 ${unregisteredTests.total}（${unregisteredTests.byDir.map((d) => `${d.dir} ${d.total}`).join(" / ")}），未被 docs 引用 ${unregisteredTests.unregistered}`,
  ...(unregisteredTests.unregistered
    ? [`- 未登记：${unregisteredTests.names.join("，")}`]
    : []),
  "",
  `## UI 样式`,
  `- CSS 文件 ${ui.files}，硬编码颜色 ${ui.hex}，间距 px ${ui.pxSpacing}，字号 px ${ui.pxFont}，尺寸 px ${ui.pxSizes}，check-ui ${ui.violations ? "未通过" : "通过"}`,
  "",
  `## 规模红线`,
  `- 超 1200 行：${longFiles.map((row) => `${row.file} ${row.lines}`).join("，") || "无"}`,
].join("\n");

if (quiet) console.log(JSON.stringify(report, null, 2));
else console.log(summary);
