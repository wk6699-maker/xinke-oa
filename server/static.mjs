import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { distDir as defaultDistDir } from "./config.mjs";
import { contentTypes, requestPath, send } from "./http.mjs";

// 静态文件的字节内容按绝对路径缓存：mtime 与 size 都没变就直接复用，避免每个
// 请求都 readFileSync（index.html 是 no-cache，每次进页面都会读）。构建产物更新后
// mtime/size 变化会重读；缓存上限用 Map 的插入顺序淘汰最旧的条目，防止无界增长。
const fileCache = new Map();
const FILE_CACHE_LIMIT = 200;

function readStaticFile(path) {
  const info = statSync(path);
  const cached = fileCache.get(path);
  if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
    // 刷新最近使用顺序。
    fileCache.delete(path);
    fileCache.set(path, cached);
    return cached.body;
  }
  const body = readFileSync(path);
  fileCache.delete(path);
  fileCache.set(path, { mtimeMs: info.mtimeMs, size: info.size, body });
  if (fileCache.size > FILE_CACHE_LIMIT) {
    const oldest = fileCache.keys().next().value;
    if (oldest !== undefined) fileCache.delete(oldest);
  }
  return body;
}

// 静态文件服务的五条判定顺序（票 09，2026-12-29 补第 5 条）：
//
//   1. 路径落在 dist 之外        → 404（路径穿越，一个字节都不读）
//   2. 扩展名是 .map             → 404（sourcemap 绝不外发，存在与否都一样）
//   3. assets/ 下的文件但不存在  → 404（构建产物缺失就是缺失，不该伪装成 200）
//   4. /api 或 /api/ 开头的未知路由 → 404 JSON（未匹配的接口路径不该伪装成前端页面）
//   5. 其余路径但不存在          → fallback 到 index.html 返回 200
//
// 第 5 条是 SPA 的命脉：前端路由（/dashboard、/orders/123）在服务端没有对应文件，
// 刷新页面时必须拿到 index.html 由前端路由接管，砍掉它整站刷新就白屏。
// 第 2、3、4 条只挡「构建产物与接口」这一层，不碰前端路由。
//
// 为什么第 4 条（/api 前缀）必须单列：router 未匹配的路径会落到这里，若走第 5 条，
// 请求不存在的接口（例如已下线的 /api/funds/history）会拿到 200 的 index.html ——
// 前端拿不到 error 字段，测试也拿不到 404，还把 SPA 兜底变成了「任何路径都 200」。
// 排除 /api 前缀即可：SPA 前端路由从不以 /api 开头，刷新行为不受影响。
//
// 为什么 .map 要单列一条、不能只靠第 3 条：.map 一旦被构建产出，它就是 assets/
// 下**真实存在**的文件，第 3 条根本拦不住它 —— 它会被当作普通静态文件读出来发给
// 任何请求者，压缩前的源码就此公开。所以第 2 条必须排在「文件是否存在」之前。
function serveStatic(req, res, { distDir = defaultDistDir } = {}) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    send(res, 405, { error: "Method not allowed" });
    return;
  }
  const pathname = requestPath(req);
  let relativePath;
  try {
    relativePath = decodeURIComponent(
      pathname === "/" ? "/index.html" : pathname,
    );
  } catch {
    send(res, 400, { error: "Invalid URL" });
    return;
  }
  const filePath = resolve(distDir, `.${relativePath}`);
  const isInsideDist =
    filePath === distDir || filePath.startsWith(`${distDir}${sep}`);

  if (!isInsideDist) {
    send(res, 404, { error: "Not found" });
    return;
  }
  if (extname(filePath).toLowerCase() === ".map") {
    send(res, 404, { error: "Not found" });
    return;
  }

  const isAsset = relativePath.startsWith("/assets/");
  const exists = existsSync(filePath);
  if (!exists && isAsset) {
    send(res, 404, { error: "Not found" });
    return;
  }
  if (!exists && (relativePath === "/api" || relativePath.startsWith("/api/"))) {
    send(res, 404, { error: "Not found" });
    return;
  }

  const target = exists ? filePath : resolve(distDir, "index.html");
  try {
    const body = readStaticFile(target);
    res.writeHead(200, {
      ...res.getHeaders(),
      "content-type":
        contentTypes[extname(target).toLowerCase()] ||
        "application/octet-stream",
      "cache-control":
        extname(target) === ".html"
          ? "no-cache"
          : "public, max-age=31536000, immutable",
    });
    if (req.method === "HEAD") res.end();
    else res.end(body);
  } catch {
    // index.html 本身不存在（还没构建过）：没什么可发的，仍然是 404。
    send(res, 404, { error: "Not found" });
  }
}

export { serveStatic };
