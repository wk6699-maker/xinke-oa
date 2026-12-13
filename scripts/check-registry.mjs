// 测试登记检查：`tests/` 下每个用例文件都必须在 `docs/` 的某个 md 里被提到完整相对路径。
//
// 为什么单列成脚本而不是并进 `audit:hi`：`audit:hi` 要跑一遍全量 ESLint 取 JSON（约 3 秒），
// 而 `gate` 里已经跑过 ESLint 了，把它整个接进 gate 等于重复跑一遍。这里只做登记比对，
// 读几十个文件，耗时在百毫秒级，可以放心挂进 gate。
//
// 判定口径与 `audit:hi` 的第 3 项完全一致（两边都调用本文件导出的 findUnregistered），
// 差别只在退出码：这里发现未登记就 exit 1，`audit:hi` 默认只报告、加 --strict 才 exit 1。
//
// 用法：
//   node scripts/check-registry.mjs          有未登记 → exit 1
//   node scripts/check-registry.mjs --list   额外列出全部已登记的用例

import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

/** 测试用例目录，递归计入子目录（`tests/unit/telemetry/`）与非 `.spec` 命名（`*.test.ts`）。 */
export const TEST_DIRS = ["tests/unit", "tests/e2e"];

/** 递归收集目录下的文件，跳过 node_modules 与 dist。 */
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

/** 登记表的计数行，形如「单元：217 个文件；E2E：43 个文件。」 */
const COUNT_LINE =
  /单元：(\d+) 个文件；E2E：(\d+) 个文件。/;

/**
 * 从登记表正文里取计数行。
 *
 * 取不到返回 null —— 计数行被删或被改写都算失败，因为它就是本检查要比对的对象。
 */
export function parseRegistryCounts(text) {
  const match = text.match(COUNT_LINE);
  return match ? { unit: Number(match[1]), e2e: Number(match[2]) } : null;
}

/**
 * 比对登记表的计数行与实测文件数，返回差异描述（空数组表示一致）。
 *
 * 计数行是读者判断「要不要再翻一遍列表」的依据，写错会让人少看一眼；而它偏偏是手工维护的，
 * 加一个用例文件就会漂。把比对放进 gate，漂的那一步就直接暴露，不必等谁下次读到才发现。
 */
export function compareRegistryCounts(parsed, byDir) {
  if (!parsed) {
    return ["docs/tests-registry.md 缺少「单元：N 个文件；E2E：M 个文件。」计数行"];
  }
  const actualUnit = byDir.find((entry) => entry.dir === "tests/unit")?.total;
  const actualE2e = byDir.find((entry) => entry.dir === "tests/e2e")?.total;
  const diffs = [];
  if (parsed.unit !== actualUnit) diffs.push(`计数行写单元 ${parsed.unit} 个，实际 ${actualUnit} 个`);
  if (parsed.e2e !== actualE2e) diffs.push(`计数行写 E2E ${parsed.e2e} 个，实际 ${actualE2e} 个`);
  return diffs;
}

/**
 * 按目录收集用例文件，并逐个判断是否被 `docs/` 引用。
 *
 * 引用判定是**字符串包含**：`docs/` 下所有 md 拼成一个大字符串，看它是否包含该文件的
 * 完整相对路径。所以登记时必须写完整路径（`tests/e2e/foo.spec.ts`），只写文件名不行。
 * 计数行另有比对（`compareRegistryCounts`）：被引用的文件数对了，计数行写的数也可能错，
 * 两者是两件事，各自都要过。
 */
export function findUnregistered() {
  const byDir = TEST_DIRS.map((name) => {
    const dir = join(root, name);
    return { dir: name, files: walk(dir).filter((f) => /\.(spec|test)\.(ts|tsx)$/.test(f)) };
  });
  const docsText = walk(join(root, "docs"))
    .filter((f) => f.endsWith(".md"))
    .map((file) => readFileSync(file, "utf8"))
    .join("\n");
  const unregisteredSet = new Set(
    byDir.flatMap((entry) => entry.files).filter((file) => !docsText.includes(rel(file))),
  );
  return {
    total: byDir.reduce((sum, entry) => sum + entry.files.length, 0),
    byDir: byDir.map((entry) => ({
      dir: entry.dir,
      total: entry.files.length,
      files: entry.files.map(rel),
      unregistered: entry.files.filter((file) => unregisteredSet.has(file)).map(rel),
    })),
    unregistered: [...unregisteredSet].map(rel).sort(),
  };
}

// 作为脚本直接运行时才判定与退出；被 `audit:hi` import 时只提供函数。
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = findUnregistered();
  const counts = result.byDir.map((d) => `${d.dir} ${d.total}`).join(" / ");
  const registryText = readFileSync(join(root, "docs/tests-registry.md"), "utf8");
  const countDiffs = compareRegistryCounts(parseRegistryCounts(registryText), result.byDir);
  if (process.argv.includes("--list")) {
    for (const dir of result.byDir) for (const file of dir.files) console.log(file);
  }
  if (result.unregistered.length === 0 && countDiffs.length === 0) {
    console.log(`check-registry: OK（${result.total} 个用例：${counts}，全部已登记，计数行一致）`);
  } else {
    console.error(
      `check-registry: 失败（${result.total} 个用例：${counts}，${result.unregistered.length} 个未登记，${countDiffs.length} 处计数不符）`,
    );
    for (const file of result.unregistered) console.error(`  未登记：${file}`);
    for (const diff of countDiffs) console.error(`  计数不符：${diff}`);
    console.error(
      "\n新增用例必须在 docs/tests-registry.md 加一行（写完整相对路径），并把文件头计数行改成实测数，否则门禁不会通过。",
    );
    process.exit(1);
  }
}
