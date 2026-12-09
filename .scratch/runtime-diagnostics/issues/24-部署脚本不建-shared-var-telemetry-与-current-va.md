<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-LABELS: needs-triage, bug -->
<!-- DSH-IDEMPOTENCY-KEY: deck-84178d52-5989222 -->
<!-- DSH-CREATED: 2026-12-08T21:52:21.071Z -->
# 24: 部署脚本不建 shared/var/telemetry 与 current/var 软链，遥测现场每次发版丢失

**What to build:** 把 spec 6.1 的三条配套改动里剩下的两条落实：`infra/xinke-oa.service` 的 `ReadWritePaths` 补 `/home/xinke-oa/shared/var`，`scripts/deploy-production.ps1` 的远端脚本补 `mkdir -p /home/xinke-oa/shared/var/telemetry` 与 `ln -sfn ../shared/var "$current_dir/var"`。

**Blocked by:** None (can start immediately)

**Status:** resolved

## 现象

遥测 JSONL 在生产上的落点与 spec 6.1 规定的不一致，导致「装了 timer 也救不回现场」。

spec 6.1（`docs/observability-spec.md:474-495`）要求落在 `/home/xinke-oa/shared/var/telemetry/`，并列了三条配套改动。其中第 1、2 条至今未落实：

1. **`infra/xinke-oa.service` 的 `ReadWritePaths` 只有 `/home/xinke-oa/current`**（`infra/xinke-oa.service:19`），没有 `/home/xinke-oa/shared/var`。`deploy/systemd/xinke-oa.service:52` 那一份已经追加了，两份不一致。
2. **`scripts/deploy-production.ps1` 的远端脚本既没有 `mkdir -p /home/xinke-oa/shared/var/telemetry`，也没有建 `current/var -> ../shared/var` 软链**（`grep -c "shared/var" scripts/deploy-production.ps1` → 0）。

## 后果

写入器 `server/telemetry.mjs:63-64` 的 `telemetryDirectory()` 是 `resolve(projectRoot, "var", "telemetry")`，`projectRoot` 锚在模块位置（`server/config.mjs:22`）→ 生产上是 `/home/xinke-oa/current/var/telemetry`。

而 `current` 是部署目标目录，`scripts/deploy-production.ps1:190-193` 每次发版都对它做 `cp -a` 覆盖重建。**每次发版都会把遥测现场带走**——崩溃前的错误日志正好是最需要留下的那部分。

轮转器 `resolveRetentionConfig()`（`server/telemetryRetention.mjs:92`）的默认值锚在同一处，所以 #21 装的 timer 在「没有软链」的情况下确实能跑，只是跑在 `current/var/telemetry` 上，发版即失。

## 修法

1. `infra/xinke-oa.service` 的 `ReadWritePaths` 追加 `/home/xinke-oa/shared/var`，与 `deploy/systemd/xinke-oa.service:52` 对齐。
2. `scripts/deploy-production.ps1` 的远端脚本（`$remoteScript` here-doc 内，建议紧接 `mkdir -p "$backup_dir/files" "$release_dir"` 之后）加两行：

```bash
mkdir -p /home/xinke-oa/shared/var/telemetry
ln -sfn ../shared/var "$current_dir/var"
```

**软链必须每次发版都重建**：`current` 被 `cp -a` 覆盖后，`current/var` 这个软链会不会留下取决于 `cp -a` 的行为，不能假设它活着。

## 注意

- 232 测试机不用这套（用户级 unit，路径不同），改完不需要在 232 上装。
- 生产机没有可用 SSH 入口时，这两行只能靠下次发版生效——在验收记录里写清这一点，别声称「已生效」。
- PowerShell 脚本改完要能通过语法检查。本机是 macOS，`pwsh` 可能没装；装了就 `pwsh -NoProfile -Command '[System.Management.Automation.Language.Parser]::ParseFile(...)'` 验一次，没装就在验收记录里写明「未做语法检查」并说明原因，别假装验过。

## 来源

impl-d 在 #21 的收口报告里主动标注的 inScope 外缺口，`infra/README.md` 已把它列为已知问题。

## Comments

### local — 2026-12-08T21:53:02.691Z
票面 `**What to build:**` 原本是空的（建票时工具自动补的骨架留了空位），已补上：把 spec 6.1 剩下的两条配套改动写清楚，并加了一条「PowerShell 语法检查要么真验要么如实说明没验」。

补的原因：票面只写「现象 / 后果 / 修法」，执行者容易只改 `ReadWritePaths` 就交差，漏掉部署脚本那两行——而那两行才是「发版丢现场」的根因。

### local — 2026-12-08T21:59:46.006Z
修复已合并（`7ad1bbb`），但实现过程中发现票面给的修法本身不够，这里记一笔，避免以后有人照着票面「精简」回去。

### local — 2026-12-08T23:38:24.402Z
**做了什么**（提交 `7ad1bbb`，已合并进 main）：
1. `infra/xinke-oa.service` 的 `ReadWritePaths` 追加 `/home/xinke-oa/shared/var`，与 `deploy/systemd/xinke-oa.service:52` 对齐。
2. `scripts/deploy-production.ps1` 的远端脚本补建 `shared/var/telemetry` 与 `current/var -> ../shared/var` 软链。

**票面给的修法本身不够，实现时改了写法**（这一点最重要，写下来免得以后有人照着票面「精简」回去）：票面那行 `ln -sfn ../shared/var "$current_dir/var"` 在 `current/var` 是**真实目录**时（生产上正是如此）**exit=0 但静默建错地方**——链接落在 `current/var/var`，`current/var` 仍是真实目录，问题原样保留且无任何告警。三种 `ln` 实现实测一致：BSD ln（macOS 本机）、GNU coreutils 9.12（brew `gln`）、uutils coreutils 0.10.0（232 上的 `ln`）。GNU 文档原文的 `-n` 只覆盖「LINK_NAME 是符号链接」的情形，不覆盖真实目录，所以这不是 BSD 特有的坑。

实际采用的写法先用 `-L` / `-d` 分支判断：是软链就 `rm -f`；是真实目录就先 `cp -a` 把现场搬进 `shared/var` 再 `rm -rf` 让位（`rm -rf "${current_dir:?}/var"`，`current_dir` 为空时 `set -u` + `:?` 直接中止，不会变成 `rm -rf /var`），最后才 `ln -sfn`。

**怎么验证**：本机四种现场实测（干净 / 旧真实目录 / 已有软链 / 连跑两次）全部 exit=0 且终态一致；旧目录里的 `2026-12-08.jsonl` 确实迁到了 `shared/var/telemetry/`。

**已知遗留**：生产机没有可用 SSH 入口，两行改动要等下次发版才生效，验收记录里写的是「待下次发版生效」，没有声称「已生效」。232 不用这套（用户级 unit，路径不同），未在 232 上装。PowerShell 语法检查本机未装 `pwsh`，已在验收记录里如实写明「未做语法检查」及原因。

## 票面那两行在旧布局下会静默失效

票面写的是：

```bash
mkdir -p /home/xinke-oa/shared/var/telemetry
ln -sfn ../shared/var "$current_dir/var"
```

当 `current/var` 是**真实目录**（生产上正是如此）时，这行 `ln` **exit=0 但不报错地建错地方**——链接落在 `current/var/var -> ../shared/var`，`current/var` 仍是真实目录。结果首次发版遥测照旧写 `current/var/telemetry`，问题原样保留，且没有任何告警。

**三种 ln 实现实测一致**：

| 实现 | 版本 | `current/var` 为真实目录时 `ln -sfn` 的结果 |
|---|---|---|
| BSD ln | macOS 本机 | exit=0，建出 `current/var/var`，真实目录不动 |
| GNU coreutils | 9.12（brew `gln`） | 同上 |
| uutils coreutils | 0.10.0（232 上的 `ln`） | 同上 |

GNU 的 `-n` 文档原文是「treat LINK_NAME as a normal file **if it is a symbolic link** to a directory」——只覆盖 LINKNAME 是符号链接的情形，不覆盖真实目录。所以这不是 BSD 特有的坑。

## 实际采用的写法

```bash
mkdir -p /home/xinke-oa/shared/var/telemetry
if [ -L "$current_dir/var" ]; then
  rm -f "$current_dir/var"
elif [ -d "$current_dir/var" ]; then
  cp -a "$current_dir/var/." /home/xinke-oa/shared/var/
  rm -rf "${current_dir:?}/var"
fi
ln -sfn ../shared/var "$current_dir/var"
```

`-d` 分支先把旧目录里的现场搬进 `shared/var` 再让位，`rm -rf` 用 `${current_dir:?}` 保护（`current_dir` 意外为空时 `set -u` + `:?` 直接中止，不会变成 `rm -rf /var`）。

## 验收

本机四种现场实测（干净 / 旧真实目录 / 已有软链 / 连跑两次）全部 exit=0 且终态一致；旧目录里的 `2026-12-08.jsonl` 确实迁到了 `shared/var/telemetry/`。

**生产机未实测**（无 SSH 入口），这点在 `infra/README.md` 里也写明了。

## 进度