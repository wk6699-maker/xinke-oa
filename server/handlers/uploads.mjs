import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { contentTypes, readJsonBody, send, sendUnauthorized } from "../http.mjs";
import { currentSession, pendingUploads, SESSION_IDLE_TIMEOUT_MS } from "../session.mjs";
import { maxUploadBodyBytes, maxUploadFileBytes, uploadsDir } from "../config.mjs";
import { attachmentPermission, isAllowedUpload, serveUpload, uploadFilePath } from "../uploads.mjs";

function handleUploadRead(req, res, pathname, deps) {
  void serveUpload(req, res, pathname, deps).catch((error) => {
    console.error("Upload read failed:", error?.message || error);
    send(res, 500, { error: "File read failed" });
  });
}

function handleUploadCreate(req, res) {
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  readJsonBody(req, maxUploadBodyBytes)
    .then((body) => {
      try {
        const name = basename(String(body.name || "附件"));
        const mime = String(body.mime || "").toLowerCase();
        const dataUrl = String(body.dataUrl || "");
        const match = dataUrl.match(/^data:[^;,]+;base64,([\s\S]+)$/);
        if (!name || !match || !isAllowedUpload(name, mime)) {
          send(res, 400, { error: "Unsupported file type" });
          return;
        }
        const buffer = Buffer.from(match[1], "base64");
        if (!buffer.length || buffer.length > maxUploadFileBytes) {
          send(res, 413, { error: "File too large" });
          return;
        }
        const extension = extname(name).toLowerCase();
        const filename = `upload-${randomUUID()}${extension}`;
        writeFileSync(resolve(uploadsDir, filename), buffer, { flag: "wx" });
        pendingUploads.set(filename, {
          userId: session.userId,
          expiresAt: Date.now() + SESSION_IDLE_TIMEOUT_MS,
        });
        send(res, 201, {
          attachment: {
            id: filename,
            name,
            mime:
              contentTypes[extension] || mime || "application/octet-stream",
            size: buffer.length,
            url: `/uploads/${encodeURIComponent(filename)}`,
          },
        });
      } catch (error) {
        console.error("Upload failed:", error?.message || error);
        send(res, 400, { error: "File upload failed" });
      }
    })
    .catch((error) =>
      send(res, error?.message === "PAYLOAD_TOO_LARGE" ? 413 : 400, {
        error:
          error?.message === "PAYLOAD_TOO_LARGE"
            ? "Request too large"
            : "Invalid upload",
      }),
    );
}

function handleUploadDelete(req, res, pathname, deps) {
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  let filename;
  try {
    filename = decodeURIComponent(pathname.slice("/api/uploads/".length));
  } catch {
    send(res, 400, { error: "Invalid URL" });
    return;
  }
  const filePath = uploadFilePath(filename);
  if (!filePath || basename(filePath) !== filename) {
    send(res, 400, { error: "Invalid file path" });
    return;
  }
  deps.readState()
    .then((state) => {
      const pending = pendingUploads.get(filename);
      if (
        !attachmentPermission(state.payload, session.userId, filename) &&
        pending?.userId !== session.userId
      ) {
        send(res, 403, { error: "Forbidden" });
        return;
      }
      try {
        if ([...Object.values(state.payload.funds?.receiptReviews || {}), ...Object.values(state.payload.funds?.costPaymentReviews || {})].some(review => review.verificationAttachments?.some(file => file.id === filename))) {
          send(res, 409, { error: '核实凭证正在使用，不能删除' });
          return;
        }
        if ((state.payload.costs || []).some(cost => cost.paymentRecords?.some(payment => payment.attachments?.some(file => file.id === filename)))) {
          send(res, 409, { error: '付款凭证正在使用，不能删除' });
          return;
        }
        if (existsSync(filePath)) unlinkSync(filePath);
        pendingUploads.delete(filename);
        send(res, 204, null);
      } catch {
        send(res, 500, { error: "File delete failed" });
      }
    })
    .catch(() => send(res, 503, { error: "Database unavailable" }));
}

export { handleUploadRead, handleUploadCreate, handleUploadDelete };
