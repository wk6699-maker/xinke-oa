import { send, sendUnauthorized, readJsonBody } from "../http.mjs";
import { currentSession } from "../session.mjs";
import { publicPayload } from "../access.mjs";
import { STATE_MAX_BYTES } from "../config.mjs";
import { stateArrayModules } from "../../shared/state-modules.mjs";

// 模块键清单与前端写回共用同一份（票 52）：前端判断「哪些集合能走模块级 PUT」
// 与服务端「允许写哪些模块键」必须是同一个集合，否则会出现前端发了、服务端拒的漂移。
const MODULE_KEYS = new Set(stateArrayModules);

function handleStateModulePut(req, res, moduleKey, deps) {
  const { readState, writeState, normalizeIncomingPayload } = deps;
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  if (!MODULE_KEYS.has(moduleKey)) {
    send(res, 404, { error: "Unsupported module" });
    return;
  }
  readJsonBody(req, STATE_MAX_BYTES)
    .then(async (body) => {
      try {
        const expectedVersion = Number(
          String(req.headers["if-match"] || "").replace(/^"|"$/g, ""),
        );
        if (!Number.isInteger(expectedVersion) || !Array.isArray(body.items)) {
          send(res, 400, { error: "Invalid module payload" });
          return;
        }
        const current = await readState();
        if (current.version !== expectedVersion) {
          send(res, 409, {
            error: "State conflict",
            ...current,
            payload: publicPayload(current.payload, session.userId),
          });
          return;
        }
        const nextPayload = { ...current.payload, [moduleKey]: body.items };
        const normalized = normalizeIncomingPayload(
          current.payload,
          nextPayload,
          session.userId,
        );
        const saved = await writeState(expectedVersion, normalized);
        if (!saved) {
          send(res, 409, { error: "State conflict" });
          return;
        }
        send(res, 200, {
          version: saved.version,
          updatedAt: saved.updatedAt,
          module: moduleKey,
          items: publicPayload(saved.payload, session.userId)[moduleKey],
        });
      } catch (error) {
        send(res, error?.message === "FORBIDDEN" ? 403 : error.status || 400, {
          error: error?.message || "Invalid module payload",
        });
      }
    })
    .catch(() => send(res, 400, { error: "Invalid JSON" }));
}

function handleStatePut(req, res, deps) {
  const { readState, writeState, normalizeIncomingPayload } = deps;
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  readJsonBody(req, STATE_MAX_BYTES)
    .then((body) => {
      (async () => {
        try {
          // Accept both the application's numeric header and the quoted ETag form
          // produced by standards-compliant HTTP clients.
          const expectedVersion = Number(
            String(req.headers["if-match"] || "")
              .trim()
              .replace(/^"|"$/g, ""),
          );
          if (
            !Number.isInteger(expectedVersion) ||
            !body.payload ||
            typeof body.payload !== "object"
          ) {
            send(res, 400, { error: "Invalid state payload" });
            return;
          }
          const current = await readState();
          if (current.version !== expectedVersion) {
            send(res, 409, {
              error: "State conflict",
              version: current.version,
              payload: publicPayload(current.payload, session.userId),
              updatedAt: current.updatedAt,
            });
            return;
          }
          const payload = normalizeIncomingPayload(
            current.payload,
            body.payload,
            session.userId,
          );
          const saved = await writeState(expectedVersion, payload);
          if (!saved) {
            const latest = await readState();
            send(res, 409, {
              error: "State conflict",
              ...latest,
              payload: publicPayload(latest.payload, session.userId),
            });
            return;
          }
          send(res, 200, {
            ...saved,
            payload: publicPayload(saved.payload, session.userId),
          });
        } catch (error) {
          console.error("MySQL write failed:", error.message);
          const databaseError =
            typeof error?.code === "string" && error.code.startsWith("ER_");
          const forbidden = error?.message === "FORBIDDEN";
          const invalidUser = [
            "INVALID_NEW_USER_PASSWORD",
            "INVALID_USERS",
            "INVALID_STATE",
            "DOCUMENT_ID_IMMUTABLE",
            "DUPLICATE_CLIENT_COMPANY",
          ].includes(error?.message);
          send(
            res,
            databaseError ? 503 : forbidden ? 403 : error.status || 400,
            {
              error: databaseError
                ? "Database unavailable"
                : forbidden
                  ? "Forbidden"
                  : invalidUser || error.status
                    ? error.message
                    : "Invalid JSON",
            },
          );
        }
      })();
    })
    .catch((error) =>
      send(res, error?.message === "PAYLOAD_TOO_LARGE" ? 413 : 400, {
        error:
          error?.message === "PAYLOAD_TOO_LARGE"
            ? "Request too large"
            : "Invalid JSON",
      }),
    );
}

export { handleStateModulePut, handleStatePut };
