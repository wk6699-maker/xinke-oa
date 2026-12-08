import { send, sendUnauthorized, readJsonBody, clientAddress } from "../http.mjs";
import { currentSession } from "../session.mjs";
import { requireAnyPermission } from "../access.mjs";
import { smtpConfig } from "../config.mjs";

// 测试邮件限流窗口与阈值：10 分钟内最多 5 次。
const ATTEMPT_WINDOW_MS = 10 * 60 * 1000;
const ATTEMPT_LIMIT = 5;
// 计数桶上限。每个桶最多 ATTEMPT_LIMIT 个时间戳，1000 个桶即上限几千个数字，
// 内存有界；正常流量下活跃 IP 远达不到这个量级，只有扫描类流量才会触顶。
const ATTEMPT_CACHE_LIMIT = 1000;

// 计数桶满了才整理，正常路径不付 O(n) 开销。每次取用都会把桶重新插到队尾
// （见 takeTestAttempt），所以迭代顺序就是「最久未写入」到「最近写入」。
function pruneAttemptCache(attempts, nowMs) {
  if (attempts.size <= ATTEMPT_CACHE_LIMIT) return;
  // 第一轮只淘汰「窗口内已无记录」的桶。正在计数中的地址（最近 10 分钟内
  // 还有尝试）不会被提前清掉——否则 A 刚触发满 5 次就被淘汰，限流即被绕过。
  for (const [address, timestamps] of attempts) {
    if (attempts.size <= ATTEMPT_CACHE_LIMIT) return;
    const last = timestamps[timestamps.length - 1];
    if (last === undefined || nowMs - last >= ATTEMPT_WINDOW_MS) {
      attempts.delete(address);
    }
  }
  // 兜底：所有桶都还在窗口内，说明正遭遇大规模分布式流量。此时仍守住硬上限，
  // 按最久未写入顺序淘汰；牺牲的是极端场景下的精确计数，换取内存有界。
  while (attempts.size > ATTEMPT_CACHE_LIMIT) {
    attempts.delete(attempts.keys().next().value);
  }
}

// 记录一次尝试，返回是否放行。被拒绝时也要把桶写回并刷新位置：否则正在被
// 压测的地址可能因为长时间「没有新写入」而被淘汰，限流就被绕过去了。
function takeTestAttempt(attempts, address, nowMs = Date.now()) {
  const recent = (attempts.get(address) || []).filter(
    (timestamp) => nowMs - timestamp < ATTEMPT_WINDOW_MS,
  );
  const allowed = recent.length < ATTEMPT_LIMIT;
  if (allowed) recent.push(nowMs);
  attempts.delete(address);
  attempts.set(address, recent);
  if (allowed) pruneAttemptCache(attempts, nowMs);
  return allowed;
}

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
  const clientIp = clientAddress(req);
  if (!takeTestAttempt(emailTestAttempts, clientIp)) {
    send(res, 429, { error: "测试发送次数过多，请10分钟后再试" });
    return;
  }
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

export {
  handleEmailStatus,
  handleEmailTest,
  // 导出给单测直接验证窗口/上限/淘汰，避免为造 1000 个 IP 去发 HTTP 请求。
  takeTestAttempt,
  ATTEMPT_CACHE_LIMIT,
  ATTEMPT_LIMIT,
  ATTEMPT_WINDOW_MS,
};
