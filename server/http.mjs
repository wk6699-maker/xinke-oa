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

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolveBody, reject) => {
    const declaredLength = Number(req.headers["content-length"] || 0);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      reject(new Error("PAYLOAD_TOO_LARGE"));
      return;
    }
    let raw = "";
    let rejected = false;
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      if (rejected) return;
      raw += chunk;
      if (Buffer.byteLength(raw) > maxBytes) {
        rejected = true;
        reject(new Error("PAYLOAD_TOO_LARGE"));
      }
    });
    req.on("end", () => {
      if (rejected) return;
      try {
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
};
