/**
 * 附件服务：历史附件结构归一化、大小与格式校验、带进度的上传与本地预览读取。
 */
import type { ChangeEvent } from "react";
import type { Attachment, PendingAttachment } from "../types/domain";
import { dispatchAuthExpired } from "./apiClient";

export const MAX_ATTACHMENT_SIZE = 100 * 1024 * 1024;
export const MAX_ATTACHMENTS_TOTAL_SIZE = 200 * 1024 * 1024;
export const attachmentAccept = "image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt";

export function normalizeAttachments(value: unknown): Attachment[] {
  let sourceValue = value;
  if (typeof sourceValue === "string") {
    try {
      const parsed = JSON.parse(sourceValue);
      sourceValue = parsed;
    } catch {
      sourceValue = [sourceValue];
    }
  }
  if (!Array.isArray(sourceValue)) return [];
  return sourceValue.flatMap((item, index) => {
    if (typeof item === "string") {
      const name = item.split("/").pop() || `附件${index + 1}`;
      const id = item.split("/").pop() || `legacy-attachment-${index}`;
      return [
        { id, name, mime: "", size: 0, url: normalizeAttachmentUrl(item, id) },
      ];
    }
    if (!item || typeof item !== "object") return [];
    const source = item as Record<string, unknown>;
    const rawId = String(source.id || source.filename || "").trim();
    const rawName = String(
      source.name || source.fileName || source.filename || "",
    ).trim();
    if (!rawId && !rawName) return [];
    const id = rawId || `legacy-attachment-${index}-${rawName}`;
    const name = rawName || id;
    const rawUrl = String(source.url || "").trim();
    const size = Number(source.size);
    return [
      {
        id,
        name,
        mime: String(source.mime || source.type || ""),
        size: Number.isFinite(size) ? size : 0,
        url: normalizeAttachmentUrl(rawUrl, id),
      },
    ];
  });
}

function normalizeAttachmentUrl(rawUrl: string, id: string) {
  if (rawUrl.startsWith("/uploads/")) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.pathname.startsWith("/uploads/"))
      return `${parsed.pathname}${parsed.search}`;
  } catch {
    // Invalid or legacy URLs fall back to the current site's upload route.
  }
  return `/uploads/${encodeURIComponent(id)}`;
}

export const formatFileSize = (size: number) =>
  size < 1024 * 1024
    ? `${Math.max(1, Math.round(size / 1024))} KB`
    : `${(size / 1024 / 1024).toFixed(1)} MB`;

export const isSupportedAttachment = (file: File) => {
  const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
  return (
    file.type.startsWith("image/") ||
    [".pdf", ".doc", ".docx", ".xls", ".xlsx", ".txt"].includes(extension)
  );
};

export const readFileAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("FILE_READ_FAILED"));
    reader.readAsDataURL(file);
  });

export const uploadAttachment = async (
  file: File,
  onProgress?: (progress: number) => void,
): Promise<Attachment> => {
  const dataUrl = await readFileAsDataUrl(file);
  onProgress?.(5);
  return await new Promise<Attachment>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/api/uploads");
    request.withCredentials = true;
    request.setRequestHeader("content-type", "application/json");
    request.upload.onprogress = (event) => {
      if (event.lengthComputable)
        onProgress?.(
          Math.min(
            99,
            Math.max(5, Math.round((event.loaded / event.total) * 100)),
          ),
        );
    };
    request.onerror = () => reject(new Error("UPLOAD_FAILED"));
    request.onabort = () => reject(new Error("UPLOAD_ABORTED"));
    request.onload = () => {
      let result: { attachment?: Attachment; error?: string } = {};
      try {
        result = JSON.parse(request.responseText || "{}");
      } catch {
        /* handled by response check */
      }
      if (request.status === 401) dispatchAuthExpired();
      if (request.status < 200 || request.status >= 300 || !result.attachment) {
        reject(
          new Error(
            request.status === 401
              ? "登录已过期，请重新登录"
              : result.error || "UPLOAD_FAILED",
          ),
        );
        return;
      }
      onProgress?.(100);
      resolve(result.attachment);
    };
    request.send(JSON.stringify({ name: file.name, mime: file.type, dataUrl }));
  });
};

export function collectPendingAttachments(
  event: ChangeEvent<HTMLInputElement>,
  existingAttachments: Array<Attachment | PendingAttachment>,
  notify: (message: string) => void,
) {
  const files = Array.from(event.target.files || []);
  event.target.value = "";
  if (!files.length) return [];
  const unsupported = files.find((file) => !isSupportedAttachment(file));
  if (unsupported) {
    notify(
      `不支持上传 ${unsupported.name}，请选择图片、PDF、Word、Excel 或文本文件`,
    );
    return [];
  }
  const oversized = files.find((file) => file.size > MAX_ATTACHMENT_SIZE);
  if (oversized) {
    notify(`附件 ${oversized.name} 超过 100 MB，无法上传`);
    return [];
  }
  const totalSize =
    existingAttachments.reduce(
      (total, attachment) => total + attachment.size,
      0,
    ) + files.reduce((total, file) => total + file.size, 0);
  if (totalSize > MAX_ATTACHMENTS_TOTAL_SIZE) {
    notify("单条记录的附件总大小不能超过 200 MB");
    return [];
  }
  return files.map((file, index) => ({
    id: `pending-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
    file,
    previewUrl: URL.createObjectURL(file),
    name: file.name,
    size: file.size,
    progress: 0,
    status: "uploading" as const,
  }));
}
