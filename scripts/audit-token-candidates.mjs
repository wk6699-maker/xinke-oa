import { readFileSync, writeFileSync, globSync } from "node:fs";

function parseRgb(hex) {
  const h = hex.replace("#", "");
  if (h.length === 3) return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
  if (h.length === 6 || h.length === 8) return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  return null;
}
function dist(a, b) {
  return Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2).toFixed(1);
}

const tokens = new Map();
for (const line of readFileSync("src/tokens.css", "utf8").split(/\r?\n/)) {
  const m = line.match(/--ui-[a-z0-9-]+:\s*(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\))/);
  if (!m) continue;
  const name = line.match(/--ui-[a-z0-9-]+/)?.[0];
  const rgb = parseRgb(m[1]);
  if (name && rgb) tokens.set(name, { hex: m[1], rgb });
}

const rows = [];
for (const file of globSync("src/**/*.css")) {
  if (file.endsWith("tokens.css")) continue;
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  const counts = new Map();
  for (const m of text.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
    const rgb = parseRgb(m[0]);
    if (!rgb) continue;
    const key = m[0].toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const [hex, count] of counts) {
    const rgb = parseRgb(hex);
    let best = null;
    for (const [name, tk] of tokens) {
      const d = Number(dist(rgb, tk.rgb));
      if (!best || d < best.d) best = { name, hex: tk.hex, d };
    }
    if (!best || best.d <= 10) continue;
    rows.push({ file: file.replaceAll("\\", "/"), hex, count, token: best.name, tokenHex: best.hex, d: best.d });
  }
}

const repeated = rows.filter((r) => r.count >= 2);
const singles = rows.filter((r) => r.count === 1);
const byFile = new Map();
for (const r of repeated) {
  if (!byFile.has(r.file)) byFile.set(r.file, []);
  byFile.get(r.file).push(r);
}
for (const list of byFile.values()) list.sort((a, b) => b.count - a.count || a.d - b.d);

const total = repeated.reduce((s, r) => s + r.count, 0);
const lines = [
  "# UI 令牌候选清单（按页面，待视觉核对）",
  "",
  "由 `node scripts/audit-token-candidates.mjs` 生成：只列「RGB 距离 > 10」的颜色，按文件分组、按次数排序。",
  "这些颜色已超出「近同色」范围，替换会改变观感；勾掉一条前必须先在该页面对照截图。",
  "",
  "核对方法：打开对应页 → 截图 → 对照「最近令牌」看是否同色同义 → 是则替换并在 `docs/ui-token-map.md` 记一行 → 重跑 `npm run gate`。",
  "",
  `主表：${repeated.length} 条（出现 ≥ 2 次）、累计 ${total} 次，分布在 ${byFile.size} 个 CSS 文件。单次出现的 ${singles.length} 条见文末附录，优先级最低。`,
];
for (const [file, list] of byFile) {
  lines.push("", `## ${file}`, "", "| 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |", "| --- | --- | --- | --- | --- |");
  for (const r of list) lines.push(`| \`${r.hex}\` | ${r.count} | \`${r.token}\` | \`${r.tokenHex}\` | ${r.d} |`);
}
lines.push("", "## 附录：单次出现的颜色", "", "| 文件 | 原色 | 最近令牌 | 距离 |", "| --- | --- | --- | --- |");
for (const r of singles.slice().sort((a, b) => a.file.localeCompare(b.file))) lines.push(`| \`${r.file}\` | \`${r.hex}\` | \`${r.token}\` | ${r.d} |`);
lines.push("");
writeFileSync("docs/ui-token-candidates.md", `${lines.join("\n")}\n`);
console.log(`repeated=${repeated.length} files=${byFile.size} total=${total} singles=${singles.length}`);
writeFileSync("docs/ui-token-candidates.md", `${lines.join("\n")}\n`);
console.log(`candidates=${rows.length} files=${byFile.size} total=${total}`);
