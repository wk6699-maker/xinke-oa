import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const srcRoot = join(root, "src");
const uiDir = join(srcRoot, "components", "ui");

const OFF_LIMITS = new Set([
  "src/styles.css",
  "src/tokens.css",
  "src/ui-ux-overrides.css",
  "src/dashboard-overrides.css",
  "src/mobile-overrides.css",
  "src/record-attachments.css",
]);

const BUTTON_CLASSES = ["primary-btn", "secondary-btn", "text-btn", "icon-btn"];

const violations = [];
// 工具条「清除筛选」守卫：所有板块都必须走 ui/ToolbarClear；存量已全部迁移，名单保持为空。
const PENDING_TOOLBAR_MIGRATIONS = new Set([]);
// 页面内 <h1> 的例外：登录页与仪表盘的展示性大标题、打印文档模板里的标题，都不属于「工作台列表页标题」。
const H1_EXEMPT = new Set([
  "src/App.tsx",
  "src/components/OverviewPage.tsx",
  "src/services/dispatchPrint.ts",
  "src/services/payrollPayslip.ts",
]);
const report = (file, line, message) =>
  violations.push(`${relative(root, file)}:${line}: ${message}`);

function walk(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else files.push(full);
  }
  return files;
}

for (const file of walk(srcRoot)) {
  const rel = relative(root, file).replaceAll("\\", "/");
  const ext = file.slice(file.lastIndexOf(".")).toLowerCase();
  if (ext === ".css") {
    const text = readFileSync(file, "utf8");
    // 把每条 CSS 规则拆开，避免整份单行压缩文件误报整行。
    const rules = text.split("}");
    const isAllowed = OFF_LIMITS.has(rel);
    rules.forEach((rule) => {
      if (!rule.includes("{")) return;
      if (rule.includes(".ledger-")) {
        report(file, 0, `禁用的自造列表类 .ledger-*，请改用公共 .records-table / .record-grid：${rule.slice(0, 120)}`);
      }
      if (!isAllowed && /\.btn(?:[^{,.#]|$)/.test(rule) && !BUTTON_CLASSES.some((name) => rule.includes(`.${name}`))) {
        report(file, 0, `未定义的 .btn 类，请改用 ${BUTTON_CLASSES.map((name) => `.${name}`).join(" / ")}：${rule.slice(0, 120)}`);
      }
      // 组件 CSS 自造按钮外观定义（例如 .xxx-btn 上直接写背景/边框）在此无法可靠区分布局微调，交由评审把关。
    });
  }
  if (ext !== ".tsx" && ext !== ".ts") continue;
  const lines = readFileSync(file, "utf8").split("\n");
  lines.forEach((line, index) => {
    // 只检查 className 属性所在片段，避免把 type="button" 等字符串当成类名。
    const classNameAt = line.indexOf("className");
    if (classNameAt >= 0) {
      const attributeTail = line.slice(classNameAt);
      const literals = attributeTail.match(/"[^"]*"|'[^']*'|`[^`]*`/g) ?? [];
      for (const literal of literals) {
        const tokens = literal.slice(1, -1).split(/\s+/);
        const bad = tokens.find((token) => /^(btn|btn--?[^ ]*)$/.test(token));
        if (bad) {
          report(file, index + 1, `类名 "${bad}" 不是公共按钮白名单（${BUTTON_CLASSES.join(", ")}）`);
        }
      }
    }
    if (/<h1[\s>/]/.test(line) && !H1_EXEMPT.has(rel)) {
      report(file, index + 1, "页面内不要写 <h1>：页面标题由顶栏渲染，板块名请在 .page-toolbar 内用 <h3>");
    }
    if (/page-header|page-subtitle|page-error/.test(line)) {
      report(file, index + 1, "禁用 .page-header / .page-subtitle / .page-error（均无样式定义）；板块名请在 .page-toolbar 内用 <h3>");
    }
    if (line.includes("清除筛选</button>") && !PENDING_TOOLBAR_MIGRATIONS.has(rel)) {
      report(file, index + 1, "清除筛选请改用公共组件 ui/ToolbarClear，不要自造文字按钮");
    }
    if (line.includes(".ledger-")) {
      report(file, index + 1, "禁用的自造列表类 .ledger-*，请改用公共 .records-table / .record-grid");
    }
  });
}

const tokens = readFileSync(join(srcRoot, "tokens.css"), "utf8");
const REQUIRED = ["--ui-bg", "--ui-surface", "--ui-ink", "--ui-brand", "--ui-danger", "--ui-border", "--ui-font-family", "--ui-space-2", "--ui-radius-md", "--ui-shadow-sm"];
for (const token of REQUIRED) {
  if (!tokens.includes(`${token}:`)) report(join(srcRoot, "tokens.css"), 0, `缺少设计令牌 ${token}`);
}

const index = readFileSync(join(uiDir, "index.ts"), "utf8");
for (const symbol of ["DataTable", "Pagination", "EmptyState", "PageToolbar", "PageSearch"]) {
  if (!index.includes(`export`) || !index.includes(symbol)) report(join(uiDir, "index.ts"), 0, `组件 ${symbol} 未从 ui/index.ts 导出`);
}

if (violations.length) {
  console.error(`check-ui: ${violations.length} 处违规`);
  for (const violation of violations) console.error(`  - ${violation}`);
  process.exit(1);
}
console.log("check-ui: 通过（令牌、公共组件、列表类、按钮白名单）");
