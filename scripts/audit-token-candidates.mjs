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
    if (best && best.d > 6 && count >= 2) rows.push({ file: file.replaceAll("\\", "/"), hex, count, token: best.name, tokenHex: best.hex, d: best.d });
  }
}
rows.sort((a, b) => b.count - a.count || a.d - b.d);

const lines = [
  "# UI 令牌候选清单（待视觉核对）",
  "",
  "由 `node scripts/audit-hi.mjs` 同口径扫描生成：只列「RGB 距离 > 6 且出现 ≥ 2 次」的颜色。",
  "距离 ≤ 10 的（如 7.1、6.4）肉眼几乎不可辨，核对后可优先合入；距离 > 10 的通常是独立语义色或深浅层级，不要合并。",
  "",
  "| 文件 | 原色 | 次数 | 最近令牌 | 令牌值 | 距离 |",
  "| --- | --- | --- | --- | --- | --- |",
];
for (const r of rows) lines.push(`| \`${r.file}\` | \`${r.hex}\` | ${r.count} | \`${r.token}\` | \`${r.tokenHex}\` | ${r.d} |`);
lines.push("", `共 ${rows.length} 条。替换前请在页面上对照截图；合入后更新 \`docs/ui-token-map.md\` 与 \`docs/current-state.md\`。`);
writeFileSync("docs/ui-token-candidates.md", `${lines.join("\n")}\n`);
console.log(`candidates=${rows.length}`);
