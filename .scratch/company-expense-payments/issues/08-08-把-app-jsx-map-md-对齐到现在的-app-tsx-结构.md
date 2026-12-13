<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-IDEMPOTENCY-KEY: deck-77d443c0-5990540 -->
<!-- DSH-CREATED: 2026-12-13T11:42:19.710Z -->
# 08: 把 app-jsx-map.md 对齐到现在的 App.tsx 结构

**What to build:** `docs/app-jsx-map.md` 现在描述的是一份已经不存在的代码。它的读取基线是 2026-11-30 的 `src/App.tsx`（7,443 行），结论写的是「可拆 45 块、约 3,480 行」，建议落到的 `AppTopbar.tsx`、`DashboardOverview.tsx`、`CompanyExpensesSummary.tsx`、`CompanyInfoSection.tsx`、`InvoiceLedgerBranch.tsx`、`RemindersPanel.tsx` 在 `src/` 下一个都不存在；而现在的 `src/App.tsx` 是 1,780 行，页面已经按另一套命名落成 `src/components/pages/` 下的 16 个 `*View.tsx`（合计 753 行）加 `src/components/PageAssembly.tsx`（36 行）。这份文档还被登记在 `docs/README.md:58`，描述成「页面 JSX 拆分票的输入」，读的人会把它当成现行事实。本票把它重写成现状地图，并保留旧快照作为明确标注失效的历史附录。

**Blocked by:** 无

**Status:** done

- [x] 「读取基线」段换成当前事实：`src/App.tsx` 的行数（1,780）与 sha256、采样时刻，并写明上一版基线（2026-11-30、7,443 行）已作废
- [x] 正文改成描述现在的分工：外壳与域编排在 `src/App.tsx`，页面渲染在 `src/components/pages/*View.tsx`，装配在 `src/components/PageAssembly.tsx`；逐条写清 App 里还留什么（图标/导航状态/域 hooks 编排/弹窗宿主/条件与跳转回调），以及哪些已经不在这里
- [x] 删掉或标注作废不成立的陈述：「可拆 45 块、约 3,480 行」「45 行切分即以本表为准」「与票面预定切分有 7 处不符」，以及表格里指向不存在文件的「建议文件」列
- [x] 旧的 45 块计划作为「历史附录」按原文保留，但在小节开头标明它基于已作废的 7,443 行快照、仅供追溯，不得被当作开工依据
- [x] 文末「行号重查锚点」的每条命令在当前 `src/App.tsx` 上实测能命中且语义对得上；命不中的锚点换成现在的锚
- [x] `docs/README.md:58` 对该文档的描述同步改成现状地图，不再写成「页面 JSX 拆分票的输入」
- [x] 全文不再出现把当前不存在的文件或渲染函数当现存事实的句子（例如把 `CompanyExpensesSummary.tsx`、`renderCompanyExpenseAnalysisPanel` 当成 `src/` 里的现行实现）
- [x] npm run gate 通过

## 不在范围内

- 不改任何产品代码（`src/` 与 `server/` 一行都不动）；
- 不重做 App.tsx 的拆分，也不为「还剩什么没拆」提出新计划——本票只把文档描述对齐到现状；
- 不新增别的文档，不改 `docs/current-state.md`；
- 旧快照的 45 块明细不重写、不删，只标记失效并移入历史附录。

## 验收

- 文档里每条行号引用都能在当前 `src/App.tsx` 上 `grep -n` 命中，且命中的代码与文字描述一致（抽查至少 8 条，含主 `return (`、弹窗宿主段、`PageAssembly` 调用点）；
- 文档里不再出现不存在的文件路径被当作现存实现；
- 「读取基线」的数字与实际 `wc -l src/App.tsx`、`sha256sum src/App.tsx` 一致；
- `docs/README.md` 的索引描述与文档新定位一致；
- 232 上 `npm run gate` 通过并记录数字。

## Comments

### local — 2026-12-13T12:19:09.716Z
验收证据（队长实测，2026-12-13 20:18）：
1. 基线与实测一致：`wc -l src/App.tsx` = 1780；`sha256sum` = f4341df9ecfc3f91ebe1d2e42f714abc7e5878894ab1db5c5ab1ec9723a1c559；主 `return (` 在 1677 行，与文档「读取基线」表逐项相符。
2. 28 条行号锚点由队长独立脚本复跑（未复用实现者脚本）：共 28 条，失败 0 条。
3. 复核中发现并修复一处可执行性缺陷：原锚点命令用 `grep -nF`，单文件搜索不输出文件名，而文档自述「命令输出里必须出现该 file:line」，读者照抄命令永远看不到 `src/App.tsx:NNN`。已把 28 条全部改为 `grep -nH -F` 并同步改写格式说明，改后 28 条逐条命中（提交 525d12c）。
4. 改动范围核对：`git show --name-only` 只有 `docs/app-jsx-map.md` 与 `docs/README.md`，`src/` 与 `server/` 零改动。
5. 假事实清查：文档引用的 47 个 `src/` 路径中 37 个不存在，逐条落在「历史附录」或已标注「该路径不存在」的语境里，无一处被当现存实现；8 个旧表建议名确实以同名存在于 `src/components/` 顶层（已逐个 `find` 确认）。
6. 232 gate（~/t08）：217 文件 / 1540 通过 + 1 跳过（1541）、check-size 354、check-boundaries 330、check-ui 通过、check-registry 260 用例，GATE_EXIT=0。

## 进度

- 进度：100%（2026-12-13T20:18:00+08:00）：已合入 main（6718dee）。232 gate 217 文件 / 1540 通过 + 1 跳过（1541）、check-size 354、check-boundaries 330、check-registry 260 用例，退出码 0；28 条行号锚点逐条实跑全命中。

## 订正

票面「16 个 `*View.tsx`、合计 753 行」经实测订正为「15 个 `*View.tsx`、合计 717 行」：753−717=36，正好是 `src/components/PageAssembly.tsx` 的行数，开票时把它当成第 16 个 View 一并计入了。文档按实测写。
