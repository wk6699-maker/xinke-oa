/**
 * 凭证附件面板：展示记录已保存与待上传的附件，支持在线预览、上传和删除。
 */
import type { ChangeEvent, RefObject } from "react";
import { Paperclip, Trash2 } from "lucide-react";
import type { Attachment, PendingAttachment } from "../types/domain";
import { attachmentAccept, formatFileSize } from "../services/attachments";

export function AttachmentPanel({
  note,
  inputRef,
  savedAttachments,
  pendingAttachments,
  onChange,
  onRemoveSaved,
  onRemovePending,
}: {
  note: string;
  inputRef: RefObject<HTMLInputElement | null>;
  savedAttachments: Attachment[];
  pendingAttachments: PendingAttachment[];
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onRemoveSaved: (attachment: Attachment) => void;
  onRemovePending: (id: string) => void;
}) {
  return (
    <div className="record-attachments full">
      <div className="record-attachments-head">
        <div>
          <strong>附件</strong>
          <small>{note}</small>
        </div>
        <button
          type="button"
          className="secondary-btn"
          onClick={() => inputRef.current?.click()}
        >
          <Paperclip size={15} />
          添加附件
        </button>
        <input
          ref={inputRef}
          type="file"
          hidden
          multiple
          accept={attachmentAccept}
          onChange={onChange}
        />
      </div>
      <div className="attachment-list" aria-live="polite">
        {savedAttachments.map((attachment) => (
          <div className="attachment-item" key={attachment.id}>
            <a
              href={attachment.url}
              target="_blank"
              rel="noreferrer"
              title={`在线预览 ${attachment.name}`}
            >
              {attachment.name}
            </a>
            <span>{formatFileSize(attachment.size)}</span>
            <button
              type="button"
              className="icon-btn danger"
              onClick={() => onRemoveSaved(attachment)}
              aria-label={`删除附件${attachment.name}`}
              title={`删除附件${attachment.name}`}
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
        {pendingAttachments.map((attachment) => (
          <div
            className="attachment-item attachment-pending"
            key={attachment.id}
          >
            <a
              href={attachment.previewUrl}
              target="_blank"
              rel="noreferrer"
              title={`预览 ${attachment.name}`}
            >
              {attachment.name}
            </a>
            <div className="attachment-upload-status">
              <span>
                {attachment.status === "error"
                  ? `上传失败：${attachment.error || "请移除后重试"}`
                  : `正在上传 ${attachment.progress}%`}{" "}
                · {formatFileSize(attachment.size)}
              </span>
              {attachment.status === "uploading" && (
                <progress
                  max="100"
                  value={attachment.progress}
                  aria-label={`上传${attachment.name}`}
                />
              )}
            </div>
            <button
              type="button"
              className="icon-btn danger"
              onClick={() => onRemovePending(attachment.id)}
              aria-label={`删除附件${attachment.name}`}
              title={`删除附件${attachment.name}`}
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
        {!savedAttachments.length && !pendingAttachments.length && (
          <span className="attachment-empty">尚未添加凭证附件</span>
        )}
      </div>
    </div>
  );
}
