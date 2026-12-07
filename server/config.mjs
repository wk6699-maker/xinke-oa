import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

function loadDotEnv() {
  const envPath = resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (
      !match ||
      match[1].startsWith("#") ||
      process.env[match[1]] !== undefined
    )
      continue;
    process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
  }
}

loadDotEnv();
const port = Number(process.env.API_PORT || 8788);
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const distDir = resolve(projectRoot, "dist");
const uploadsDir = resolve(process.env.UPLOADS_PATH || "./uploads");
const maxUploadBodyBytes = 140 * 1024 * 1024;
const maxUploadFileBytes = 100 * 1024 * 1024;
mkdirSync(uploadsDir, { recursive: true });
const databaseUrl = process.env.DATABASE_URL || process.env.MYSQL_URL;
const databaseName = process.env.MYSQL_DATABASE || "xinke_oa";
const storagePreference = String(
  process.env.STORAGE_MODE || "sqlite",
).toLowerCase();

function getDatabaseConfig() {
  if (databaseUrl) {
    const url = new URL(databaseUrl);
    return {
      host: url.hostname || "127.0.0.1",
      port: Number(url.port || 3306),
      user: decodeURIComponent(url.username || "root"),
      password: decodeURIComponent(url.password || ""),
      database:
        decodeURIComponent(url.pathname.replace(/^\//, "")) || databaseName,
    };
  }
  return {
    host: process.env.MYSQL_HOST || "127.0.0.1",
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || "root",
    password: process.env.MYSQL_PASSWORD || "",
    database: databaseName,
  };
}

const dbConfig = getDatabaseConfig();
const sqlitePath = resolve(
  projectRoot,
  process.env.SQLITE_PATH || "./data/xinke-email.sqlite",
);
const allowSqliteFallback =
  String(process.env.LOCAL_SQLITE_FALLBACK || "true").toLowerCase() !== "false";
const smtpConfig = {
  host: process.env.SMTP_HOST || "",
  port: Number(process.env.SMTP_PORT || 465),
  secure: String(process.env.SMTP_SECURE || "true").toLowerCase() !== "false",
  user: process.env.SMTP_USER || "",
  password: process.env.SMTP_PASSWORD || "",
  from: process.env.SMTP_FROM || process.env.SMTP_USER || "",
};
const STATE_MAX_BYTES = 5 * 1024 * 1024;

export {
  port,
  projectRoot,
  distDir,
  uploadsDir,
  maxUploadBodyBytes,
  maxUploadFileBytes,
  dbConfig,
  sqlitePath,
  allowSqliteFallback,
  storagePreference,
  smtpConfig,
  STATE_MAX_BYTES,
};
