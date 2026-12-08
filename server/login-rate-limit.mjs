/**
 * 登录防暴破限流（票 06）。
 *
 * 只记失败：登录成功即清空该账号与该地址的计数，正常用户不会被自己的正常操作
 * 误锁。失败才计数，是因为「失败」才是暴破的信号——成功登录没有可利用的语义。
 *
 * 双维度：地址维度挡「单 IP 打多账号」，账号维度挡「多 IP 打单账号」。任一超限
 * 即拒绝，两个维度独立计数、独立清零。
 *
 * 为什么必须有容量上限：这两个 Map 的 key 来自请求，攻击者可以伪造海量
 * x-forwarded-for 把内存打爆。既有的 emailTestAttempts 也曾是无界缓存，票 05
 * 已修；这里从一开始就带淘汰。
 */

// 滑动窗口与阈值。票面口径：15 分钟内 5 次失败即锁 15 分钟。
// 两个时长相等，但仍分开定义——将来放宽窗口不该连带改变锁定长度。
export const FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const FAILURE_LIMIT = 5;
export const LOCKOUT_MS = 15 * 60 * 1000;

// 每个维度的桶数量上限。每桶最多 FAILURE_LIMIT 个时间戳，2000 个桶即上限一万个
// 数字，内存有界；正常流量下活跃地址与活跃账号都远达不到这个量级。
export const BUCKET_CACHE_LIMIT = 2000;

/**
 * 一条计数记录。`failures` 是窗口内的失败时间戳（升序），`lockedUntil` 是锁定
 * 到期时刻（0 表示未锁）。
 *
 * 把锁定到期时刻单独记，而不是「第 5 次失败时间 + 15 分钟」：窗口过期与锁定到期
 * 是两条不同的时间线，票面要求分别可验证。第 5 次失败时同时设置两者，看起来等价，
 * 但分开记让「窗口已滑走、锁还没到期」这种中间态可测、可推理。
 */
function emptyRecord() {
  return { failures: [], lockedUntil: 0 };
}

/**
 * 淘汰超限的桶。
 *
 * 两轮，与 server/handlers/email.mjs 的 pruneAttemptCache 同构（票 05 的产物），
 * 保持两个限流器的行为一致：
 *
 * 第一轮只淘汰「窗口内已无失败记录、且未处于锁定期」的桶。正在被压测的 key
 * （刚记过失败或正锁着）不会被提前清掉——否则攻击者只要把桶撑满就能让目标 key
 * 被淘汰，计数归零、限流被绕过。
 *
 * 第二轮兜底：所有桶都还活跃，说明正遭遇大规模分布式流量。此时仍守住硬上限，
 * 按最久未写入顺序淘汰。牺牲极端场景下的精确计数，换取内存有界。
 */
function pruneBuckets(buckets, nowMs) {
  if (buckets.size <= BUCKET_CACHE_LIMIT) return;
  for (const [key, record] of buckets) {
    if (buckets.size <= BUCKET_CACHE_LIMIT) return;
    const last = record.failures[record.failures.length - 1];
    const windowEmpty = last === undefined || nowMs - last >= FAILURE_WINDOW_MS;
    if (windowEmpty && record.lockedUntil <= nowMs) buckets.delete(key);
  }
  while (buckets.size > BUCKET_CACHE_LIMIT) {
    buckets.delete(buckets.keys().next().value);
  }
}

/** 取出仍有效的记录：丢掉窗口外的失败时间戳，锁定到期即解除。 */
function freshRecord(buckets, key, nowMs) {
  const record = buckets.get(key);
  if (!record) return emptyRecord();
  const failures = record.failures.filter(
    timestamp => nowMs - timestamp < FAILURE_WINDOW_MS,
  );
  const lockedUntil = record.lockedUntil > nowMs ? record.lockedUntil : 0;
  return { failures, lockedUntil };
}

/**
 * 写入记录并刷新它在 Map 里的位置（重新插入到队尾）。
 *
 * 无论放行与否都要重插：否则一个正被持续攻击的 key 会因为「很久没有新写入」
 * 而排到队首，在下一轮淘汰里被清掉，限流随即失效。
 */
function storeRecord(buckets, key, record, nowMs) {
  buckets.delete(key);
  // 完全空的记录不留桶，避免攻击者用大量一次性 key 白白占满容量。
  if (record.failures.length === 0 && record.lockedUntil === 0) return;
  buckets.set(key, record);
  pruneBuckets(buckets, nowMs);
}

/**
 * 判定一次登录尝试是否放行。
 *
 * 返回 `{ allowed: true }` 或 `{ allowed: false, retryAfterSeconds }`。
 * 调用方在**校验密码之前**调用它：被锁时不该再跑一次 scrypt（那正是攻击者
 * 想让我们做的事），直接回 429。
 */
export function checkLoginAllowed(limiters, { address, account }, nowMs = Date.now()) {
  const candidates = [];
  if (address) {
    const record = freshRecord(limiters.byAddress, `ip:${address}`, nowMs);
    if (record.lockedUntil) candidates.push(record.lockedUntil);
  }
  if (account) {
    const record = freshRecord(limiters.byAccount, `account:${account}`, nowMs);
    if (record.lockedUntil) candidates.push(record.lockedUntil);
  }
  if (candidates.length === 0) return { allowed: true };
  // 两个维度都锁着时，按最晚到期的那条给 Retry-After：早解一条也没用。
  const lockedUntil = Math.max(...candidates);
  return {
    allowed: false,
    retryAfterSeconds: Math.max(1, Math.ceil((lockedUntil - nowMs) / 1000)),
  };
}

/**
 * 记录一次失败。地址维度与账号维度各记一份。
 *
 * 账号维度只在「账号确实存在」时记吗？不。票面要求不区分「用户不存在」与
 * 「密码错误」，若只给存在的账号计数，攻击者用不存在的账号试探时就不受限，
 * 而且响应差异本身会泄露账号是否存在。所以对任何非空 identifier 都记。
 */
export function recordLoginFailure(limiters, { address, account }, nowMs = Date.now()) {
  const targets = [];
  if (address) targets.push([limiters.byAddress, `ip:${address}`]);
  if (account) targets.push([limiters.byAccount, `account:${account}`]);
  for (const [buckets, key] of targets) {
    const record = freshRecord(buckets, key, nowMs);
    record.failures.push(nowMs);
    // 达到阈值才上锁。窗口内第 5 次失败之后，第 6 次尝试被挡。
    if (record.failures.length >= FAILURE_LIMIT) {
      record.lockedUntil = nowMs + LOCKOUT_MS;
    }
    storeRecord(buckets, key, record, nowMs);
  }
}

/**
 * 登录成功：清空该地址与该账号的计数。
 *
 * 这是「不误伤正常用户」的关键——共用出口 IP 的公司内网里，只要有一个人成功
 * 登录过，这个 IP 的失败计数就归零，不会因为隔壁同事手滑五次而全员被锁。
 *
 * 已知边界（实测，2026-12-08）：持有有效账号的攻击者可以「先成功登录自己
 * 的账号刷新 IP 计数，再试目标账号」，从而绕过地址维度做横向撞库。实测 10 轮
 * 可尝试 25 个目标账号，攻击者付出 60 次 scrypt（约 1.1 秒 CPU）换 25 次尝试，
 * 成本放大 2.4 倍——挡不住有耐心的攻击者。
 *
 * 不修的理由：清零是票面第 3 条的要求，取消它会误锁共用出口 IP 的内网用户。
 * 真正的防线是账号维度——它的 key 不含 IP，换 IP 也绕不过（实测 100 个 IP 打
 * 同一账号，第 6 次即被挡）。地址维度挡的是「单 IP 海量试探」，不是「懂行的
 * 攻击者」。要更强的保证需要外部存储（Redis 等）做跨实例计数，超出本票范围。
 *
 * 另一个边界：这是**进程内**计数。多进程/多实例部署时，每个实例各算一份，
 * 实际阈值会被放大到「5 × 实例数」。本仓生产是单进程（8788 一个 node 进程），
 * 前提成立；若将来上多实例，这一行就是必须先改的地方。
 */
export function clearLoginFailures(limiters, { address, account }) {
  if (address) limiters.byAddress.delete(`ip:${address}`);
  if (account) limiters.byAccount.delete(`account:${account}`);
}

/** 创建一个独立的限流器。测试各用例之间互不干扰，生产只有一个实例。 */
export function createLoginLimiter() {
  return { byAddress: new Map(), byAccount: new Map() };
}
