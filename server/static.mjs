import { existsSync, readFileSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { distDir } from "./config.mjs";
import { contentTypes, requestPath, send } from "./http.mjs";

function serveStatic(req, res) {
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
  let filePath = resolve(distDir, `.${relativePath}`);
  const isInsideDist =
    filePath === distDir || filePath.startsWith(`${distDir}${sep}`);
  if (!isInsideDist || !existsSync(filePath))
    filePath = resolve(distDir, "index.html");
  try {
    const body = readFileSync(filePath);
    res.writeHead(200, {
      ...res.getHeaders(),
      "content-type":
        contentTypes[extname(filePath).toLowerCase()] ||
        "application/octet-stream",
      "cache-control":
        extname(filePath) === ".html"
          ? "no-cache"
          : "public, max-age=31536000, immutable",
    });
    if (req.method === "HEAD") res.end();
    else res.end(body);
  } catch {
    send(res, 404, { error: "Not found" });
  }
}

export { serveStatic };
