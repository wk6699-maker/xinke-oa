# 研究笔记：232 测试环境

> **研究笔记 / 日期 2026-11-30 / 目的**：把本项目在 `10.1.5.232`（`mx.mailtest.xinke518.com`）上的测试环境一次性摸清并落成可复验的事实——主机与容量、Node/npm、仓库同步方式、SQLite 持久化现状、端口与服务占用、Playwright 能力、`.env` 键位、E2E 的实际跑法与结果，以及「所有测试在 232 上执行」这条铁律目前在落地上的缺口。
>
> 调研对象：`10.1.5.232`（登录用户 `wangke`，本机免密别名 `xinke-232`）。
> 调研方式：本机 PowerShell 经 `ssh xinke-232 'bash -s'` 下发只读命令；E2E 与单测在 232 上实跑一次。
> 时间基准：232 的系统时区为 `Etc/UTC`，本机为 UTC+8；本文命令输出保留 232 原始 UTC 时间。
> 只读边界：除 `~/xinke-oa/data/` 外未改 232 上任何内容；未重启既有服务、未 `git commit`、未改 `.env`。本次实测也未改动 `data/`（E2E 前后计数一致，见第 4 节）。

## 0. 摘要

- 主机是 VMware 虚拟机，Ubuntu 26.04 LTS（resolute），kernel `7.0.0-30-generic`，x86_64，2 核 Xeon E5-2670 v3，7.3 GiB 内存，`/` 可用 83 G。
- Node 为手工解包的官方发行版 `v22.23.5`，装在 `~/.local/node22`，**没有任何 shell 启动文件把它加进 PATH**；npm 为 Node 自带的 `10.9.9`（`package.json` 却声明 `npm@11.17.0`）。
- `~/xinke-oa` 是**无 `.git` 的文件同步副本**（不是 clone），570 个源文件、`node_modules` 310 个顶层条目、仓库 258 M；与本机 5 个关键文件的 SHA256 完全一致。
- 持久化用 SQLite 单文件 `data/xinke-email.sqlite`（1,036,288 B），只有一张 `app_state` 表；`PRAGMA user_version=0`，业务版本号在 payload 里，`version=2314`（不是 2312）。
- 测试端口 **5173 与 8788 均空闲**；80/443 归 nginx，3306/9999 归 MariaDB/PHP-FPM，9100/9101 是既有 release 的用户级 systemd 服务（`~/xinke-email-test`、`~/xinke-enterprise-site`），测试端口与它们不冲突。
- Playwright `1.63.0`，浏览器 `chromium-1243` / `chromium_headless_shell-1243` / `ffmpeg-1011`；headless shell 为 `Google Chrome for Testing 153.0.8010.12` 且不缺库；完整 `chrome` 缺 `libcups/libcairo/libpango`，但 E2E 走 headless shell，可正常跑。
- 三条客户域 E2E 实跑结果 **7 passed / 2 skipped / 1 failed（40.2 s）**，失败项就是既有 `#16`（`customer-payment-editor.spec.ts:83`）；`tests/unit` 实跑 **162 文件 / 892 项全通过（50.91 s）**。
- 落地缺口集中在三处：ssh 非交互不加载 PATH、232 无 `.git` 导致「测的是哪个 commit」不可直接追溯、npm 版本声明与实际不一致。

## 1. 主机身份

**结论**：232 是一台 VMware 虚拟机，Ubuntu 26.04 LTS，x86_64，2 vCPU / 7.3 GiB 内存 / 97 G 根盘（可用 83 G）——足够跑本项目单测与 E2E，但并发能力只有 2 核，E2E 与单测不宜同时开。

**证据**

```bash
ssh xinke-232 'hostnamectl'
ssh xinke-232 'uname -a'
ssh xinke-232 'lscpu; nproc; free -h; df -h /; uptime; timedatectl'
ssh xinke-232 'sudo -n whoami'
```

输出要点：

| 项 | 实测值 |
| --- | --- |
| Static hostname | `mx.mailtest.xinke518.com` |
| OS | Ubuntu 26.04 LTS（`VERSION="26.04 (Resolute Raccoon)"`，codename `resolute`） |
| Kernel | `Linux 7.0.0-30-generic #30-Ubuntu SMP PREEMPT_DYNAMIC Fri Jul 31 18:22:54 UTC 2026 x86_64` |
| 硬件 | `VMware20,1`，Virtualization `vmware`，Machine ID `4e32a866bd654958b23d92ba349e7052` |
| CPU | 2 个 vCPU `Intel(R) Xeon(R) CPU E5-2670 v3 @ 2.30GHz`（1 socket × 2 core × 1 thread） |
| 内存 | total 7.3 GiB / used 926 MiB / free 3.6 GiB / available 6.3 GiB；Swap 4.0 GiB |
| 根盘 | `/dev/mapper/ubuntu--vg-ubuntu--lv` 97 G 总，8.9 G 已用，**83 G 可用**（10%） |
| 时区 | `Etc/UTC`（UTC+0），NTP active，RTC 非本地时区 |
| 运行时长 | up 34 days，load average 0.10 左右（调研时点） |
| sudo | `sudo -n whoami` → `root`（免密 sudo 成立） |

## 2. Node 与 npm

**结论**：Node `v22.23.5` 是手工解压到 `~/.local/node22` 的官方发行包，npm `10.9.9` 随 Node 附带；`~/.bashrc` 与 `~/.profile` 都没有把 `node22/bin` 加进 PATH，因此 **ssh 非交互执行时必须显式前置 PATH**，否则 `node: command not found`。

**证据**

```bash
ssh xinke-232 'PATH=$HOME/.local/node22/bin:$PATH node -v'
ssh xinke-232 'PATH=$HOME/.local/node22/bin:$PATH npm -v'
ssh xinke-232 'PATH=$HOME/.local/node22/bin:$PATH which node npm; PATH=$HOME/.local/node22/bin:$PATH npm config get prefix'
ssh xinke-232 'ls ~/.local/node22; ls -la ~/.local/node22/bin'
ssh xinke-232 'grep -n node22 ~/.bashrc || echo NO_NODE22_LINE'
ssh xinke-232 'bash -lic "node -v" || true'
ssh xinke-232 'PATH=$HOME/.local/node22/bin:$PATH corepack --version'
```

输出要点：

- `node -v` → `v22.23.5`；`npm -v` → `10.9.9`；`which node npm` → `/home/wangke/.local/node22/bin/node`、同目录 `npm`；`npm config get prefix` → `/home/wangke/.local/node22`。
- `~/.local/node22` 是发行包结构：`bin/ include/ lib/ share/ CHANGELOG.md README.md LICENSE`；`bin/` 内有 `node`、`npm`（软链到 `../lib/node_modules/npm/bin/npm-cli.js`）、`npx`、`corepack`。
- `grep -n node22 ~/.bashrc` **无输出**；`bash -lic "node -v"` 同样 `command not found` —— 交互式登录 shell 也不带 Node。`~/.profile` 只把 `$HOME/bin`、`$HOME/.local/bin` 加入 PATH，不含 `node22/bin`。
- `corepack --version` → `0.36.0`，但 npm 仍解析到 Node 自带的 10.9.9；`package.json` 的 `packageManager: npm@11.17.0` 并未被 corepack 接管。
- `package.json`（232 与本地内容一致）：`name: xinke-email`、`version 0.1.0`、`type: module`、`engines.node: >=22.5.0`、`packageManager: npm@11.17.0`。

> 偏差：声明 npm@11.17.0 与实测 npm 10.9.9 不一致，属已知偏差；`npm run` 类命令在 10.9.9 下可正常执行（本次单测、E2E 均验证）。

## 3. 仓库与同步

**结论**：`~/xinke-oa` 是**文件同步副本，不是 git 仓库**（无 `.git`，`git rev-parse` 直接 fatal）；它由本机编辑端（`D:\Procjet\xinke_oa`，分支 `xinke-email-local`）下发/rsync 而来，两侧关键文件 SHA256 一致。所以「232 上跑的到底是哪个提交」无法从 232 侧证明，只能靠文件哈希比对。

**证据**

```bash
ssh xinke-232 'cd ~/xinke-oa && git rev-parse --is-inside-work-tree; ls -d .git 2>/dev/null || echo "NO .git"'
ssh xinke-232 'cd ~/xinke-oa && find . -type f | grep -v "/node_modules/" | wc -l; find . -type f | wc -l; ls -A node_modules | wc -l'
ssh xinke-232 'cd ~/xinke-oa && du -sh .; node -e "const p=require(\"./package.json\");console.log(p.packageManager, p.engines)"'
ssh xinke-232 'cd ~/xinke-oa && sha256sum package.json playwright.config.ts tests/e2e/*.spec.ts'
# 本机侧
Get-FileHash -Algorithm SHA256 -LiteralPath <同路径>
```

输出要点：

- `git rev-parse --is-inside-work-tree` → `fatal: not a git repository (or any parent up to mount point /)`；`~/.xinke-oa/.git` 不存在。
- 排除 `node_modules` 的源文件 **570** 个；含 `node_modules` 总计 **17031** 个文件；`node_modules` 顶层 **310** 个条目（不含 `.bin`，其中 19 个 `@scope` 目录）；`package-lock.json` 记录 **451** 个 `packages`（其直接依赖落盘为上述 310 个顶层条目）。
- `du -sh ~/xinke-oa` → **258 M**；`package-lock.json` 存在；仓库根另有 `.release-up2.tgz`、`.release-up3.tgz` 等发布包。
- 关键文件 SHA256 与本机逐项相同（证明同版）：
  - `package.json` `88d0231a51b1eddeb87d245ac82dd29502c9a97b73b78a5f837018c15310b8fa`
  - `playwright.config.ts` `1d14c1b73edc985144c272eb0dc1f830b798d10ce5e284066180e7a95796903b`
  - `tests/e2e/business.spec.ts` `605ec2c7c3aec4250e196832ba2cf89fd4b284db016a124d17810921c09006ed`
  - `tests/e2e/customer-payment-editor.spec.ts` `3fd3c32e55d83367ecf9c90303bfbb695bc248b6d8aa340cd3d353d6e7f3d539`
  - `tests/e2e/navigation.spec.ts` `0bb5b9ad2d0cbd610a9dbb4b5264801d4d03e3375ac45d44146bd4b6a281bdc2`
- 本机仓库现状（2026-11-30 01:0x 调研时点）：分支 `xinke-email-local`，HEAD 仍是 `70c73eb`——结构治理的改动（#01–#15）尚未提交，全部留在工作区与 232 的副本里；因此 232 上跑的是「本机工作区」，无法用 commit 号追溯。本机是编辑端、232 是运行端，符合「本机只编辑、232 只跑测试」的分工；要证明两者一致，靠第 3 节的 `sha256sum` 比对。

## 4. 持久化数据

**结论**：232 的持久化就是单文件 SQLite `~/xinke-oa/data/xinke-email.sqlite`；schema 版本（`PRAGMA user_version`）为 **0**，业务数据版本号在 `app_state.version` 列里，实测 **2314**（背景资料里的 2312 已过时）。表只有一张 `app_state`，payload 是 491,729 字节的 JSON，核心集合计数 clients=28 / records=57 / payments=27 / costs=79 / users=7。E2E 跑完后重读，版本号与五组计数**完全不变**。

**证据**

```bash
ssh xinke-232 'ls -la ~/xinke-oa/data; du -sh ~/xinke-oa/data; file ~/xinke-oa/data/xinke-email.sqlite'
ssh xinke-232 'cd ~/xinke-oa && PATH=$HOME/.local/node22/bin:$PATH node -e "
const {DatabaseSync}=require(\"node:sqlite\");
const db=new DatabaseSync(\"data/xinke-email.sqlite\",{readOnly:true});
console.log(\"user_version\", db.prepare(\"PRAGMA user_version\").get());
console.log(\"tables\", db.prepare(\"SELECT name,sql FROM sqlite_master WHERE type=\\\"table\\\"\").all().map(r=>r.name));
const row=db.prepare(\"SELECT version,updated_at,length(payload) AS bytes FROM app_state\").get();
console.log(row);
const s=JSON.parse(db.prepare(\"SELECT payload FROM app_state\").get().payload);
console.log({clients:s.clients?.length,records:s.records?.length,payments:s.payments?.length,costs:s.costs?.length,users:s.users?.length});
db.close();"'
# E2E 之后再跑同一条 SELECT 复核
```

输出要点：

| 项 | 实测值 |
| --- | --- |
| `data/` 内容 | 仅 `xinke-email.sqlite`（1,036,288 B，mtime 2026-11-29 15:14），`du -sh` 1016 K |
| `PRAGMA user_version` | **0** |
| 表 | 只有 `app_state(id, version, payload, updated_at)` |
| `app_state` | 1 行；`version=2314`、`updated_at=2026-11-29T15:14:21.684Z`、`payload=491729` B |
| payload 集合计数 | clients **28**、records **57**、payments **27**、costs **79**、users **7** |
| 其他键 | `funds`/`payrolls`/`purchases` 不存在；另有 clientGroups、companyInfoEntries、dailyExpenses、customerInfos、permissionGroups、feeTypes、employees、costTypes、inventory、payroll、regionCatalog、supplierEntities、recordNumbering 等键 |
| E2E 后复核 | version 仍 2314、`updated_at` 不变、payload 491,729、五组计数同上（E2E 用临时库/fixture，未写主库） |

> `node:sqlite` 在 Node 22 下会打印一行 `ExperimentalWarning`，不影响只读查询。

## 5. 端口与服务

**结论**：**5173 与 8788 空闲**，测试可直接起 `npm run dev`（Vite 5173 + API 8788）。既有业务占 80/443（nginx）、3306（MariaDB，仅本机）、9999（PHP-FPM，仅本机）、9100/9101（两个既有 release 的用户级 systemd 服务），与测试端口不冲突，无需停任何服务。

**证据**

```bash
ssh xinke-232 'sudo -n ss -ltnp | grep -E ":(22|53|80|443|3306|5173|8788|9100|9101|9999)"'
ssh xinke-232 'systemctl list-units --type=service --state=running'
ssh xinke-232 'systemctl --user list-units --type=service --state=running; systemctl --user status xinke-email-test.service xinke-enterprise.service --no-pager'
ssh xinke-232 'ps -eo pid,ppid,cmd | grep -E "[s]erver.mjs|[s]erver/index.js|[v]ite|[n]ode"'
ssh xinke-232 'ls -la ~/xinke-email-test ~/xinke-web ~/xinke-enterprise-site; du -sh ~/xinke-email-test ~/xinke-web ~/xinke-enterprise-site'
# E2E 前后各查一次 5173/8788
```

端口要点：

| 端口 | 占用 | 说明 |
| --- | --- | --- |
| 22 | sshd | 系统级 |
| 53 | systemd-resolve | 本机 DNS stub |
| 80/443 | nginx（pid 1344/1345） | 邮件测试站点 |
| 3306 | mariadb（127.0.0.1） | 仅本机 |
| 9999 | php-fpm8.5（127.0.0.1） | 仅本机 |
| 9100 | node（pid 817635） | `~/xinke-enterprise-site` release 的 `server/index.js` |
| 9101 | node（pid 817633） | `~/xinke-email-test` release 的 `server.mjs` |
| **5173** | **空闲** | E2E webServer 的 Vite 端口 |
| **8788** | **空闲** | 测试 API 端口 |

服务要点：

- 系统级 running service 共 26 个，**没有本项目的服务**（只有 nginx/mariadb/php8.5-fpm 等宿主服务）。
- 用户级 running service 有 2 个，都是既有 release：`xinke-email-test.service`（描述 "Xinke Email Expense Management (isolated test deployment)"，active running，Main PID 820479，Memory 15.2 M）与 `xinke-enterprise.service`（Xinke Enterprise Site）。它们由 `systemctl --user` 管理，**测试时不要碰**。
- 两个 release 的进程：`.../.runtime/node/bin/node .../xinke-email-test/releases/20260904-005427/server.mjs`（9101）与 `.../xinke-enterprise-site/releases/20260905-101550/server/index.js`（9100），PPID 相同且 PID 由 systemd 拉起（重启会变）。
- 目录规模：`~/xinke-email-test` 8.1 M、`~/xinke-web` 6.0 G（`current -> releases/20260814-190950`，含 `.runtime/node`）、`~/xinke-enterprise-site` 498 M、`~/xinke-oa` 258 M。
- E2E 结束后再查：5173/8788 回到空闲，无残留 `vite`/测试 server 进程，只余上述既有 release 进程。

## 6. Playwright

**结论**：Playwright **1.63.0**，浏览器包已就位（`chromium-1243`、`chromium_headless_shell-1243`、`ffmpeg-1011`），headless shell 运行库齐全、可直接跑 E2E；完整 `chrome` 缺 `libcups/libcairo/libpango`，但 E2E 不使用它。环境里**没有持久化的 npmmirror 配置**，重装浏览器时需显式给 `PLAYWRIGHT_DOWNLOAD_HOST`。

**证据**

```bash
ssh xinke-232 'cd ~/xinke-oa && cat node_modules/@playwright/test/package.json | grep -E "\"version\"|\"name\""'
ssh xinke-232 'ls ~/.cache/ms-playwright; ls ~/.cache/ms-playwright/*/'
ssh xinke-232 '~/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell --version'
ssh xinke-232 'ldd ~/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell | grep "not found" || echo NO_MISSING_LIBS'
ssh xinke-232 'ldd ~/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome | grep "not found"'
ssh xinke-232 'PATH=$HOME/.local/node22/bin:$PATH npm config get registry; env | grep -iE "playwright|npm_config|registry" || true; ls ~/.npmrc 2>/dev/null || echo NO_NPMRC'
```

输出要点：

- `@playwright/test` 与 `playwright-core` 均为 **1.63.0**；`node_modules/.bin` 有 `playwright`、`playwright-core`、`vite`、`vitest`。
- `~/.cache/ms-playwright/` 内容：`chromium-1243`、`chromium_headless_shell-1243`、`ffmpeg-1011`、`.links/<hash>`；每个浏览器目录都有 `INSTALLATION_COMPLETE`、`DEPENDENCIES_VALIDATED` 标记（0 字节）。
- headless shell `--version` → **`Google Chrome for Testing 153.0.8010.12`**；`ldd` 无 `not found` → **NO_MISSING_LIBS**。
- 完整 `chrome` 的 `ldd` 缺 `libcups.so.2`、`libcairo.so.2`、`libpango-1.0.so.0`，直接启动报 `error while loading shared libraries: libcups.so.2`；**E2E 默认用 headless shell，不受影响**（三条 spec 与单测均已跑通）。
- 镜像：`npm config get registry` = `https://registry.npmjs.org/`；`~/.npmrc` 不存在；`env` 无 `PLAYWRIGHT_*`/registry 变量；`~/.bash_history` 无 playwright/npmmirror 记录。结论：背景所述「浏览器走 npmmirror 镜像下载」在**当前环境中没有持久化痕迹**，无法从现状复验下载来源；浏览器目录（`chromium-1243` / `chromium_headless_shell-1243`）与 Playwright 1.63.0 配套、安装标记齐全且 E2E 可跑，只能证明「下载成功」，不能证明下载源。

## 7. `.env`（脱敏）

**结论**：`.env` 只有 4 个键，全部是 sqlite 本地存储配置，**不含 SMTP 密码 / 密钥类键**，因此本次没有需要写成 `<redacted>` 的值；若后续加入 SMTP/第三方凭据，按「值写 `<redacted>`、只留键名与用途」的规则处理。

**证据**

```bash
ssh xinke-232 'cd ~/xinke-oa && cat -n .env; file .env; od -c .env | head -5; wc -c .env'
ssh xinke-232 'cd ~/xinke-oa && nl -ba .gitignore | head -14'
```

输出要点：

| 键 | 实测值 | 用途 | 敏感 |
| --- | --- | --- | --- |
| `STORAGE_MODE` | `sqlite` | 存储后端选本地 sqlite | 否 |
| `SQLITE_PATH` | `./data/xinke-email.sqlite` | 本地库文件相对路径 | 否 |
| `LOCAL_SQLITE_FALLBACK` | `false` | 关闭回退到其它后端 | 否 |
| `API_PORT` | `8788` | API 监听端口 | 否 |

脱敏后的全文（共 4 行）：

```dotenv
STORAGE_MODE=sqlite
SQLITE_PATH=./data/xinke-email.sqlite
LOCAL_SQLITE_FALLBACK=false
API_PORT=8788
```

- `file .env` → ASCII text；`od -c` 行尾为 `\n`（LF，非 CRLF）；100 字节；本地 `.env` 同内容。
- `.gitignore` 第 1 行 `data/`、第 7/8/9 行 `*.sqlite`、`*.sqlite-wal`、`*.sqlite-shm`、第 10/11 行 `.env`、`.env.*`、第 18/19 行 `playwright-report/`、`test-results/`。即数据目录与 `.env` 在**源仓库**里被忽略；但 232 无 `.git`，忽略规则在此不产生实际作用。
- 232 上不存在 `data/*.sqlite-wal`/`-shm`（只有主库文件），说明调研时无未合并 WAL。

## 8. E2E 运行方式

**结论**：`playwright.config.ts` 用 `webServer` 自动起 `npm run dev`（Vite 5173 + API 8788），`baseURL` 默认 `http://127.0.0.1:5173`；三条客户域 spec 可直接一条命令跑。**实测 7 passed / 2 skipped / 1 failed（40.2 s）**，唯一失败是既有 `#16`。

**证据（配置）**

`playwright.config.ts`（232 与本地 SHA256 一致）关键字段：

- `testDir: "./tests/e2e"`；`timeout: 30000`；`expect.timeout: 5000`；`fullyParallel: false`。
- `reporter: [["list"], ["html", { outputFolder: "playwright-report", open: "never" }]]`。
- `use.baseURL = process.env.BASE_URL || "http://127.0.0.1:5173"`。
- `launchOptions.args` 屏蔽 `fonts.googleapis.com` / `fonts.gstatic.com`（离线环境防外部请求卡住）。
- `trace: "retain-on-failure"`、`screenshot: "only-on-failure"`、`video: "retain-on-failure"`。
- `webServer`：当 `TEST_EXTERNAL_SERVER !== "true"` 时为 `{ command: "npm run dev", url: <baseURL 即 5173>, reuseExistingServer: true, timeout: 60000 }`。若 5173 已有实例，`reuseExistingServer` 会复用它；设 `TEST_EXTERNAL_SERVER=true` 可完全跳过自启。

**实测命令（232 上直接执行，复制即用）**

```bash
cd ~/xinke-oa
export PATH=$HOME/.local/node22/bin:$PATH
TEST_USERNAME=admin TEST_PASSWORD='<测试密码>' \
  node node_modules/playwright/cli.js test \
    tests/e2e/business.spec.ts \
    tests/e2e/navigation.spec.ts \
    tests/e2e/customer-payment-editor.spec.ts \
    --reporter=line --output=/tmp/pw-out-232
```

**本机一键下发（PowerShell 单引号包裹，`$HOME` 不会被本地展开）**

```powershell
ssh xinke-232 'cd ~/xinke-oa && PATH=$HOME/.local/node22/bin:$PATH TEST_USERNAME=admin TEST_PASSWORD='<测试密码>' node node_modules/playwright/cli.js test tests/e2e/business.spec.ts tests/e2e/navigation.spec.ts tests/e2e/customer-payment-editor.spec.ts --reporter=line --output=/tmp/pw-out-232'
```

**实测结果（2026-11-29 UTC，`--reporter=line`）**

| spec | 用例数 | passed | skipped | failed |
| --- | --- | --- | --- | --- |
| `tests/e2e/business.spec.ts` | 7 | 5 | 2 | 0 |
| `tests/e2e/navigation.spec.ts` | 1 | 1 | 0 | 0 |
| `tests/e2e/customer-payment-editor.spec.ts` | 2 | 1 | 0 | 1 |
| **合计** | **10** | **7** | **2** | **1** |

- 失败项：`tests/e2e/customer-payment-editor.spec.ts:83:42 › unconfirmed receipt can close, reopen, validate and save the original payment`，`expect(locator).toContainText` 超时 5 s，Locator `.payment-editor` 的 `getByRole('alert')` 未找到，`Expected substring: "凭证"` —— 与 `.scratch/p0-structure/issues/16-customer-payment-editor-e2e-与-回款凭证选填-不一致.md` 记载的既有不一致一致（`docs/current-state.md:66` 也记着同一结论）。
- 2 skipped 来自 `business.spec.ts` 的写入类用例（`多用户同步接口使用版本号冲突控制`、`隔离公司信息创建、读取与删除`），原因文案为「未设置 `ALLOW_TEST_WRITES=true`…」即默认不写主库。
- `customer-payment-editor.spec.ts` 自带隔离 fixture：`inventoryFixture(18979)` + `vite --port 5197 --strictPort`（`tests/e2e/customer-payment-editor.spec.ts:7-20`），用随机管理员口令，不依赖 5173；business/navigation 用 `TEST_USERNAME/TEST_PASSWORD` 登录真实 5173。
- 运行总时长 40.2 s，退出码 1（仅因 #16）。跑完 5173/8788 均释放，`/tmp/pw-out-232`（1.6 M）已清理。

**单测命令（232 实测）**

```bash
cd ~/xinke-oa
export PATH=$HOME/.local/node22/bin:$PATH
node node_modules/vitest/vitest.mjs run tests/unit --pool=threads --maxWorkers=4
```

```powershell
ssh xinke-232 'cd ~/xinke-oa && PATH=$HOME/.local/node22/bin:$PATH node node_modules/vitest/vitest.mjs run tests/unit --pool=threads --maxWorkers=4'
```

结果：`Test Files 162 passed (162)`、`Tests 892 passed (892)`，Duration **50.91 s**，退出码 0（2026-11-29T16:58:58Z 起跑）。`tests/unit` 共 162 个文件（其中 `.test.ts` 仅 2 个，其余 `.spec.ts`）。

## 9. 与 AGENTS.md「所有测试在 232 上执行」铁律的落地缺口

**结论**：铁律本身可执行，但七处环节需要显式纪律，否则「232 上跑过」不等于「跑的是你手上的代码」。

**缺口清单**

1. **PATH 缺口**：ssh 非交互不加载 `~/.bashrc`，`node` 不在 PATH。每条远端命令必须 `export PATH=$HOME/.local/node22/bin:$PATH`，否则 `node: command not found`（已用 `bash -lic` 复现）。这是本环境最高频的踩坑点。
2. **可追溯性缺口**：232 的 `~/xinke-oa` 无 `.git`，不能 `git status`/`git log`/打 tag。要证明「232 跑的是当前编辑版」，只能像本笔记第 3 节那样对关键文件做 SHA256 比对（本次 5 个文件一致）。若本机改完未同步，232 会跑旧文件——同步与测试之间没有自动化校验。
3. **npm 版本缺口**：`package.json` 声明 `packageManager: npm@11.17.0`，实际 `npm 10.9.9`；corepack 0.36.0 在但未接管。`npm run`/`npm ci` 仍可用，但若未来依赖 npm 11 专属行为，需先用 corepack 激活并验证。
4. **端口前提**：测试依赖 5173/8788 空闲；本次实测空闲。若上次 E2E 异常退出残留 Vite，`reuseExistingServer` 会复用旧实例，导致「测的不是新代码」。跑之前先 `ss -ltnp | grep -E ":(5173|8788)"` 确认，必要时清残留。
5. **既有 release 共存**：9100/9101 有两个用户级 systemd 服务常驻。本任务按边界不重启它们；测试只用 5173/8788，互不干扰。但要避免误把测试 server 起在这两个端口上。
6. **覆盖范围**：本次只跑了三条客户域 E2E（`tests/e2e` 共 **39** 个 `*.spec.ts`），全量 `npm run test:e2e` **未实测**；单测 162/892 是全量 `tests/unit`。E2E 尚未进 `gate`（`#05` 裁决「发布前必跑、不进 gate」）。
7. **编辑/运行边界**：本机（`D:\Procjet\xinke_oa`）是唯一编辑端，232 是运行端；本机可以 `git`，232 不可以。任何「在 232 上改代码」都会导致与源仓库分叉且不可见，应禁止。

## 已知限制与后续

1. **ssh 非交互 PATH**：远端命令必须显式 `PATH=$HOME/.local/node22/bin:$PATH`；根治办法是往 `~/.bashrc` 追加 `export PATH="$HOME/.local/node22/bin:$PATH"`，但那会改动 232 的 shell 配置，本次按只读边界未做。PowerShell 双引号会展开 `$HOME`，下发命令一律用单引号包裹（或 `ssh xinke-232 'bash -s'` + here-string）。
2. **apt 坏包 `libclamunrar12` 先修**：这是环境重建/升级时的前置步骤。实测当前已恢复健康——`dpkg -l libclamunrar12` 状态 `ii 1.3.1-1build2`，`dpkg -C` 无输出，`apt-mark showhold` 为空；但历史上它曾导致 apt 处于坏状态。重装或 `apt upgrade` 前仍应 `sudo apt-get -f install` 收尾，本次未执行（只读边界，未实测修复动作）。
3. **Playwright 镜像**：浏览器下载依赖 npmmirror（`PLAYWRIGHT_DOWNLOAD_HOST=https://npmmirror.com/mirrors/playwright/`）——现状环境无持久化配置（无 `~/.npmrc`、无 env、history 无记录），重装浏览器时必须显式设置，且版本须与 Playwright 1.63.0 对应的 `1243` 一致。系统库方面 headless shell 已齐全（`ldd` 无 `not found`）；若改用完整 Chrome，需补 `libcups2`、`libcairo2`、`libpango-1.0-0`。
4. **#16 既有失败**：`customer-payment-editor.spec.ts:83`（`凭证` 提示未出现）是既有产品不一致，不是环境问题；E2E 因此退出码为 1。修复归 `.scratch/p0-structure/issues/16-...md`，修复前该 spec 应作为「已知红」对待，勿当环境故障。
5. **测试密码不入库**：E2E 用的 `admin` 口令由维护者保管，本文档只写 `<测试密码>` 占位，不记录明文；复现时向维护者索取，或在 232 上临时从 `.env`/测试凭据读取。`business.spec.ts` 在未给 `TEST_PASSWORD` 时会自动跳过需要登录的用例，正是为此留的口子。
6. **版本号口径**：`PRAGMA user_version` 为 0 不代表「没版本」，业务版本在 `app_state.version`（当前 2314）；引用数据版本时勿混用（背景资料里的 2312 已过时）。
7. **时区**：232 是 UTC，日志时间比本机（UTC+8）晚 8 小时；比对「测试何时跑的」时注意换算。
8. **副本同步风险**：232 无 `.git` + 手工同步，存在「本机已改、232 未同步」或反向漂移的风险；每次测试前用第 3 节的 `sha256sum` 抽查关键文件，或写一个最小同步校验脚本。

## 附：复现清单（本机 PowerShell 下发）

```powershell
# 主机
ssh xinke-232 'hostnamectl; uname -a; nproc; free -h; df -h /'

# Node / npm
ssh xinke-232 'PATH=$HOME/.local/node22/bin:$PATH node -v; PATH=$HOME/.local/node22/bin:$PATH npm -v'

# 仓库
ssh xinke-232 'cd ~/xinke-oa && git rev-parse --is-inside-work-tree; find . -type f -not -path "*/node_modules/*" | wc -l; du -sh .'

# SQLite 只读
ssh xinke-232 'cd ~/xinke-oa && PATH=$HOME/.local/node22/bin:$PATH node -e "const {DatabaseSync}=require(\"node:sqlite\");const db=new DatabaseSync(\"data/xinke-email.sqlite\",{readOnly:true});console.log(db.prepare(\"SELECT version,updated_at,length(payload) b FROM app_state\").get());db.close()"'

# 端口
ssh xinke-232 'sudo -n ss -ltnp | grep -E ":(5173|8788|9100|9101)"'

# 单测（全量 unit，约 51 s）
ssh xinke-232 'cd ~/xinke-oa && PATH=$HOME/.local/node22/bin:$PATH node node_modules/vitest/vitest.mjs run tests/unit --pool=threads --maxWorkers=4'

# 三条客户域 E2E（约 40 s，预期 7 passed / 2 skipped / 1 failed=#16）
ssh xinke-232 'cd ~/xinke-oa && PATH=$HOME/.local/node22/bin:$PATH TEST_USERNAME=admin TEST_PASSWORD='<测试密码>' node node_modules/playwright/cli.js test tests/e2e/business.spec.ts tests/e2e/navigation.spec.ts tests/e2e/customer-payment-editor.spec.ts --reporter=line --output=/tmp/pw-out-232'
```
