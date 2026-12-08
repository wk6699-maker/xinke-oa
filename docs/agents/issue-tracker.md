# Issue tracker: Local Markdown

Issues live as markdown files in `.scratch/`; specs start there and move to `docs/` once settled. See [Where documents live](#where-documents-live).

## Conventions

- One feature per directory: `.scratch/<feature-slug>/`
- The spec is `.scratch/<feature-slug>/spec.md`
- Implementation issues are one file per ticket at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`, never a single combined tickets file
- Triage state is recorded as a `Status:` line near the top of each issue file (see `triage-labels.md` for the role strings)
- Comments and conversation history append to the bottom of the file under a `## Comments` heading

## File format

Every spec and every ticket declares its metadata as bare lines under the title — not bold, not HTML comments, so the deck tooling and agents can parse them without a markdown reader:

```markdown
# NN: Ticket title

Type: work
Status: ready-for-agent
Blocked by: 01, 02
```

- `Type` — `spec`, `work`, `research`, `prototype`, `grilling`, or `task`.
- `Status` — a triage role from `triage-labels.md`; wayfinder children use `claimed` / `resolved`.
- `Blocked by` — ticket numbers, or `none`. Omit it only when nothing blocks the ticket.

A ticket body has `## What to build` and `## Acceptance criteria` sections. A spec body has the seven `/to-spec` sections, in order. Files created by `deck_issue_create` also carry hidden `<!-- DSH-* -->` comment lines above the title; never write or edit those by hand.

## 票面状态与收口

**票面状态是给下一个人看的，不是给自己看的。** 一张做完了但 `Status` 还停在 `ready-for-agent` 的票，比一张没做的票更糟：它让排期的人以为还有活、让接手的人重复读一遍已经完成的需求、让「本轮到底做完了什么」这个问题失去可靠答案。

### 两类票，两种收口方式

| 票的来源 | 识别方式 | 怎么收口 |
| --- | --- | --- |
| **手写票**（人工或 agent 直接写文件） | 文件里**没有** `<!-- DSH-* -->` 行 | 直接改文件：`Status:` 改 `resolved`，并在 `Blocked by:` 行之后加一行 `Close reason:` |
| **deck 管理票**（`deck_issue_create` 建的） | 标题上方有隐藏的 `<!-- DSH-* -->` 注释行 | **不能手改**。必须走 `deck_issue_patch`（改状态与正文）与 `deck_issue_report`（上报处理关系） |

**deck 票为什么不能手改**：那些 `<!-- DSH-* -->` 行是 deck 后端的索引，手改 `Status:` 会让票面与后端记录分叉，下次 deck 工具读票时会按后端记录覆盖回去，或直接报冲突。判断方法只有一条——`grep -c 'DSH-' <票文件>`，结果大于 0 就是 deck 票。

### `Status` 的完整取值

| 值 | 含义 | 出处 |
| --- | --- | --- |
| `needs-triage` | 待评估 | `triage-labels.md` 五角色之一 |
| `needs-info` | 等报告人补充信息 | 同上 |
| `ready-for-agent` | 已写清，可直接交给 agent | 同上 |
| `ready-for-human` | 需要人来实现 | 同上 |
| `wontfix` | 不做 | 同上 |
| `claimed` | 已认领、正在做 | wayfinder 子票用（见下文「Wayfinding operations」） |
| `resolved` | 已完成 | wayfinder 子票用 |

注意 `resolved` **不在** `triage-labels.md` 的五个 triage 角色里——它来自 wayfinder 的票面词汇。但在本仓库的实际用法中，`resolved` 已经是所有票「做完」的统一事实标准：`triage-labels.md` 的五角色描述的是**待办票该挂哪个标签**，`resolved` 描述的是**票已经结束**，两者不在同一个维度上。不要因为「表里没有」就不用它。

### `Close reason` 写什么

一行，说清三件事：**做了什么**（可核验的结果，不是「已完成」）、**怎么验证的**（命令或数字）、**有什么已知遗留**（没有就省略）。

反例与正例：

| 写法 | 问题 |
| --- | --- |
| `Close reason: 完成` | 零信息。三个月后没人知道「完成」指什么，也没法判断当时的验证是否覆盖了今天的场景 |
| `Close reason: 已按要求实现` | 要求是什么？读者得回去读票面才知道，等于把信息存了两份而只维护一份 |
| `Close reason: tsc 与 ESLint 已接入服务端，反向验证实做（删导入后 TS2304 + no-undef 三处），门禁全绿；已知遗留：no-unused-vars 仍是 warn，不构成防线` | ✓ 结果可核验、验证方式具体、遗留明确 |

**已知遗留必须写。** 一张票的 `Close reason` 里没有「遗留」不等于没有遗留——更常见的情况是作者没找。把遗留写出来，下一个人才能判断要不要接着做；不写，他会以为这里是干净的。

## Where documents live

| What | Where | In git |
| --- | --- | --- |
| In-flight spec and tickets | `.scratch/<feature-slug>/` | yes, `.md` only |
| Exploration map | `.scratch/<effort>/map.md` | yes |
| Research notes | `.scratch/<feature-slug>/research/` | yes |
| Probe scripts, scratch output | anywhere else under `.scratch/` | no |
| Settled spec | `docs/*-spec.md` | yes |
| Plan, review, audit | `docs/*-plan-*.md`, `docs/*-review-*.md` | yes |

The split is "still moving" versus "settled". When a feature lands, a spec that is now settled moves to `docs/` and is registered in `docs/README.md`; its tickets stay in `.scratch/` as the decision record, because `docs/` cites their paths as evidence.

## Tooling note

The deck backend scans the main checkout's `.scratch/` only; tickets written inside a worktree become visible once merged. Prefer `deck_issue_create`, which maintains numbering and the hidden header comments. When writing by hand, follow the format above.

## When a skill says "publish to the issue tracker"

Create a new file under `.scratch/<feature-slug>/` (creating the directory if needed).

## When a skill says "fetch the relevant ticket"

Read the file at the referenced path. The user will normally pass the path or the issue number directly.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a file with one **child** file per ticket.

- **Map**: `.scratch/<effort>/map.md` (the Notes / Decisions-so-far / Fog body).
- **Child ticket**: `.scratch/<effort>/issues/NN-<slug>.md`, numbered from `01`, with the question in the body. A `Type:` line records the ticket type (`research`/`prototype`/`grilling`/`task`); a `Status:` line records `claimed`/`resolved`.
- **Blocking**: a `Blocked by: NN, NN` line near the top. A ticket is unblocked when every file it lists is `resolved`.
- **Frontier**: scan `.scratch/<effort>/issues/` for files that are open, unblocked, and unclaimed; first by number wins.
- **Claim**: set `Status: claimed` and save before any work.
- **Resolve**: append the answer under an `## Answer` heading, set `Status: resolved`, then append a context pointer (gist + link) to the map's Decisions-so-far in `map.md`.
