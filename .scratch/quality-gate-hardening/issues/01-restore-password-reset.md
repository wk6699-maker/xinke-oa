# 01: 止血——管理员重置密码恢复可用

Type: work
Status: resolved
Blocked by: none
Close reason: 缺陷已修复并有反向验证的回归测试保护；232 门禁全绿。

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

