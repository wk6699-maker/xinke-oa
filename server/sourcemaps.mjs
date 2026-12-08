import { readFileSync } from "node:fs";
import { SourceMap } from "node:module";
import { join } from "node:path";

/**
 * 把压缩后的栈帧还原回源码位置。
 *
 * 为什么不用 `@jridgewell/trace-mapping`：它在依赖树里只是 devDeps 的传递依赖，
 * 而生产部署脚本（`scripts/deploy-production.ps1:107-113`）只拷文件、不跑
 * `npm install`。任何新增 dependencies 都要人工往生产机补包，能不加就不加。
 * Node 22 内置的 `node:module` 已经带 `SourceMap`，够用。
 *
 * 设计上的一条硬规矩：**还原失败的帧必须原样保留并标注，一帧都不能丢**。
 * 前端报错时最有价值的往往正是还原不了的那几帧 —— 它们通常指向 `<anonymous>`、
 * 第三方 chunk 或动态求值的代码。把帧吞掉，等于把线索删掉。
 */

/** 标注用的固定短语，测试与人工排查都按它检索。 */
const UNAVAILABLE = "未能还原";

/**
 * 栈帧：`    at fn (url:line:col)` / `    at url:line:col`。
 * 函数名段是可选的，URL 里可能自带 `:`（协议、端口），所以行列从右往左锚定。
 */
const FRAME_PATTERN = /^(\s*at\s+)(?:(.+?)\s+\()?(.+?):(\d+):(\d+)\)?(\s*)$/;

/**
 * buildId 会被拼进文件路径，而它可能来自前端上报（不可信输入）。
 * 只放行「字母数字开头、其后字母数字与 `._-`」，`..` 与路径分隔符一律挡掉。
 */
const SAFE_BUILD_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function defaultReadFile(path) {
  return readFileSync(path, "utf8");
}

/**
 * 从帧里的 URL 取 sourcemap 的文件名：`https://h/assets/index-abc.js?v=1` →
 * `index-abc.js.map`。带 query / hash 的一并剥掉 —— 浏览器上报的栈里常见 `?v=`
 * 缓存参数，按原样拼路径会读不到文件。
 */
function mapFileNameFor(url) {
  const withoutQuery = url.split("?")[0].split("#")[0];
  const base = withoutQuery.split(/[\\/]/).pop();
  if (!base) return null;
  return `${base}.map`;
}

/**
 * sourcemap 的 `sources` 是相对 js 所在目录写的（vite 产出形如 `../src/App.tsx`），
 * 对人来说没有意义。去掉前导的 `../` 段，留下仓库内相对路径。
 */
function displaySource(originalSource) {
  return String(originalSource).replace(/^(?:\.\.\/)+/, "");
}

/**
 * 还原不了时怎么标：`at` 开头的帧补一句「未能还原」，其余行（异常消息、空行）
 * 原样留着。补标注而不是删帧 —— 见文件头的说明。
 */
function markUnavailable(line) {
  return line.trimStart().startsWith("at ") ? `${line} [${UNAVAILABLE}]` : line;
}

/**
 * @param {{ sourcemapRoot: string, readFile?: (path: string) => string }} options
 *   sourcemapRoot：归档根目录（`var/sourcemaps`），其下按 buildId 分目录；
 *   readFile 可注入，测试用内存实现替代磁盘。
 * @returns {{ unmapStack: (stack: string, buildId: string) => string }}
 */
export function createStackUnmapper(options) {
  const { sourcemapRoot, readFile = defaultReadFile } = options ?? {};
  if (!sourcemapRoot) throw new Error("createStackUnmapper: 缺少 sourcemapRoot");

  /**
   * 同一个 js 的 sourcemap 在一次上报里会被反复用到（一个栈常常十几帧落在同一个
   * chunk），读一次就够。解析失败也缓存 `null`，避免坏文件被反复解析。
   */
  const cache = new Map();

  function loadMap(buildId, fileName) {
    const path = join(sourcemapRoot, buildId, fileName);
    if (cache.has(path)) return cache.get(path);

    let parsed;
    try {
      parsed = new SourceMap(JSON.parse(readFile(path)));
    } catch {
      // 目录不存在、JSON 坏、文件缺失 —— 都归为该帧还原不了，不往上抛。
      parsed = null;
    }
    cache.set(path, parsed);
    return parsed;
  }

  function unmapFrame(line, buildId) {    const match = FRAME_PATTERN.exec(line);
    if (!match) {
      // `at Array.map (<anonymous>)` 这类没有行列的帧：原样保留并标注。
      return markUnavailable(line);
    }

    const [, prefix, fnName, url, lineText, columnText, tail] = match;
    const generatedLine = Number(lineText);
    const generatedColumn = Number(columnText);
    const fileName = mapFileNameFor(url);
    if (
      !fileName ||
      !Number.isSafeInteger(generatedLine) ||
      !Number.isSafeInteger(generatedColumn)
    ) {
      return `${line} [${UNAVAILABLE}]`;
    }

    const sourceMap = loadMap(buildId, fileName);
    if (!sourceMap) return `${line} [${UNAVAILABLE}]`;

    let entry;
    try {
      // SourceMap 的行列都是 0-based；栈里是 1-based，进来先减一。
      entry = sourceMap.findEntry(generatedLine - 1, generatedColumn - 1);
    } catch {
      return `${line} [${UNAVAILABLE}]`;
    }

    // `findEntry` 找不到时会返回 `{}` —— 一个真值对象，但 originalSource 是
    // undefined。任何 `if (entry)` 的写法都会把它当成功，然后在拼字符串时输出
    // `undefined:NaN:NaN`。所以判定只能看 originalSource 在不在。
    if (!entry || !entry.originalSource) return `${line} [${UNAVAILABLE}]`;

    const restored = `${displaySource(entry.originalSource)}:${entry.originalLine + 1}:${
      entry.originalColumn + 1
    }`;
    const frame = `${prefix}${fnName ? `${fnName} (` : ""}${url}:${lineText}:${columnText}${
      fnName ? ")" : ""
    }${tail}`;
    return `${frame} → ${restored}`;
  }

  /**
   * @param {string} stack 浏览器上报的 `error.stack`
   * @param {string} buildId 构建标识，对应 `<sourcemapRoot>/<buildId>/`
   */
  function unmapStack(stack, buildId) {
    if (typeof stack !== "string" || stack === "") return stack;
    // 路径拼接前先挡穿越：buildId 可能直接来自前端上报。挡掉之后仍然逐帧标注
    // 「未能还原」，而不是悄悄返回原文 —— 否则调用方会以为还原过了。
    const safe = typeof buildId === "string" && SAFE_BUILD_ID.test(buildId);
    return stack
      .split("\n")
      .map((line) => (safe ? unmapFrame(line, buildId) : markUnavailable(line)))
      .join("\n");
  }

  return { unmapStack };
}
