# 01: 止血——管理员重置密码恢复可用

Type: work
Status: resolved
Blocked by: none
Close reason: 缺陷已修复并有反向验证的回归测试保护；232 门禁全绿。已知遗留：本次只修「漏导入」这一处具体缺陷，未给服务端加静态检查——同类缺陷（调用未导入的函数）仍可能被 catch 吞掉，直到 #03 接入 `checkJs` 才具备拦截能力；`requireAnyPermission` 的孤例核查结论（全仓仅此一处调用）记在方案文档「孤例核查」节，不是本票产物。

## What to build

管理员在用户管理页对任意用户点击「重置密码」并提交新密码时，从现在的返回 400「密码重置失败」变为返回 200，新密码可以正常登录、旧密码失效。附带一条覆盖该全链路的自动化测试，使这个功能今后被破坏时门禁会变红。

## Acceptance criteria

- [x] 管理员对任意用户执行重置密码，接口返回 200 而非 400
- [x] 重置后新密码可成功登录，旧密码登录失败
- [x] 新增的自动化测试覆盖「管理员登录 → 重置他人密码 → 用新密码登录」全链路
- [x] 新增的测试在修复前会失败、修复后通过（反向验证）
- [x] 门禁全绿

## Comments

### local — 2026-12-08T05:23:38.418Z
## 落地记录（2026-12-08）

**修复**：`server/handlers/auth.mjs:4` 补上 `requireAnyPermission` 导入。缺陷成因是 1578c9a（#20）外提 handler 时漏导入，`handleResetPassword` 内调用即抛 ReferenceError，被 catch 吞成 400「密码重置失败」。

**顺带重构**：把 `passwordHash` / `verifyPassword` / `validPassword` 从 `server.mjs` 抽到 `server/passwords.mjs`。理由——测试初版为绕开「import server.mjs 会启动服务」而复刻了这三个函数的语义，测到的是替身而非真实 scrypt，「全链路」名不副实；抽出后路由与测试共用同一实现，语义不会悄悄分叉。`server.mjs` 766→735 行，crypto import 随之收窄（`scryptSync`/`timingSafeEqual` 已无其他用途）。

**测试**：新增 `tests/unit/passwordReset.spec.ts`，真实 HTTP + 真实 `createRouter` + 真实 auth handler，仅把 `readState`/`writeState` 换成内存实现。两条用例：
- 管理员登录 → 重置他人密码（200）→ 新密码登录 200 / 旧密码 401
- 无 `users` 权限的文员被 403 拒绝，且目标用户旧密码仍可登录

**反向验证**（在 232 执行）：临时移除 import 后 `Test Files 1 failed / Tests 2 failed (2)`；恢复后 `Tests 2 passed (2)`。修复前第二条用例期望 403 实际拿到 400，恰好印证 ReferenceError 在权限判断之前抛出。

**门禁**（232 实测，退出码 0）：ESLint 0 error / 0 warning、`tsc -b` 0 error、166 文件 917 项通过 + 1 跳过、check-size 329、check-boundaries 308、check-ui 通过。

验收 5 条全部满足。

### local — 2026-12-08T05:34:55.909Z
## 补充：232 真实环境验收 + 测试盲区修正

**真实环境验收**（232，临时实例 18999 端口，使用生产库副本，未触碰 8788 长期服务与生产库）：
1. 管理员登录 `admin/admin123` → 200
2. 管理员重置 `u3`（荀勉）密码 → 200，返回 `mustChangePassword: true`
3. 新密码登录 → 200
4. 旧密码登录 → 401

**发现并修正的测试盲区**：验收时发现接口路径参数是 **userId**（`u3`），不是 username（`xunmian`）。而原测试 fixture 里 `id` 和 `username` 都是 `target`，这层歧义没有任何断言约束——若 handler 误用 username 查找，测试照样全绿。已改为 `{ id: 'u3', username: 'target' }` 并断言返回值同时含两者，提交 `5847e04`。

**顺带确认的两处行为**（原先未记录，实测得知）：
- 登录接口的标识字段名是 `identifier`（可为 username/email/phone），不是 `username`。
- `validPassword` 要求长度 ≥8 且 4 类字符（小写/大写/数字/符号）命中 ≥3 类；`newpass2026` 因只有两类被拒，`Newpass2026` 通过。

**提交**：`6105983`（缺陷修复 + 抽取 passwords.mjs + 新增测试）、`5847e04`（测试盲区修正），均已推送 origin/main。232 与门禁均全绿：166 文件 917 项通过 + 1 跳过。
