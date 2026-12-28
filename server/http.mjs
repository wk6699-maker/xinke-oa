const send = (res, status, body) => {
  const json = JSON.stringify(body);
  // currentSession() may set a renewal cookie before the route serializes its body.
  // Preserve headers already queued on the response so writeHead() cannot drop it.
  res.writeHead(status, {
    ...res.getHeaders(),
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
  });
  res.end(json);
};

const sendWithHeaders = (res, status, body, headers = {}) => {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    ...res.getHeaders(),
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...headers,
  });
  res.end(json);
};

function sendUnauthorized(res) {
  send(res, 401, { error: "Authentication required" });
}

const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".txt": "text/plain; charset=utf-8",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

function requestPath(req) {
  try {
    return new URL(req.url || "/", `http://${req.headers.host || "localhost"}`)
      .pathname;
  } catch {
    return "/";
  }
}

// 取请求头里最后一个值。反向代理是当前唯一入口，x-real-ip 由代理用对端地址
// 覆盖写入，客户端影响不了；x-forwarded-for 是追加语义，最左项来自客户端、
// 可任意伪造，只有最右项是最近一跳代理写入的。Node 会把重复的同名请求头合并
// 成逗号分隔的单个字符串，所以即使是单值头也要按逗号取末项才安全。
function lastHeaderValue(value) {
  const text = Array.isArray(value) ? value.join(",") : value;
  if (!text) return "";
  const parts = String(text)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "";
}

// 客户端地址，按「单值真实 IP 头 → 转发链头最右项 → 套接字远端地址」取值。
// 调用方拿到的始终是字符串，不会返回 undefined/null。
function clientAddress(req) {
  return (
    lastHeaderValue(req.headers?.["x-real-ip"]) ||
    lastHeaderValue(req.headers?.["x-forwarded-for"]) ||
    req.socket?.remoteAddress ||
    "unknown"
  );
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolveBody, reject) => {
    const declaredLength = Number(req.headers["content-length"] || 0);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      reject(new Error("PAYLOAD_TOO_LARGE"));
      return;
    }
    let raw = "";
    // 按块累积：旧实现每来一块都 `raw += chunk` 再 `Buffer.byteLength(raw)` 重算
    // 整串字节数，块多时是 O(n²)。这里只把字节数逐块累加，最后一次性拼接。
    const chunks = [];
    let receivedBytes = 0;
    let rejected = false;
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      if (rejected) return;
      chunks.push(chunk);
      receivedBytes += Buffer.byteLength(chunk);
      if (receivedBytes > maxBytes) {
        rejected = true;
        reject(new Error("PAYLOAD_TOO_LARGE"));
      }
    });
    req.on("end", () => {
      if (rejected) return;
      try {
        raw = chunks.length === 1 ? chunks[0] : chunks.join("");
        resolveBody(JSON.parse(raw || "{}"));
      } catch {
        reject(new Error("INVALID_JSON"));
      }
    });
    req.on("error", reject);
  });
}

export {
  send,
  sendWithHeaders,
  sendUnauthorized,
  contentTypes,
  requestPath,
  readJsonBody,
  clientAddress,
};
