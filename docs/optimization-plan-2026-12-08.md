# 开发规范与质量门禁优化方案（2026-12-08）

承接 2026-12-08 的规范审计，本文给出可执行的修复方案。写法对齐 [optimization-review-2026-12-05.md](optimization-review-2026-12-05.md)：每条都有实测证据、改法、预期收益、风险与验证方式。

基线提交：`39e31d7`（`origin/main`）。

## 目录

- [这份文档是什么](#这份文档是什么)
- [定级判据](#定级判据)
- [实测基线](#实测基线)
- [安全篇](#安全篇)（S1、S2、S-P1-1、S-P1-2）
- [规范篇](#规范篇)（G1、G2、G3、G4、G-P1-1、G-P1-2）
- [实施顺序](#实施顺序)
- [明确不做](#明确不做)
- [验证方式汇总](#验证方式汇总)

## 这份文档是什么

本文装两类**根命题不同**的东西，因此拆成两篇，各自有自己的判据与验收线：

| 篇 | 根命题 | 完成标准 |
| --- | --- | --- |
| 安全篇 | 生产环境存在可利用的攻击面 | **特定攻击场景不可达** |
| 规范篇 | 静态检查的覆盖面不全，同类缺陷会再次漏网 | **门禁能拦住下一同类缺陷** |

两者时效性相同（同一次审计发现、都要近期处理），但判据必须分开——把根因不同的东西排进同一个清单，会让读者误以为它们重要程度相当。

**本文与后续 spec 的分工**：本文保留**证据与推理**（为什么是这几项、为什么这个排序、为什么明确不做那些），回答「为什么值得做」；spec 只做**收敛与验收线**，回答「做完长什么样」。两者不重复。

每项都按票的形态写：`证据` → `命中判据` → `改法` → `inScope`/`outOfScope` → `acceptance` → `verify`。目标是**一个没参与过本次讨论的 agent 能直接执行，并自我判定是否达标**。

### 关于 verify 的三类命令

每项给三类命令，缺一不可：

| 类型 | 作用 | 要求 |
| --- | --- | --- |
| 复现命令 | 证明缺陷存在 | 改之前必须能复现出问题 |
| 验收命令 | 证明已修好 | 改之后必须通过 |
| 回归命令 | 证明以后不会再犯 | **必须是反向的**：故意破坏后门禁必须变红 |

回归命令不能是「跑 gate 看到绿」。一条从未红过的检查，无法证明它能红——这正是 G1 的教训：`gate` 全程绿灯，而缺陷活了 8 天。

## 定级判据

### 安全篇（S 系列）

三条判据，**命中任意一条即为 S（P0）**：

1. **已造成真实损失**——功能对用户不可用、数据或资金出错
2. **可致不可逆损失**——资金错账、数据丢失、越权访问、凭据泄露
3. **可致全站不可用**——拒绝服务

不命中任何一条的，进 S-P1。每项必须写明命中哪一条；写不出来就不该定 S。

### 规范篇（G 系列）

规范篇的改进本质是**防御性**的：它们不直接造成损失，价值是「不让损失发生」。因此不能套用安全篇的判据，改用：

1. **G（P0）**：缺口**已被实证致损**——有真实的、可指认的损失事件
2. **G（P0）**：缺口存在但未致损——**只有 G1 能排到这里**，因为它已有实证；其余同性质项一律进 G-P1
3. **G-P1**：纯规则缺失，或既有规范的违背，尚未致损

排序不是「G 比 G-P1 重要」，而是「已害过一次的排在还没害过的前面」。

**旧编号作废**：本文此前用 `P0-1`…`P0-4` 编号，那套编号没有判据支撑，且把两篇混在一起。现已改为 `S1`/`S2`/`G1`…`G4` 两套，请勿再引用旧编号。

## 实测基线

以下数字全部来自 2026-12-08 在主仓（`/Users/wangke/项目/xinke-OA`，提交 `39e31d7`，已装 `node_modules`）上的命令输出，非文档转抄。

**每个 tsc / ESLint 数字都依赖具体配置，脱离配置的数字无法复现。** 因此下表第三列记录取得该数字的配置，第四列是命令。复现时必须用同一配置，否则数字必然不同——这一点在核实时已实测验证：同一份 `tests/`，用 `extends: "./tsconfig.json"` 得 786，用自建 `strict` 配置得 765，用带 `jsx`+`lib`+`allowJs` 的配置得 586。**三个数字都对，但只在自己的配置下对。**

| 项 | 实测 | 取得该数字的配置 | 命令 |
| --- | --- | --- | --- |
| `server/` 纳入 `tsc`（`allowJs` + `checkJs`） | **5 error** | `tsconfig.server.json`（见 G1，`strict: false`、`include: server/** + server.mjs + shared/**`） | `tsc -p tsconfig.server.json` |
| `tests/` 纳入 `tsc`（`strict: true`） | **786 error** | `{"extends":"./tsconfig.json","include":["tests"]}` | `tsc -p` 该文件 |
| `tests/` 纳入 `tsc`（`strict: false` + `noImplicitAny: false`） | **161 error** | 同上，`compilerOptions` 覆盖 `strict:false`、`noImplicitAny:false` | 同上 |
| `tests/` 纳入 ESLint（对齐 src 现有规则） | **0 error / 2 warning** | `tests/**/*.{ts,tsx}` 走 `js.configs.recommended` + `tseslint.configs.recommended`，`no-explicit-any: off`，`no-unused-vars: warn`，`max-lines: 1200` | `eslint -c <临时配置> "tests/**/*.{ts,tsx,mjs}"` |
| `tests/` 纳入 ESLint（严格规则） | **41 error**（`no-explicit-any` 39 + `no-unused-vars` 2） | 同上，但 `no-explicit-any` 与 `no-unused-vars` 均设为 `error` | 同上 |
| `server/` 纳入 ESLint（`no-undef` + `no-unused-vars` warn） | **1 error / 44 warning** | `server.mjs` + `server/**/*.mjs` + `shared/**/*.mjs`，`globals.node`，`sourceType: module`，`no-undef: error`，`no-unused-vars: warn` + `ignoreRestSiblings: true` | `eslint -c <临时配置> server.mjs "server/**/*.mjs" "shared/**/*.mjs"` |
| `server.mjs` 单文件 ESLint | **0 error / 37 warning** | 同上配置，只跑 `server.mjs` | `eslint -c <临时配置> server.mjs` |
| `server.mjs` 死导入（脚本静态分析） | **36 个** | 解析 `import { ... }` 后逐名比对去掉 import 行后的全文引用 | 见下方脚本说明 |
| `server/` 根平铺 `.mjs` | **45 个**（唯一子目录 `handlers/`，14 个） | — | `ls server/*.mjs \| wc -l` |
| `src/components/*.tsx`（根平铺） | **81 个**（`modals/` 4、`pages/` 15、`ui/` 8） | — | `ls src/components/*.tsx \| wc -l` |
| `tests/` 文件数 | **unit 165 / e2e 38**（另有 `tests/inventory-fixture.mjs`） | — | `ls tests/unit/*.ts \| wc -l` |
| `server/`、`shared/` 的 README | **均不存在** | — | `ls server/README.md shared/README.md` |
| 已有命名规则的层 README | **4 份**（`components`/`services`/`hooks`/`types`） | — | `ls src/*/README.md` |
| `src/App.tsx` | 1779 行 | — | `wc -l` |
| `server.mjs` | 766 行 | — | `wc -l` |
| CI | **无**（无 `.github/`） | — | `ls -d .github` |
| `docs/current-state.md` 基线表记的 `server.mjs` 行数 | 762（**已漂移 4 行**） | — | 对比 `wc -l` |
| 工具版本 | ESLint **10.16.0**、typescript-eslint **8.74.0**、Node **24.23.0** | — | `node -e "console.log(require('./node_modules/eslint/package.json').version)"` |

**死导入统计脚本**（36 这个数字的复现方式）：

```js
const src = fs.readFileSync('server.mjs', 'utf8');
const body = src.replace(/import\s*\{[^}]+\}\s*from\s*['"][^'"]+['"];?/g, '');
// 对每个 import 名，在 body 里找 \bname\b；找不到即为死导入
```

核对结果：36 个死导入中，`sendWithHeaders`、`readJsonBody`、`currentSession`、`serveStatic`、`sessions`、`sessionCookie` 等经单独 `grep -c` 确认全文只出现 1 次（即 import 行本身），确为死导入。

### 孤例核查：`requireAnyPermission` 只有一个

写扫描脚本查找「被调用但未导入/未声明/非全局」的标识符，扫 `server.mjs` + `server/**`：共 21 处命中，除 `requireAnyPermission` 外**全部是误报**——SQL 的 `DATETIME(`/`VALUES(`/`app_state(`/`CHECK(`、注释词 `unavailable`/`recipient`/`reversal`/`before`、类语法 `constructor`/`super`、解构参数 `requireFundsAccount`（`server/daily-expense-payments.mjs:15` 签名里已声明）。

对照组：`server/handlers/clients.mjs:3`、`catalog.mjs:3`、`email.mjs:3`、`company-info.mjs:4` 均正确 `import { requireAnyPermission } from "../access.mjs"`（定义在 `server/access.mjs:64`，`:104` 导出）。

**这个结论两面都重要**：好消息是 `no-undef` 一条规则就够，不需要更重的机制；坏消息是「服务端零检查导致系统性风险」这个论证不成立——它只导致过一次损失，而且原因不是疏忽（见 G1）。

## 安全篇

### S1 登录零防暴破

**命中判据：③可致全站不可用（主）+ ②凭据泄露（次）。**

#### 证据

`server/handlers/auth.mjs:31-94` 的 `handleLogin` 全文无任何计数、延迟或锁定。全仓限流只存在于 `server/handlers/email.mjs:34-44`（测试邮件，5 次/10 分钟）。

`server.mjs:72-91` 的 `passwordHash` / `verifyPassword` 用 `scryptSync`，**同步阻塞事件循环**。`scryptSync` 本身提供了单次尝试的 CPU 成本，但没有上限保护时，攻击者并发打满会把整个 Node 进程卡死——这比撞库成功更直接的后果是**全站拒绝服务**。

另注意 `server.mjs:79-85`：非 `scrypt$` 前缀的凭据走**明文等值比较**，说明历史用户可能仍存明文密码（登录时 `server/handlers/auth.mjs:60-79` 会顺带升级为 hash）。这条升级路径依赖登录成功，限流上线后要确认它没有被误伤。

#### 关键前提：真实客户端 IP

`infra/oa.xinke518.com.nginx:8-15` 已配置：

```nginx
proxy_pass http://127.0.0.1:8787;
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
```

但服务端**从不读取这两个头**（全仓零命中，无 trustProxy）。后果是 `req.socket.remoteAddress` 在 nginx 后恒为 `127.0.0.1`，`server/handlers/email.mjs:34` 的限流实际是**全站共享一个计数桶**——任何人触发 5 次，全公司都发不了测试邮件。这是既有缺陷，修限流时必须一并解决。

**取值规则**：优先 `X-Real-IP`，回退 `X-Forwarded-For` 的**最右**一项，最后 `req.socket.remoteAddress`。

不能用 `X-Forwarded-For` 的最左项：nginx 的 `$proxy_add_x_forwarded_for` 是**追加**语义，最左值是客户端可任意伪造的。`X-Real-IP` 由 nginx 用 `$remote_addr` 直接覆盖写入，客户端无法影响。当前架构 nginx 是唯一入口、无 CDN，因此该信任链成立。

**这个前提不解决，S1 无法开工**：取不到真实 IP，限流就是错的，做了等于没做。

#### 改法

新建 `server/rate-limit.mjs`，导出 `createAttemptLimiter({ windowMs, maxFailures, lockMs, maxEntries })`：

- 只记**失败**，登录成功即清空该 key 的桶（避免正常用户被误锁）。
- 双维度 key：`ip:<addr>` 与 `id:<identifier>`。任一维度超限即拒绝，防止「单 IP 打多账号」与「多 IP 打单账号」两种形态。
- 滑动窗口 `windowMs = 15 分钟`、`maxFailures = 5`、`lockMs = 15 分钟`。
- **必须有 `maxEntries` 上限**（建议 5000）与 LRU 淘汰，否则就是下一个 `emailTestAttempts` 内存泄漏。
- 被锁时返回 `429` 与 `Retry-After` 头，错误文案与现有风格一致（中文、面向用户），且**不区分「用户不存在」与「密码错误」**——沿用当前 `401 Invalid credentials` 的统一口径，避免用户名枚举。

在 `handleLogin` 的 `readJsonBody` 之后、`readState` 之前插入检查；`verifyPassword` 失败分支记录失败；成功分支清空。

同时把 `server/handlers/email.mjs:34-44` 的内联限流改为复用同一模块，并接入真实 IP 提取。

#### 契约

- **inScope**：`server/rate-limit.mjs`（新建）、`server/handlers/auth.mjs`、`server/handlers/email.mjs`、`server.mjs`（`emailTestAttempts` 移除）、`tests/unit/`（新增限流单测）
- **outOfScope**：`infra/` 的 nginx 配置（已配好，不需要改）、任何前端文件
- **acceptance**：
  1. 同一 IP 连续 5 次密码错误后，第 6 次返回 `429` 且带 `Retry-After`
  2. 同一账号从不同 IP 连续 5 次错误后，第 6 次返回 `429`
  3. 登录成功后该 IP 与该账号的计数清零
  4. 窗口过期或锁定到期后可正常登录
  5. `emailTestAttempts` 的限流同样按真实 IP 计数，不再是全站共享一个桶
  6. 单测覆盖窗口过期、锁定到期、成功清零、LRU 淘汰四个分支
- **verify**：
  - 复现：232 上 `curl` 连续 6 次错误密码 → 6 次均返回 `401`（当前无任何限制）
  - 验收：同命令 → 第 6 次返回 `429`
  - 回归：把 `maxFailures` 临时改为 `1000` 后跑单测，**限流用例必须变红**；改回后全绿

**收益**：堵住撞库与 DoS；顺带修掉「一人触发、全公司禁发」的既有缺陷。
**风险**：中。限流误伤是真实风险（共用出口 IP 的公司内网可能被整体锁）。缓解：`id:` 维度独立计数，且成功即清零；`maxFailures = 5` 已在宽松侧。

### S2 加密密钥硬编码兜底

**命中判据：②可致不可逆损失（凭据泄露）。**

> ⚠️ **前提未验证**：本项的 S 级资格依赖「生产库里已存在用兜底密钥加密的密文」这一未验证假设。**若生产库无密文，本项降为 S-P1**。查证命令见下，这是实施的第 0 步。

#### 证据

`server.mjs:55`：

```js
const companyInfoEncryptionKey = createHash("sha256").update(process.env.COMPANY_INFO_ENCRYPTION_KEY || "xinke-oa-company-info-change-me").digest();
```

`.env.example` 中**没有** `COMPANY_INFO_ENCRYPTION_KEY` 这一项（已核对全文）。这意味着：任何一次忘记配环境变量的部署，都会静默地用公开字符串加密公司信息密码，且**没有任何提示**。AES-256-GCM 本身没问题，问题在密钥来源。

#### 前提核查：生产库是否存在密文

全仓 `grep 'enc\$'` 仅命中 `server.mjs` 自身的格式字符串；`data/` 目录被 `.gitignore` 覆盖且本地不存在。**当前仓库内无既有密文**。

生产库的情况**从未确认**。实施第 0 步必须先跑：

```sql
SELECT COUNT(*) FROM app_state WHERE payload LIKE '%enc$%';
```

（实际表结构与字段名以 `server/` 的存储实现为准，这里给的是语义。）

#### 改法

分两种情况：

**情况 A：生产无密文（预期）** —— 直接移除兜底：

```js
const rawKey = process.env.COMPANY_INFO_ENCRYPTION_KEY;
if (!rawKey) {
  console.error("COMPANY_INFO_ENCRYPTION_KEY is required; refusing to start with a default key.");
  process.exit(1);
}
const companyInfoEncryptionKey = createHash("sha256").update(rawKey).digest();
```

同步在 `.env.example` 补：

```
# 公司信息密码字段的 AES-256-GCM 加密密钥，必填。
# 生成：node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
COMPANY_INFO_ENCRYPTION_KEY=
```

**情况 B：生产已有密文** —— 先跑一次性重加密脚本（读旧密钥 → 解密 → 用新密钥加密 → 写回），确认全部转换成功后再移除兜底。脚本放 `scripts/`，并在 `docs/production-database-maintenance.md` 记录执行步骤。

**不要**采用「保留旧密钥作解密 fallback」的折中方案：那等于把兜底永久留在代码里，只是换了个位置。

#### 契约

- **inScope**：`server.mjs`（密钥读取段）、`.env.example`、情况 B 时新增 `scripts/reencrypt-company-info.mjs`、`docs/production-database-maintenance.md`
- **outOfScope**：加解密算法本身（AES-256-GCM 无问题）、`server/access.mjs` 的字段级权限
- **acceptance**：
  1. 未设 `COMPANY_INFO_ENCRYPTION_KEY` 时进程**启动失败**，错误信息明确指名字段
  2. 设置后正常启动，公司信息密码加解密往返一致
  3. `.env.example` 含该变量及生成命令
  4. 情况 B 时，重加密脚本执行后旧密钥无法解出的密文数为 0
- **verify**：
  - 复现：`env -u COMPANY_INFO_ENCRYPTION_KEY npm run api` → 当前能正常启动（证明兜底生效）
  - 验收：同命令 → 退出码非 0 且 stderr 含 `COMPANY_INFO_ENCRYPTION_KEY is required`
  - 回归：在 `server.mjs` 里把 `if (!rawKey)` 临时改成 `if (false)`，**启动用例必须变红**；改回后全绿

**收益**：消除静默降级到公开密钥的路径；`.env.example` 补全后新部署不会踩坑。
**风险**：中。`process.exit(1)` 会让缺环境变量的部署**直接起不来**——这是刻意的 fail-fast，但必须在发布说明里写清楚，否则会被当成「部署脚本坏了」。

### S-P1-1 会话 Cookie 无 `Secure`

`server/session.mjs:9` 的 Cookie 未设 `Secure`，在 http 下也能下发。生产环境经 nginx 走 https，应加 `Secure`；本地 http 需按 `NODE_ENV` 分支。

未命中任何 S 判据（无既有泄露证据，且 Cookie 本身已是 `HttpOnly`），故列 P1。

### S-P1-2 `emailTestAttempts` 永不回收

`server.mjs:54` 的 `emailTestAttempts` 是普通 `Map`，只增不减；`server/handlers/email.mjs:36-44` 从不清理过期项。长跑进程会缓慢泄漏。

**随 S1 一起做**（并入 `rate-limit.mjs` 的 LRU 淘汰），不单独成票。

## 规范篇

### G1 服务端零静态检查

**命中判据：缺口已被实证致损。**

#### 证据：一个已上线的生产缺陷

`server/handlers/auth.mjs:165`：

```js
requireAnyPermission(state.payload, session.userId, ["users"]);
```

而该文件的导入区 `server/handlers/auth.mjs:1-4` 只有：

```js
import { randomUUID } from "node:crypto";
import { send, sendUnauthorized, sendWithHeaders, readJsonBody } from "../http.mjs";
import { currentSession, sessions, sessionCookie } from "../session.mjs";
import { permissionSet, publicUser } from "../access.mjs";
```

`requireAnyPermission` **从未被导入**。ESM 下这是运行时 `ReferenceError`，不是类型问题。

- 触发路径：`server/router.mjs:29` 的 `RESET_PASSWORD_PATTERN` → `server/router.mjs:56` → `handleResetPassword`；前端调用点 `src/hooks/usePermissionAdminDomain.ts:303`。
- 后果：**管理员重置任意用户密码 100% 失败**。异常被 `server/handlers/auth.mjs:193-197` 的 catch 吞成 `400 {"error":"Password reset failed"}`，前端只显示「密码重置失败」，无堆栈。
- 引入提交：`1578c9a refactor(server): table-driven router, extract remaining handlers (#20)`（2026-11-30）。拆分前 `server.mjs:30` 有完整导入，拆分时漏带。
- 为何没被拦住：`grep -rln "reset-password\|handleResetPassword" tests/` **零命中**，无测试覆盖；服务端又不在任何静态检查范围内。
- 该缺陷存活 8 天，`npm run gate` 全程绿灯。

#### 证据：漏网的真正原因不是疏忽

`eslint.config.mjs:4-5` 的注释写着：

```
// - 只 lint src/**（前端 TS/TSX）。服务端 .mjs 由 scripts/check-size.mjs 与
//   scripts/check-boundaries.mjs 覆盖，避免 ESLint 对 CommonJS/ESM 混合产生噪音。
```

**这条注释是错的。** 实测两个脚本的实际覆盖面：

| 脚本 | 实际检查什么 |
| --- | --- |
| `scripts/check-size.mjs` | 只检查行数上限，全文只有 `process.exit(1)` 一处退出逻辑 |
| `scripts/check-boundaries.mjs` | 只管 5 条 import 方向规则：`types-no-runtime`、`shared-pure`、`server-no-src`、`server-no-entry-cycle`、`layer-direction` |

**两者都不检查未定义标识符。**

所以缺陷漏网不是「没人想到」——是**有人想到了、判断为已被覆盖、并把这个判断写进了配置注释**。这比「零检查」严重得多：错误假设被文档化后，下一个人读到会继续相信它。

**因此 G1 不只是「补检查」，还必须删掉这条假注释。** 只补检查不删注释，等于留着下一次误判的种子。

#### 5 个 tsc 错误的完整清单

`checkJs: true` 只报 5 个错误，其中第 2 个正是上面的生产缺陷。

| # | 位置 | 错误 | 性质 |
| --- | --- | --- | --- |
| 1 | `server/daily-expense-payments.mjs:37` | `TS2365`：`>` 不能用于 `number` 与 `string \| number` | 元组推断问题，非运行时缺陷 |
| 2 | `server/handlers/auth.mjs:165` | `TS2304`：找不到 `requireAnyPermission` | **生产缺陷** |
| 3 | `server/router.mjs:67` | `TS2554`：期望 0-2 个参数，给了 3 个 | 接口漂移，运行时无害 |
| 4 | `server/uploads.mjs:75` | `TS2538`：`string[]` 不能作为索引类型 | 元组推断问题 |
| 5 | `server/uploads.mjs:76` | `TS2345`：`string \| string[]` 不能赋给 `string` | 同源，与第 4 条一并消除 |

第 1 条：`server/daily-expense-payments.mjs:36` 的 `[['expenseType', '费用类型', 100], ...]` 被推成 `(string | number)[][]`，`limit` 因此是 `string | number`。加 `/** @type {[string, string, number][]} */` 即可。

第 4、5 条同源：`server/uploads.mjs:49-72` 的 `collections` 是字面量数组，每项形如 `["customerInfos", ["info", ...]]`；`checkJs` 下 TS 把外层推成 `(string | string[])[]` 而非 `[string, string[]][]`，于是 `for (const [key, permissions] of collections)` 里 `key` 是联合类型。给 `collections` 加 `/** @type {[string, string[]][]} */` 一处注解同时消掉两个错误。

第 3 条是真实的接口漂移：`server/router.mjs:67` 写 `handler: (req, res, pathname, match, deps) => handleUploadCreate(req, res, deps)`，多传了 `deps`，而 `server/handlers/uploads.mjs:16` 的签名是 `function handleUploadCreate(req, res)`。运行时 JS 忽略多余实参所以无害，但说明拆分时该 handler 的依赖装配没跟上。**修法**：去掉调用处的 `deps`（当前 handler 内部不依赖它）。

#### 改法

**第一步：新建 `tsconfig.server.json`**

```json
{
  "compilerOptions": {
    "allowJs": true,
    "checkJs": true,
    "noEmit": true,
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": false,
    "skipLibCheck": true,
    "types": ["node"]
  },
  "include": ["server/**/*.mjs", "server.mjs", "shared/**/*.mjs"]
}
```

`strict: false` 是刻意的：`shared/` 被前端复用，开 `strict` 会把前端问题一起拖进来。先用 `checkJs` 拿到「未定义标识符 + 参数个数 + 明显类型冲突」这三类最高价值信号。

**第二步：`package.json` 脚本，并消除重复定义**

新增 `"typecheck:server": "node node_modules/typescript/bin/tsc -p tsconfig.server.json"`。

同时把 `gate` 里内联的 `node node_modules/typescript/bin/tsc -b` 改为 `npm run typecheck`——`package.json` 已有 `"typecheck": "node node_modules/typescript/bin/tsc -b"`，同一命令现在有两处定义，再加 `typecheck:server` 就是三处。改一处忘另一处必然漂移。

`gate` 的语义完全不变（还是跑 `tsc -b`），只是不再重复写命令。

**第三步：`eslint.config.mjs` 增加 server 段，并删除错误注释**

- 新增一段 `files: ["server/**/*.mjs", "server.mjs", "shared/**/*.mjs"]`，`globals: { ...globals.node }`，`sourceType: "module"`。
- 规则起步值：`no-undef: "error"`（这条直接防住本次事故）、`no-unused-vars: ["warn", { args: "after-used", argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none", ignoreRestSiblings: true }]`。
- `ignoreRestSiblings: true` 是必需的：`server/access.mjs:7` 与 `:13` 用的是解构省略模式（`const { password, passwordHash: ignoredHash, ...safe } = user;`），不开这项会有 17 条误报（61 → 44 的差额）。
- 44 条 warning 里，除 `server/uploads.mjs:23` 的 `'mime'` 是真未用参数外，其余多为解构省略的残留；先以 warn 存在，不阻塞门禁。
- **删除 `eslint.config.mjs:4-5` 的错误注释**，改为如实描述：服务端此前由 `check-size`（行数）与 `check-boundaries`（import 方向）覆盖，二者都不检查未定义标识符，因此本段补上 `no-undef`。

**第四步：清理 36 个死导入**

`server.mjs` 在 #20 拆分后，`handleLogin`、`handleLogout`、`handleMe`、`handleChangePassword`、`handleResetPassword`、`handleEmailStatus`、`handleEmailTest`、`handleCompanyInfoPassword`、`handleDeleteClient`、`handleInventoryRoutes`、`handleFundsRoutes`、`handleCustomerReceipts`、`handleCostPayments`、`handlePayroll`、`handleCustomerInvoiceSuppliers`、`handleStateGet`、`handleUploadRead`、`handleUploadCreate`、`handleUploadDelete`、`handleBorrowingRoutes` 等 36 个标识符只出现在 import 行本身（`server/router.mjs` 各自独立导入）。这些不是「暂时不用」，是纯残留，应删除。

收益：**766 → 753 行**（可整行删除的 import 行共 13 行，实测确认；另有 `publicUser`、`permissionSet`、`attachmentPermission` 三个名字需从仍有活导入的行中摘除）。收益本身很小，真正的价值是让 `no-unused-vars` 在服务端有信号价值——37 条噪音会淹没真问题。

#### 裁决解锁说明

`docs/module-boundaries.md:53` 有一条既有裁决：

> **ESLint 暂不覆盖 `server/*.mjs`**。理由：无类型、`js.configs.recommended` 会产生大量 `no-undef` 噪声；server 侧由 `check-size` 与 `check-boundaries` 管。要恢复，需要先配 `globals.node` 与一批评规则，属独立票。

**本项是在执行这条裁决的解锁条款，不是推翻它。** 解锁条件「配 `globals.node` 与一批评规则」正是第三步要做的。

但该文件开头另有硬要求（`:3-5`）：

> 改规则必须同时改这两处、同一提交；只改一处视为未完成。

因此有一条**必须遵守的提交约束**：

> **实施本项时，`eslint.config.mjs`、`docs/module-boundaries.md:53`、`scripts/check-boundaries.mjs` 必须在同一提交内一起改。** 只改 ESLint 配置不改 `module-boundaries.md`，即违反该文件第 3–5 行。

#### 契约

- **inScope**：`tsconfig.server.json`（新建）、`package.json`（脚本）、`eslint.config.mjs`、`server.mjs`、`server/router.mjs`、`server/handlers/auth.mjs`、`server/daily-expense-payments.mjs`、`server/uploads.mjs`、`docs/module-boundaries.md`、`scripts/check-boundaries.mjs`、`tests/unit/`（重置密码单测）
- **outOfScope**：`tests/` 的 tsc 接入（G2 的第二步）、开启服务端 `strict`、`server/` 目录结构调整（G3）
- **acceptance**：
  1. `npm run typecheck:server` 退出码 0
  2. `npm run lint` 0 error
  3. `requireAnyPermission` 已导入，重置密码全链路可用
  4. `eslint.config.mjs:4-5` 的错误注释已删除并改为如实描述
  5. `gate` 内不再内联 `tsc -b` 命令，改为调用 `npm run typecheck`
  6. `docs/module-boundaries.md:53` 已更新为「已覆盖」并注明解锁依据
  7. 新增 `tests/unit/resetPassword.spec.ts`，覆盖重置密码全链路
- **verify**：
  - 复现：`curl -X POST .../api/auth/reset-password` → `400 {"error":"Password reset failed"}`
  - 验收：同命令 → `200`；新密码可登录；旧密码失效
  - 回归：**临时删掉 `server/handlers/auth.mjs:3` 导入中的 `requireAnyPermission`，`npm run gate` 必须变红**（`no-undef` 与 `TS2304` 任一拦截即可）；恢复后全绿

**收益**：这一类缺陷不再可能存活。**这条回归命令是本方案最重要的一条验证**——它是唯一能证明「门禁真的能拦住这类问题」的方式。
**风险**：低。5 个错误里 4 个是纯类型标注，1 个是生产缺陷（本来就要修）。

### G2 `tests/` 无 lint

**命中判据：缺口存在但未致损。** 排 G1 之后，因为 G1 已经害过一次，G2 还没有。

#### 证据

`eslint.config.mjs:32` 的 `IGNORES` 里有 `"tests/**"`，自 `1624b80 chore(gate): 立 ESLint 与分层 import 边界检查（#01 #06 #08）` 起就在，**无任何注释解释为什么排除**。

实测成本：对齐 src 现有规则只需 **2 warning**：

- `tests/e2e/funds-accounts.spec.ts:852` `'ledger' is assigned a value but never used`
- `tests/unit/rejectedPaymentDelete.spec.ts:3` `'reconcileFundsHistory' is defined but never used`

tsc 的情况完全不同：沿用项目 `tsconfig.json`（`{"extends":"./tsconfig.json","include":["tests"]}`）时 `strict: true` 是 **786 error**，`strict: false` + `noImplicitAny: false` 仍 **161 error**。主要来源是 `TS7006`（374，隐式 any 参数）与 `TS7016`（168，缺声明文件，主要是 `tests/inventory-fixture.mjs` 没有 `.d.ts`）。

**这两个数字只在上述配置下成立**：换自建的 `strict` 配置（不 extends 项目 `tsconfig.json`）实测得 765，加 `jsx`+`lib`+`allowJs` 得 586。复现时必须用同一配置，否则会得出不同结论——这也是本方案要求每个数字都带配置的原因（见「实测基线」）。

结论：**ESLint 现在就能上，tsc 需要单独处理**。

#### 改法（分两步）

**第一步（本轮做）**：从 `eslint.config.mjs:32` 的 `IGNORES` 中移除 `"tests/**"`，新增一段：

```js
{
  files: ["tests/**/*.{ts,tsx}"],
  extends: [js.configs.recommended, ...tseslint.configs.recommended],
  languageOptions: { globals: { ...globals.node, ...globals.browser } },
  rules: {
    "@typescript-eslint/no-explicit-any": "off",
    "@typescript-eslint/no-unused-vars": ["warn", { args: "after-used", argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none", ignoreRestSiblings: true }],
    "max-lines": ["error", { max: 1200, skipBlankLines: true }],
  },
}
```

`tests/` 里还有 `.mjs`（如 `tests/inventory-fixture.mjs`），需另加一段 `files: ["tests/**/*.mjs"]` 走 `js.configs.recommended` + node globals。

顺手清掉那 2 条 warning，让 tests 从第一天起就是 0/0。

**第二步（后续票）**：tsc 覆盖。`161 error` 的收敛路径是「先补 `.d.ts` 消除 `TS7016`，再逐目录开 `noImplicitAny`」，属于独立工作量，不在本轮。折中做法是建 `tsconfig.tests.json`（`strict: false`、`noImplicitAny: false`、`noEmit: true`）并先以**非阻塞**方式（单独脚本，不进 `gate`）跑，观察错误数趋势。

#### 与 `#05` 裁决的边界（重要）

`docs/current-state.md` 记着：

> E2E 未进 `gate`；是否纳入仍待决策（`#05` 裁决为「发布前必跑、不进 gate」）。

**G2 只做静态检查覆盖，完全不动 E2E 的执行时机。** 它不改变 `npm run gate` 会跑什么测试，只改变 `npm run lint` 会检查哪些文件。把 G2 读成「把 E2E 塞进 gate」是误读，与 `#05` 裁决无关。

#### 契约

- **inScope**：`eslint.config.mjs`、`tests/e2e/funds-accounts.spec.ts:852`、`tests/unit/rejectedPaymentDelete.spec.ts:3`
- **outOfScope**：`tsconfig.tests.json`（第二步）、`npm run gate` 的执行内容（不得加入任何测试执行）、`playwright.config.ts`
- **acceptance**：
  1. `eslint.config.mjs` 的 `IGNORES` 不再含 `"tests/**"`
  2. `npm run lint` 0 error / 0 warning
  3. `npm run gate` 的执行项与改动前**完全一致**（不新增任何测试执行）
  4. `.ts` 与 `.mjs` 两类测试文件都被覆盖
- **verify**：
  - 复现：`npm run lint` 当前跳过 `tests/`（在某个 spec 里写 `undefinedVar` 后 lint 仍绿）
  - 验收：同一处 `undefinedVar` → `npm run lint` 报 `no-undef`
  - 回归：保留那处 `undefinedVar` 跑 `npm run gate`，**gate 必须变红**；删除后全绿

**收益**：测试代码从此受 lint 约束。本次生产缺陷之所以没被测出，一半原因就是测试文件本身没人检查。
**风险**：低。实测只有 2 条 warning。

### G3 缺 `server/` 与 `shared/` 的层内规则，以及跨层命名约定

**命中判据：纯规则缺失，未致损。**

#### 证据：原方案的说法是错的，必须先纠正

原方案 5.1 称「函数命名规范零文档」，依据是 `grep "命名规范\|naming convention\|函数命名"` 零命中。**这个结论不成立**——它用错了关键词。换成「命名」即命中四条既有规则：

| 位置 | 内容 |
| --- | --- |
| `src/services/README.md:16-20` | 独立 `## 命名` 节：`*Query`=列表筛选排序分页汇总（纯函数）；`*Command`/`*Api`=服务端命令与请求封装；`*Registry`/`*State`=状态注册表与快照 |
| `src/components/README.md:15` | 按领域命名：`Customer*`/`Funds*`/`Inventory*`/`Borrowing*`/`Payroll*`；`:3` 「`ui/` 下是跨页公共件，其余按业务命名」 |
| `src/types/README.md:16` | 禁止泛名：「类型名即领域名，避免 `Item`/`Data`/`Info`，仓库内已有 `RecordItem`/`RecordData` 的历史包袱，新类型不要复制」 |
| `docs/README.md:82` | 写入规则第 5 条：`src/components`、`src/services`、`src/hooks`、`src/types` 各有一份 README，是该层的写法规则；改这一层时同提交更新对应 README |

所以命名规范**不是零文档，是四份层内规则已经存在**。

**真正的缺口只有两个**：

1. `server/` 与 `shared/` **没有 README**（全仓 9 份 README 里没有这两份），而它们是两个独立层
2. **跨层约定没有成文处**：`handle<Resource><Action>`、`require<X>`/`has<X>`、`use<Domain>` 这些跨越「哪一层用哪个前缀」的规则，不属于任何单层 README

#### 改法

**分两处写，边界是「层内 vs 跨层」**：

**A. 补两份层内 README**（`server/README.md`、`shared/README.md`）

只写该层内部的写法规则，格式对齐已有四份 README（用途一句话 + 文件清单 + 规则）。`server/README.md` 至少覆盖：

- 目录约定：`server/handlers/` 放路由处理器（`handle<Resource><Action>`，导出即处理器）；根目录放领域命令与共享设施
- 依赖约束：不得 import `server.mjs`（`server-no-entry-cycle` 已有脚本强制）
- 新增 handler 的步骤：在 `server/router.mjs` 表里加一行 + 写 handler + 从 `../access.mjs` 按需导入权限判定

`shared/README.md` 至少覆盖：

- `.mjs` + `.d.mts` 成对
- 不得依赖 `src/` 或 `server/`（`shared-pure` 已有脚本强制）
- 被前端与服务端共用，因此**不开 `strict`**（与 G1 的 `strict: false` 呼应，写明理由）

**B. 在 `docs/module-boundaries.md` 增设「跨层命名约定」一节**

**只写跨层的**，不重复任何已有 README 的内容：

| 约定 | 适用层 | 实例 |
| --- | --- | --- |
| `handle<Resource><Action>` | `server/handlers/*.mjs` | `handleResetPassword` |
| `require<X>` 抛错 / `has<X>` 返布尔 | `server/*.mjs` 权限判定 | `requireAnyPermission`、`hasAnyPermission` |
| `<domain><Entity>View` 只读无副作用 | 服务端视图投影 | `receiptReviewView`、`borrowingRecordsView` |
| `use<Domain>` / `use<Thing>State` | `src/hooks/` | `useAppState`、`usePaginationState` |
| `is`/`has`/`can`/`should` 前缀 | 全仓布尔值 | `canReadAllocatedInvoice` |

**判定规则（写进该节，避免下次再犯）**：**层内规则写在该层 README，跨层约定才写 `module-boundaries.md`。** 任何一条规则只能有一处真源。

#### 契约

- **inScope**：`server/README.md`（新建）、`shared/README.md`（新建）、`docs/module-boundaries.md`（新增一节）、`docs/README.md`（登记）
- **outOfScope**：`src/components`/`services`/`hooks`/`types` 四份已有 README 的内容（不得复制）、`server/` 目录结构调整（G3 只管文档，不动文件）
- **acceptance**：
  1. `server/README.md` 与 `shared/README.md` 存在，各含用途、目录/文件说明、规则三部分
  2. `docs/module-boundaries.md` 的跨层命名节**不含**任何已存在于四份 README 的内容
  3. 「层内 vs 跨层」判定规则已写入
  4. 原方案「命名规范零文档」的错误说法已从本文删除，并记录用错关键词这个方法论教训
- **verify**：
  - 复现：`ls server/README.md shared/README.md` → 两者均不存在
  - 验收：两者存在且内容不与其他 README 重复
  - 回归：`grep -c "use<Domain>" docs/module-boundaries.md src/hooks/README.md` → **只允许一处为 1，另一处为 0**（证明没有形成两处真源）

**收益**：新人（含 agent）有据可查，不必靠模仿。
**风险**：零（纯文档）。

### G4 `src/components/` 根平铺 81 个 `.tsx`

**命中判据：纯规则缺失，未致损。**

#### 证据

`src/components/` 根目录有 **81 个 `.tsx`**，子目录只有三个：`modals/`（4）、`pages/`（15）、`ui/`（8）。

多数根文件是业务页面或面板（`BorrowingPage.tsx`、`InventoryPanel.tsx`、`CustomerDirectoryPanel.tsx` 等），却与通用组件平级。`docs/README.md:82` 规定 `src/components/README.md` 是该层写法规则，但该文件目前只说了「按领域命名」，没说「放哪个子目录」。

#### 改法（只落规则，不迁移）

在 `src/components/README.md` 补一节「目录归属」：

| 目录 | 放什么 |
| --- | --- |
| `pages/` | 整页视图（一页一文件，由 `PageAssembly` 装配） |
| `panels/`（**新建**） | 页内区块、可复用的业务面板 |
| `modals/` | 弹窗 |
| `ui/` | 无业务语义的基础组件（按钮、输入、工具栏） |
| 根目录 | **只保留**跨页复用的复合组件 |

**本轮不做迁移**。理由：81 个文件的批量移动会产生巨大 diff，与 G1/S1 的修复混在一起会毁掉可审查性。迁移按文件逐批进行，每次迁移同提交更新 import 路径——`scripts/check-boundaries.mjs` 已有分层规则，迁移后应能自动校验。

#### 契约

- **inScope**：`src/components/README.md`
- **outOfScope**：任何 `.tsx` 文件的实际移动（本轮零迁移）、`scripts/check-boundaries.mjs`（现有规则已够）
- **acceptance**：
  1. `src/components/README.md` 含目录归属表，五类目录各有明确定义
  2. 明确写出「根目录只保留跨页复用的复合组件」
  3. 明确写出「本轮不迁移」，避免读者误以为要一次搬完
- **verify**：
  - 复现：`ls src/components/*.tsx | wc -l` → 81，且 README 无归属规则
  - 验收：README 含归属表；`git diff --stat` 显示本轮**零 `.tsx` 移动**
  - 回归：`git diff --name-only -- 'src/components/*.tsx'` → **必须为空**（证明没顺手迁移）

**收益**：新增组件有明确去处，根目录不再继续膨胀。
**风险**：零（纯文档）。

### G-P1-1 `docs/current-state.md` 不可信

该文件自称「唯一的状态真源」，但存在两处问题：

1. **自相矛盾**：`:9` 记 2026-12-08 采集「ESLint 0 error / 0 warning」，同一文件「已知未完成」第 4 条却写「`lint` 有既有 warning 待清零」。两者必有一处过时。
2. **行数漂移**：基线表记 `server.mjs` 762 行，实测 766 行（漂移 4 行）。

**修法**：重新跑一次 `npm run gate` 取真实输出，逐项更正；删掉或修正「已知未完成」里那条 warning 描述。这不是「顺手改个数字」——一个自相矛盾的真源会误导后续所有判断。

### G-P1-2 一份历史快照仍被列在「当前真源」

**核实后的真实情况与本文原稿的表述不同，按核实结果写**：

| 文档 | README 分区 | 是否算问题 |
| --- | --- | --- |
| `docs/audit-2026-12-01.md` | `docs/README.md:12`，**「当前真源」分区** | **是**。它是 2026-12-01 的单日快照，被列进「当前真源」与 `current-state.md`、`GLOSSARY.md` 并列 |
| `docs/optimization-review-2026-12-05.md` | `docs/README.md:64`，**「设计与研究」分区** | **否**。它不在「当前真源」分区，作为历史评估记录留在研究分区是合理的 |

所以只有 `audit-2026-12-01.md` 一处需要处理。

**但处理方式不是简单归档。** `docs/README.md:12` 对它的描述是「`npm run audit:hi` 的首次数据与**口径说明**，数字冲突时以它和 current-state 的最新一次为准」。这句话把两件事捆在了一起：

- **数字**（首次 `audit:hi` 数据）——确实已被 `current-state.md` 取代
- **口径说明**（`audit:hi` 这个指标怎么算、算什么）——**这是 `current-state.md` 里没有的**，归档会把它一起埋掉

`current-state.md` 只是数字真源，不是**指标口径**真源。直接归档会丢掉口径说明，而这个仓恰好有 `npm run audit:hi` 这个脚本需要口径。

**修法（二选一，实施时定）**：

- **A（推荐）**：把「口径说明」部分抽进 `docs/current-state.md` 或 `docs/README.md` 的命令说明，然后 `audit-2026-12-01.md` 整体移入 `docs/archive/`，`:12` 行改为指向归档
- **B**：保留该文件在 `docs/` 根，但把它从「当前真源」分区移到「设计与研究」分区，与 `optimization-review-2026-12-05.md` 同类

依赖核查（已做）：除 `docs/README.md` 与本文外，**无任何文档引用 `audit-2026-12-01.md`**（`grep -rn "audit-2026-12-01" --include="*.md"`，排除 `archive/` 与 `node_modules`），因此移动不会断链。

## 实施顺序

按「**可立即执行且收益确定**优先」排，而不是按后果严重度机械排：

| 序 | 项 | 依赖 | 估时 | 说明 |
| --- | --- | --- | --- | --- |
| 1 | 修 `requireAnyPermission` 导入 + 补重置密码单测 | 无 | 0.5h | **止血**：唯一可立即执行、收益 100% 确定的项 |
| 2 | 查生产库是否存在 `enc$` 密文 | 无（需授权） | 0.2h | **S2 的前提**，结果决定 S2 是 S 还是 S-P1 |
| 3 | S1 真实 IP 提取 + `rate-limit.mjs` + 登录接入 | 序 1 | 3h | 卡在 IP 前置上，必须先在代码里落地真实 IP |
| 4 | G1 剩余：`tsconfig.server.json` + 清 5 error + server ESLint + 36 死导入 + 删假注释 | 序 1（第 2 个 error 即序 1） | 3.5h | 含 `module-boundaries.md:53` 与 `check-boundaries.mjs` 同提交更新 |
| 5 | G2 `tests/` 纳入 ESLint + 清 2 warning | 无（可与序 4 并行） | 1h | 不动 E2E 时机 |
| 6 | S2 密钥 fail-fast + `.env.example` | 序 2 | 1h | 情况 B 需额外写重加密脚本 |
| 7 | S-P1-1 Cookie `Secure` | 序 3（同一文件） | 0.3h | |
| 8 | G-P1-1 `current-state.md` 更正 | 序 4、5 完成后 | 0.3h | 必须取真实命令输出 |
| 9 | G-P1-2 `audit-2026-12-01.md` 移出「当前真源」 | 序 8 | 0.5h | 先抽出口径说明，再决定归档或换分区 |
| 10 | G3 两份层内 README + 跨层命名约定 | 无 | 1.5h | 纯文档 |
| 11 | G4 `components` 目录归属规则 | 序 10 | 0.5h | 纯文档，零迁移 |

**批次建议**：

- **序 1** 单独提交（止血，独立回滚点）
- **序 3** 单独提交（动运行时行为，需独立回滚）
- **序 4–5** 一个批次（都属「让门禁能拦住这类问题」）
- **序 6** 单独提交（动启动行为）
- **序 7–9** 一个批次（都属收尾更正）
- **序 10–11** 一个批次（纯文档）

**S-P1-2（`emailTestAttempts` 泄漏）不单独排期**，随序 3 一起做。

每批完成后按 `AGENTS.md` 要求：`npm run gate` 全绿、更新 `docs/current-state.md` 基线数字（带日期、只取命令输出）、新文档登记进 `docs/README.md`。

## 明确不做

- **不引入 CI**。当前无 `.github/`，门禁落在 npm scripts 是本仓既定选择。加 CI 需要先决定托管平台与凭据管理，属独立决策。
- **不做 `tests/` 的 tsc 全量接入**。161 error 的收敛是独立工作量，本轮只上 ESLint（G2 第二步另立票）。
- **不做 `src/components/` 批量迁移**。只落规则（G4），迁移按文件逐批进行。
- **不开启服务端 `strict`**。`shared/` 被前端复用，开 strict 会牵连前端；先用 `checkJs` 拿高价值信号。
- **不把 E2E 加入 `gate`**。`#05` 裁决为「发布前必跑、不进 gate」，本方案不翻案（见 G2 的边界说明）。
- **不改 `server/` 目录结构**。`server/` 根平铺 45 个 `.mjs` 是事实，但拆分属独立工作量；G3 只补文档，不动文件。

## 验证方式汇总

| 项 | 复现命令 | 验收命令 | 回归命令（必须反向） |
| --- | --- | --- | --- |
| 生产缺陷修复（序 1） | 232 上管理员重置密码 → `400` | 同操作 → `200`；新密码可登录 | 删掉导入后 `npm run gate` 必须红 |
| server tsc（G1） | `npm run typecheck:server` → 5 error | 退出码 0 | 删掉任一 handler 的 import 后必须报 `TS2304` |
| server ESLint（G1） | `npm run lint` → 1 error | 0 error | 写一个未定义变量后必须报 `no-undef` |
| 假注释已删（G1） | `grep "由 scripts/check-size.mjs 与" eslint.config.mjs` → 命中 | 零命中 | — |
| tests ESLint（G2） | spec 里写 `undefinedVar` → lint 仍绿 | lint 报 `no-undef` | 保留该变量跑 `gate` 必须红 |
| 登录限流（S1） | 6 次错误密码 → 6 次 `401` | 第 6 次 `429` + `Retry-After` | `maxFailures=1000` 时限流用例必须红 |
| 真实 IP（S1） | `email.mjs` 限流全站共享一桶 | 按 IP 独立计数 | 删掉 IP 提取后限流用例必须红 |
| 密钥 fail-fast（S2） | `env -u COMPANY_INFO_ENCRYPTION_KEY npm run api` → 正常启动 | 启动失败，stderr 含字段名 | `if (!rawKey)` 改 `if (false)` 后启动用例必须红 |
| 命名真源唯一（G3） | 跨层约定只写在 `module-boundaries.md` | 四份层内 README 无重复内容 | `grep` 同一约定不得两处命中 |
| 零迁移（G4） | — | README 含归属表 | `git diff --name-only -- 'src/components/*.tsx'` 必须为空 |
| 全量回归 | — | `npm run gate` 退出码 0 | `docs/current-state.md` 数字与命令输出逐项一致 |
