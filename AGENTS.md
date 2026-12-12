## 铁律

- **232** 指 `10.1.5.232`（`mx.mailtest.xinke518.com`，登录用户 `wangke`；本机别名 `xinke-232`，已配置免密，`ssh xinke-232` 直达）。文档、脚本与对话中的「232」一律指这台服务器。
- **所有测试与真实场景模拟都在 232 上执行**：单元、集成、E2E 测试，以及任何需要模拟真实运行环境的验证（邮件收发、部署、外部依赖联调等），一律在 232 内实现并跑通。本机只负责编辑代码与下发命令，不承担运行环境。下发入口：`ssh xinke-232 '<command>'`。
- **测试口令**：测试与本地预览一律用账号 `admin` / 口令 `admin123`。E2E 通过 `TEST_PASSWORD` 读取（用例里的账号名硬编码为 `admin`，仅在 `TEST_USERNAME` 可覆盖），跑 `npm run test:e2e`、手工验收、脚本登录都直接用它，不再另找口令。
- **在 232 跑 E2E 必须把 `TMPDIR` 指到磁盘**：232 的 `/tmp` 是 3.6G 的 tmpfs（内存盘），Chromium profile 累积几十个就会把它占满，表现为 `net::ERR_INSUFFICIENT_RESOURCES`（页面永久白屏）与 teardown 的 `Unknown system error -122`（`EDQUOT`），看着像用例缺陷其实是资源耗尽。跑之前先 `mkdir -p ~/tmp-e2e && export TMPDIR=$HOME/tmp-e2e`。2026-12-12 加上这条后全量首次零失败（157 tests / 144 passed / 13 skipped）。

## Agent skills

### Issue tracker

Issues and specs are local markdown files under `.scratch/`. Only markdown is committed there; probe scripts and scratch output stay ignored. See `docs/agents/issue-tracker.md`.

A settled spec graduates to `docs/`; its tickets stay in `.scratch/` as the decision record that `docs/` cites.

### Triage labels

Five canonical triage roles, default label strings unchanged. See `docs/agents/triage-labels.md`.

### Domain docs

Single context — one `GLOSSARY.md` at the repo root is the only glossary; there is no `GLOSSARY-MAP.md` and no per-context glossary. Decisions live in `docs/adr/`. See `docs/agents/domain.md`.

## Commands

Node >= 22.5.0. npm is the only package manager (`packageManager` in `package.json`).

- `npm run dev` — dev server (Vite + API)
- `npm run gate` — lint → `tsc -b` → unit tests → size → boundary checks; run this before finishing a change. Type-checking is `tsc -b` (not `tsc --noEmit`) so that `tsconfig.node.json` — and therefore `vite.config.ts` — is covered too.
- `npm run typecheck` — `tsc -b` alone, for a quick type check without the rest of the gate
- `npm run test:unit` — Vitest unit suite
- `npm run test:e2e` / `npm run gate:e2e` — Playwright end-to-end suite; run before a release, not part of `gate`
- `npm run build` — `tsc -b` + production bundle

On Windows PowerShell, `.ps1`/`.cmd` shims are blocked by execution policy; call the binaries directly, e.g. `node node_modules/typescript/bin/tsc -b`, or prefix with `cmd /c`.

## Doc duties

- Changing imports or module layers: update `docs/module-boundaries.md` and `scripts/check-boundaries.mjs` in the same commit.
- After running `npm run gate`: update the baseline numbers in `docs/current-state.md` (date-stamped, from command output only).
- New docs must be registered in `docs/README.md`; dated acceptance/fix notes go under `docs/archive/acceptance/`, not the `docs/` root.
