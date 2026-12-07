import { readFileSync, writeFileSync } from "node:fs";

// 单页令牌化：把 CSS 里的近似色替换成最近的 --ui-* 令牌，并输出映射表。
// 用法：node scripts/tokenize-page.mjs src/components/FundsAccounts.css --max 5 [--apply] [--report docs/ui-token-map.md]
const args = process.argv.slice(2);
const file = args[0];
const max = Number(args[args.indexOf("--max") + 1] ?? 5);
const apply = args.includes("--apply");
const reportIndex = args.indexOf("--report");
const reportPath = reportIndex >= 0 ? args[reportIndex + 1] : null;

const tokensText = readFileSync("src/tokens.css", "utf8");
const TOKENS = new Map();
for (const match of tokensText.matchAll(/--ui-([a-z0-9-]+):\s*(#[0-9a-fA-F]{3,8});/g)) {
  TOKENS.set(`--ui-${match[1]}`, match[2].toLowerCase());
}

const rgb = (hex) => {
  const clean = hex.replace("#", "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
};
const distance = (a, b) => {
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  return Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2);
};

const text = readFileSync(file, "utf8");
const rows = [];
for (const match of text.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
  const hex = match[0].toLowerCase();
  if (hex.length !== 4 && hex.length !== 7) continue;
  let best = null;
  for (const [token, value] of TOKENS) {
    const d = distance(hex, value);
    if (!best || d < best.d) best = { token, value, d };
  }
  if (best && best.d <= max) rows.push({ hex, ...best, count: 1 });
}
const unique = new Map();
for (const row of rows) {
  const prev = unique.get(row.hex);
  if (prev) prev.count += 1;
  else unique.set(row.hex, row);
}

let next = text;
let replaced = 0;
for (const row of unique.values()) {
  const pattern = new RegExp(`${row.hex}\\b`, "gi");
  next = next.replace(pattern, `var(${row.token})`);
  replaced += row.count;
}
if (apply) writeFileSync(file, next);

const lines = [
  `## ${file}`,
  "",
  `阈值：RGB 距离 ≤ ${max}；本次替换 ${replaced} 处、${unique.size} 种颜色。`,
  "",
  "| 原色 | 令牌 | 令牌值 | 距离 | 次数 |",
  "| --- | --- | --- | --- | --- |",
  ...[...unique.values()].map(
    (row) => `| \`${row.hex}\` | \`${row.token}\` | \`${row.value}\` | ${row.d.toFixed(1)} | ${row.count} |`,
  ),
  "",
];
if (reportPath) {
  let prev = "";
  try {
    prev = readFileSync(reportPath, "utf8");
  } catch {
    prev = "";
  }
  writeFileSync(reportPath, prev ? `${prev.trimEnd()}\n\n${lines.join("\n")}` : lines.join("\n"));
}
console.log(lines.join("\n"));
