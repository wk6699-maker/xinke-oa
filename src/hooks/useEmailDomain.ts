// 定时邮件与测试发送（#19 批 6c）：从 App.tsx 外提，行为不变。
import type { Dispatch, SetStateAction } from "react";
import type { EmailSchedule } from "../types/domain";
import { apiFetch } from "../services/apiClient";

type AuditFn = (action: "send" | "update", target: string, detail: string) => void;

export type EmailDomainOptions = {
  emailRecipientsInput: string;
  setEmailRecipientsInput: Dispatch<SetStateAction<string>>;
  emailSchedule: EmailSchedule;
  setEmailSchedule: Dispatch<SetStateAction<EmailSchedule>>;
  notify: (message: string) => void;
  recordAudit: AuditFn;
};

export function splitRecipients(value: string): string[] {
  return [
    ...new Set(
      value
        .split(/[;,\s]+/)
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function useEmailDomain({
  emailRecipientsInput,
  setEmailRecipientsInput,
  emailSchedule,
  setEmailSchedule,
  notify,
  recordAudit,
}: EmailDomainOptions) {
  const openReminderDraft = async () => {
    const recipients = splitRecipients(emailRecipientsInput);
    if (!recipients.length) {
      notify("请先填写至少一个邮箱地址");
      return;
    }
    if (recipients.some((email) => !EMAIL_PATTERN.test(email))) {
      notify("请输入正确的邮箱地址");
      return;
    }
    try {
      const response = await apiFetch("/api/email/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ recipients }),
      });
      const result = (await response.json()) as { error?: string; sent?: boolean };
      if (!response.ok || !result.sent) {
        notify(result.error || "邮件发送失败");
        return;
      }
      setEmailSchedule((current) => ({
        ...current,
        recipients,
        lastTestAt: new Date().toISOString(),
      }));
      recordAudit("send", "收款提醒邮件", `测试发送收款提醒至：${recipients.join(", ")}`);
      notify("测试邮件已发送");
    } catch {
      notify("邮件服务暂时不可用，请检查服务器SMTP配置");
    }
  };

  const saveEmailSchedule = () => {
    const recipients = splitRecipients(emailRecipientsInput);
    if (recipients.some((email) => !EMAIL_PATTERN.test(email))) {
      notify("请输入正确的邮箱地址");
      return;
    }
    setEmailSchedule((current) => ({ ...current, recipients }));
    setEmailRecipientsInput(recipients.join(", "));
    recordAudit(
      "update",
      "定时邮件设置",
      `修改定时邮件设置：${emailSchedule.frequency}，${recipients.length} 个收件邮箱`,
    );
    notify("定时邮件设置已保存");
  };

  return { openReminderDraft, saveEmailSchedule };
}
