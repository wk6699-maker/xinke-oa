import { send, sendUnauthorized, readJsonBody } from "../http.mjs";
import { currentSession } from "../session.mjs";
import { requireAnyPermission } from "../access.mjs";
import { smtpConfig } from "../config.mjs";

function handleEmailStatus(req, res) {
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  send(res, 200, {
    configured: Boolean(
      smtpConfig.host &&
        smtpConfig.user &&
        smtpConfig.password &&
        smtpConfig.from,
    ),
    provider:
      smtpConfig.host === "smtp.qiye.aliyun.com"
        ? "aliyun-enterprise"
        : "custom",
    from: smtpConfig.from || null,
  });
}

function handleEmailTest(req, res, deps) {
  const { readState, writeState, normalizeRecipients, sendReminderEmail, emailTestAttempts } = deps;
  const session = currentSession(req, res);
  if (!session) {
    sendUnauthorized(res);
    return;
  }
  const clientAddress = req.socket.remoteAddress || "unknown";
  const nowMs = Date.now();
  const recentAttempts = (emailTestAttempts.get(clientAddress) || []).filter(
    (timestamp) => nowMs - timestamp < 10 * 60 * 1000,
  );
  if (recentAttempts.length >= 5) {
    send(res, 429, { error: "测试发送次数过多，请10分钟后再试" });
    return;
  }
  recentAttempts.push(nowMs);
  emailTestAttempts.set(clientAddress, recentAttempts);
  readJsonBody(req)
    .then(async (body) => {
      try {
        const state = await readState();
        requireAnyPermission(state.payload, session.userId, ["users"]);
        const recipients = normalizeRecipients(body.recipients);
        const result = await sendReminderEmail(
          state.payload || {},
          recipients,
          new Date(),
          "test",
        );
        if (state.payload) {
          const nextPayload = {
            ...state.payload,
            emailSchedule: {
              ...state.payload.emailSchedule,
              recipients,
              lastTestAt: new Date().toISOString(),
              lastError: undefined,
            },
          };
          await writeState(state.version, nextPayload);
        }
        send(res, 200, { sent: true, recipients, ...result });
      } catch (error) {
        const code = error?.message;
        const status =
          code === "SMTP_NOT_CONFIGURED"
            ? 503
            : code === "INVALID_RECIPIENTS"
              ? 400
              : code === "FORBIDDEN"
                ? 403
                : 502;
        const messages = {
          SMTP_NOT_CONFIGURED:
            "SMTP尚未配置，请联系管理员补充企业邮箱SMTP信息",
          INVALID_RECIPIENTS: "收件邮箱格式不正确",
        };
        send(res, status, { error: messages[code] || "邮件发送失败" });
      }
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

export { handleEmailStatus, handleEmailTest };
