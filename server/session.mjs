const sessions = new Map();
const pendingUploads = new Map();
const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

function sessionCookie(
  token,
  maxAge = Math.floor(SESSION_IDLE_TIMEOUT_MS / 1000),
) {
  return `xinke_session=${token}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${maxAge}`;
}

function cleanExpiredSecurityState() {
  const now = Date.now();
  for (const [token, session] of sessions)
    if (session.lastActivity + SESSION_IDLE_TIMEOUT_MS <= now)
      sessions.delete(token);
  for (const [id, upload] of pendingUploads)
    if (upload.expiresAt <= now) pendingUploads.delete(id);
}

function currentSession(req, res) {
  cleanExpiredSecurityState();
  const bearer = String(req.headers.authorization || "").replace(
    /^Bearer\s+/i,
    "",
  );
  const cookieToken =
    String(req.headers.cookie || "")
      .split(/;\s*/)
      .find((value) => value.startsWith("xinke_session="))
      ?.slice("xinke_session=".length) || "";
  const token = bearer || cookieToken;
  const session = token ? sessions.get(token) : undefined;
  if (!session) return null;
  session.lastActivity = Date.now();
  if (res && !res.headersSent)
    res.setHeader("set-cookie", sessionCookie(token));
  return { token, ...session };
}

export {
  sessions,
  pendingUploads,
  SESSION_IDLE_TIMEOUT_MS,
  sessionCookie,
  cleanExpiredSecurityState,
  currentSession,
};
