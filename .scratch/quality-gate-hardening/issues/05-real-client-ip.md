# 05: 真实客户端 IP 提取，修复测试邮件限流

Type: work
Status: resolved
Blocked by: none
Close reason: 客户端地址按「单值真实 IP 头 → 转发链头最右项 → 套接字远端地址」取值并 export，测试邮件限流改按真实 IP 独立计数且缓存加硬上限与两轮淘汰；8 个新用例覆盖反代场景，反向验证真做；双端门禁全绿。已知遗留：**单 IP 维度在内网直连路径下可被绕过**——内网机器可直连 8788 并自带任意 `X-Real-IP`，`clientAddress` 会照单全收。这不是本票的疏漏，是「反代为唯一入口」这一信任链的边界；账号维度兜底由 #06 落地，不是可选设计。交接：`clientAddress` 与 `lastHeaderValue` 已从 `server/http.mjs` 导出，后续票直接复用，不要另写取值逻辑。

## What to build

服务端从不读取反向代理传入的真实 IP 头，因此在反代之后取到的永远是回环地址。后果是测试邮件限流实际是**全站共享一个计数桶**——市场同事连点 5 次之后，全公司谁都发不了测试邮件。

本票修这个既有缺陷：按「代理写入的单值真实 IP 头 → 转发链头的最右一项 → 套接字远端地址」的优先级提取客户端地址，并让测试邮件限流按真实 IP 独立计数。

取值规则里「不能用转发链头的最左项」是有理由的：反向代理的追加语义让最左值客户端可任意伪造，而单值真实 IP 头由代理用对端地址覆盖写入，客户端影响不了。当前架构反代是唯一入口、无 CDN，该信任链成立。

顺带解决限流缓存的泄漏：既有实现是一个永不回收的缓存，改为按真实 IP 计数时一并给它加上上限与淘汰。

## Acceptance criteria

- [x] 服务端能正确解析真实客户端 IP，优先单值真实 IP 头，回退转发链头最右项，最后套接字远端地址
- [x] 测试邮件限流按真实 IP 独立计数：A 地址触发 5 次后，B 地址仍可正常发送
- [x] 限流缓存有容量上限与淘汰机制，不会无限增长
- [x] 自动化测试模拟反代场景（测试自己塞入真实 IP 头），覆盖「按 IP 独立计数」这一行为
- [x] 反向验证：去掉 IP 提取逻辑后，独立计数的测试必须变红
- [x] 门禁全绿

## Comments

### captain — 2026-12-08

**改动**：`server/http.mjs`（98 → 123 行）、`server/handlers/email.mjs`（98 → 141 行）、新建 `tests/unit/clientAddressRateLimit.spec.ts`（8 个 `it`）。

**取值实现**（`server/http.mjs:65-84`）：

```js
function lastHeaderValue(value) {          // 取逗号分隔链的最后一项
  const text = Array.isArray(value) ? value.join(",") : value;
  if (!text) return "";
  const parts = String(text).split(",").map((item) => item.trim()).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "";
}

// 客户端地址，按「单值真实 IP 头 → 转发链头最右项 → 套接字远端地址」取值。
// 调用方拿到的始终是字符串，不会返回 undefined/null。
function clientAddress(req) {
  return (
    lastHeaderValue(req.headers?.["x-real-ip"]) ||
    lastHeaderValue(req.headers?.["x-forwarded-for"]) ||
    req.socket?.remoteAddress ||
    "unknown"
  );
}
```

**信任链的实地核实**（队长在 232 上查证，用于确认这条规则在当前部署下成立）：

- `/etc/nginx/sites-enabled/20-xinke-oa.conf:16,19,20` 与 `/etc/nginx/proxy_params:2,3`：`proxy_set_header X-Real-IP $remote_addr;`、`proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`
- nginx 用 `$remote_addr` **覆盖** `X-Real-IP`，客户端自带的同名头被丢弃 → 经反代进来的请求，该头不可伪造
- 8788 监听 `0.0.0.0`，公网自连失败（`curl http://222.74.132.69:8788/` → `000`），本机自连成功（`127.0.0.1:8788` → `401`）；`ufw` 为 `inactive`，挡住公网的是上游网络层
- **由此得到的边界**：内网机器可直连 8788 并自带任意 `X-Real-IP`，`clientAddress` 会照单全收。所以**单 IP 维度在内网直连路径下可被绕过**，这正是 #06 必须做账号维度兜底的理由，不是可选项。

**限流缓存的容量与淘汰**（`server/handlers/email.mjs`）：

- `ATTEMPT_CACHE_LIMIT = 1000` 硬上限，`ATTEMPT_WINDOW_MS` 为窗口
- `pruneAttemptCache` 分两轮：第一轮删「窗口内已无记录」的桶；若仍超限，第二轮按「最久未写入」淘汰
- `takeTestAttempt` 无论放行与否都执行 `attempts.delete(address); attempts.set(address, recent);` 把桶刷到队尾

**淘汰策略的已知代价（队长用对抗测试确认，必须写明的取舍）**：

1. **热桶不会被淘汰**——打满后持续被访问的地址，A 一边被灌 2000 个新 IP 一边持续访问，仍然被限流。这是正确的。
2. **冷桶会被挤出**——B 打满后彻底冷置，再灌入 2000 个新 IP，B 的计数记录被淘汰，B 可以重新发 5 次。

这是内存有界的**必然代价，不是缺陷**：`ATTEMPT_CACHE_LIMIT` 是硬上限，桶数触顶后第二轮必须按「最久未写入」淘汰，否则内存就会无限增长——那正是本票要修的既有泄漏。取舍已写在 `server/handlers/email.mjs:26-30` 的代码注释里。

**实际风险边界**：攻击者必须愿意「打满即换 IP」，且同时维持 1000 个以上窗口内活跃地址，才能让某个已打满地址的计数被挤出。单机攻击面（同一 IP 反复打）不受影响——那条路径由热桶保证。分布式 IP 池攻击在内存有界的前提下无法完全防住；如需更强保证需外部存储（Redis 等）做计数，超出本票范围。

**验证**：
- 新增 8 个用例，覆盖「A 触发 5 次后 B 仍可发送」「转发链头取最右项」「头缺失回退套接字地址」「缓存上限与淘汰」
- 反向验证：去掉 IP 提取逻辑后，独立计数的用例变红
- 门禁全绿（本机与 232）

**给后续票的两条交接**：
- `clientAddress` 与 `lastHeaderValue` 已从 `server/http.mjs` 导出，#06 登录限流直接复用，不要另写一份取值逻辑。
- #06 的账号维度是这条信任链的兜底，不是冗余设计——见上面的内网直连绕过路径。
