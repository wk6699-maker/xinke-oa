import { requestPath, send } from "./http.mjs";
import { serveStatic } from "./static.mjs";
import {
  handleLogin,
  handleLogout,
  handleMe,
  handleChangePassword,
  handleResetPassword,
} from "./handlers/auth.mjs";
import {
  handleUploadRead,
  handleUploadCreate,
  handleUploadDelete,
} from "./handlers/uploads.mjs";
import { handleEmailStatus, handleEmailTest } from "./handlers/email.mjs";
import { handleCompanyInfoPassword } from "./handlers/company-info.mjs";
import { handleDeleteClient } from "./handlers/clients.mjs";
import { handlePayroll } from "./handlers/payroll.mjs";
import { handleCustomerInvoiceSuppliers } from "./handlers/catalog.mjs";
import { handleInventoryRoutes } from "./handlers/inventory-routes.mjs";
import { handleFundsRoutes } from "./handlers/funds-routes.mjs";
import { handleCustomerReceipts } from "./handlers/customer-receipts.mjs";
import { handleCostPayments } from "./handlers/cost-payments.mjs";
import { handleStateGet, handleStateVersionGet } from "./handlers/state.mjs";
import { handleStateModulePut, handleStatePut } from "./handlers/state-write.mjs";
import { handleBorrowingRoutes } from "./handlers/borrowing.mjs";
import { handleTelemetry, handleTelemetryRecent } from "./telemetry.mjs";

const STATE_PATH = "/api/state";
const RESET_PASSWORD_PATTERN = /^\/api\/users\/([^/]+)\/reset-password$/;
const COMPANY_INFO_PASSWORD_PATTERN = /^\/api\/company-info\/([^/]+)\/password$/;
const CLIENT_DELETE_PATTERN = /^\/api\/clients\/([^/]+)\/delete$/;
const STATE_MODULE_PATTERN = /^\/api\/state\/([A-Za-z][A-Za-z0-9_]*)$/;

function matchRoute(route, pathname) {
  if (route.prefix) {
    return pathname.startsWith(route.prefix) ? [pathname] : null;
  }
  if (route.pattern) return pathname.match(route.pattern);
  if (route.paths) return route.paths.includes(pathname) ? [pathname] : null;
  if (route.path) return pathname === route.path ? [pathname] : null;
  return null;
}

function buildRoutes() {
  const pay = (handler) => (req, res, pathname, match, deps) =>
    handler(req, res, deps);
  return [
    { method: "POST", path: "/api/auth/login", handler: pay(handleLogin) },
    { method: "POST", path: "/api/auth/logout", handler: pay(handleLogout) },
    { method: "GET", path: "/api/auth/me", handler: pay(handleMe) },
    { method: "POST", path: "/api/auth/password", handler: pay(handleChangePassword) },
    {
      method: "POST",
      pattern: RESET_PASSWORD_PATTERN,
      handler: (req, res, pathname, match, deps) =>
        handleResetPassword(req, res, decodeURIComponent(match[1]), deps),
    },
    {
      method: "*",
      prefix: "/uploads/",
      handler: (req, res, pathname, match, deps) =>
        handleUploadRead(req, res, pathname, deps),
    },
    {
      method: "POST",
      path: "/api/uploads",
      // handleUploadCreate 只用模块级导入，不需要依赖注入；
      // 这里不再多传 deps，让签名与调用一致（类型检查的 TS2554 即此信号）。
      handler: (req, res) => handleUploadCreate(req, res),
    },
    {
      method: "DELETE",
      prefix: "/api/uploads/",
      handler: (req, res, pathname, match, deps) =>
        handleUploadDelete(req, res, pathname, deps),
    },
    { method: "GET", path: "/api/email/status", handler: pay(handleEmailStatus) },
    { method: "POST", path: "/api/email/test", handler: pay(handleEmailTest) },
    {
      method: "GET",
      pattern: COMPANY_INFO_PASSWORD_PATTERN,
      handler: (req, res, pathname, match, deps) =>
        handleCompanyInfoPassword(req, res, decodeURIComponent(match[1]), deps),
    },
    {
      method: "*",
      pattern: CLIENT_DELETE_PATTERN,
      handler: (req, res, pathname, match, deps) =>
        handleDeleteClient(req, res, decodeURIComponent(match[1]), deps),
    },
    {
      method: "*",
      paths: ["/api/payroll", "/api/payroll/payment", "/api/payroll/commands"],
      handler: (req, res, pathname, match, deps) =>
        handlePayroll(req, res, pathname, deps),
    },
    {
      method: "*",
      path: "/api/customer-invoice-suppliers",
      handler: pay(handleCustomerInvoiceSuppliers),
    },
    {
      method: "*",
      paths: [
        "/api/inventory",
        "/api/inventory/commands",
        "/api/customer-refunds",
        "/api/daily-expense-payment",
      ],
      handler: (req, res, pathname, match, deps) =>
        handleInventoryRoutes(req, res, pathname, deps),
    },
    {
      method: "*",
      paths: [
        "/api/funds/accounts",
        "/api/funds/ledger",
        "/api/funds/transfers",
        "/api/funds/commands",
      ],
      handler: (req, res, pathname, match, deps) =>
        handleFundsRoutes(req, res, pathname, deps),
    },
    {
      method: "*",
      paths: ["/api/borrowing/borrowers", "/api/borrowing/records", "/api/borrowing/options", "/api/borrowing/commands"],
      handler: (req, res, pathname, match, deps) =>
        handleBorrowingRoutes(req, res, pathname, deps),
    },
    {
      method: "POST",
      path: "/api/customer-receipts",
      handler: (req, res, pathname, match, deps) =>
        handleCustomerReceipts(req, res, deps),
    },
    {
      method: "POST",
      path: "/api/cost-payments",
      handler: (req, res, pathname, match, deps) =>
        handleCostPayments(req, res, deps),
    },
    { method: "GET", path: STATE_PATH, handler: pay(handleStateGet) },
    { method: "GET", path: `${STATE_PATH}/version`, handler: pay(handleStateVersionGet) },
    {
      method: "POST",
      path: "/api/telemetry",
      handler: (req, res, pathname, match, deps) => handleTelemetry(req, res, deps),
    },
    {
      method: "GET",
      path: "/api/telemetry/recent",
      handler: (req, res, pathname, match, deps) => handleTelemetryRecent(req, res, deps),
    },
    {
      method: "PUT",
      pattern: STATE_MODULE_PATTERN,
      handler: (req, res, pathname, match, deps) =>
        handleStateModulePut(req, res, match[1], deps),
    },
    { method: "PUT", path: STATE_PATH, handler: pay(handleStatePut) },
  ];
}

function writePreflight(res) {
  res.writeHead(204, {
    "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
    "access-control-allow-headers": "content-type, if-match, authorization",
  });
  res.end();
}

function createRouter(deps) {
  const routes = buildRoutes();
  return function route(req, res) {
    if (req.method === "OPTIONS") {
      writePreflight(res);
      return;
    }
    const pathname = requestPath(req);
    for (const route of routes) {
      if (route.method !== "*" && route.method !== req.method) continue;
      const match = matchRoute(route, pathname);
      if (!match) continue;
      // 必须把 handler 的返回值交出去：`createRequestBoundary` 靠
      // 「返回值是 thenable」来决定是否挂 .catch。丢掉返回值，async handler
      // 的拒绝就没人接，只能等 unhandledRejection —— 那时既没有 reqId，
      // 也丢了 handler 的 stack。同步 handler 返回 undefined，行为不变。
      return route.handler(req, res, pathname, match, deps);
    }
    if (pathname === STATE_PATH) {
      send(res, 405, { error: "Method not allowed" });
      return;
    }
    // 同步函数，返回 undefined，这里的 return 只是与上面保持同一套写法：
    // 哪天 serveStatic 变成 async，拒绝会自动落到 boundary 而不是静默。
    return serveStatic(req, res);
  };
}

export { createRouter };
