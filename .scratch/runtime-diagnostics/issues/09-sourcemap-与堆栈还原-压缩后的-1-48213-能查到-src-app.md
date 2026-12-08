<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-LABELS: ready-for-agent -->
<!-- DSH-BLOCKED-BY: 06 -->
<!-- DSH-IDEMPOTENCY-KEY: deck-b3d31c9f-5989105 -->
<!-- DSH-CREATED: 2026-12-08T12:05:40.902Z -->
# 09: sourcemap 与堆栈还原：压缩后的 1:48213 能查到 src/App.tsx:396

**What to build:** 让前端日志里「frame 指向压缩后的 `1:48213`」能还原成「`src/App.tsx:396`」。三件事：① 生产构建产出 sourcemap；② sourcemap 文件**不外发**；③ 服务端提供还原函数，输入 stack 字符串 + `buildId`，输出带原文文件与行列的 stack。

**Status:** resolved
## 两个已定死的决定（2026-12-08 队长实测后写入，不要再二选一）

**决定 1 · 还原库用 Node 内置的 `module.SourceMap`，不新增任何 dependency。**

实测证据（本机 node v24.23.0 与 232 上 node v22.23.5 各跑一次，行为一致）：

```
node -e "const m=require('node:module'); console.log(typeof m.SourceMap)"
→ function

node -e "const {SourceMap}=require('node:module');
  const sm=new SourceMap({version:3,sources:['src/App.tsx'],names:[],mappings:'AAAA'});
  console.log(JSON.stringify(sm.findEntry(0,0)))"
→ {"generatedLine":0,"generatedColumn":0,"originalSource":"src/App.tsx","originalLine":0,"originalColumn":0}
```

所以票面旧版「优先 `@jridgewell/trace-mapping`，但要加进 dependencies 并写明生产机补包步骤」那段**作废**。生产机 `node_modules` 是手工维护的、`scripts/deploy-production.ps1` 远端不跑 `npm install`，这个风险现在归零 —— 用内置的就没有这个风险。

`findEntry` 的三条边界行为也已实测，写进单测：

- **空 `mappings`** → 返回 `{}`（不是 `null`，也不抛错）。所以判定「还原失败」要看 `originalSource` 在不在，不能只看返回值是否为真值 —— `{}` 是真值。
- **行列超出已有映射** → 返回**最近的前一条映射**（`findEntry(5,5)` 在只有行 0 的映射里返回行 0 的最后一段）。这是源映射规范的行为，不是缺陷；不要自己加范围校验去「修正」它。
- **`column` 传 `undefined`** → 返回 `{}`。

**决定 2 · sourcemap 归档到 `var/sourcemaps/<buildId>/`。**

与 `var/telemetry/` 同级，`.gitignore` 里已有 `var/` 整目录忽略（第 2–4 行），不需要新增忽略规则。归档动作放在**独立的 npm script** 里（如 `"build:archive-maps": "node scripts/archive-sourcemaps.mjs"`），**不写进 `scripts/deploy-production.ps1`** —— 理由是那个脚本是 PowerShell、在 Windows 上跑、面向 `/home/xinke-oa` 那台生产机，把「按 buildId 分目录归档」塞进去会让它多一个只有本地开发才需要的行为；而独立的 node 脚本在 232 与本机都能跑。

## 四条已核实的现状，别在这里踩坑

1. **现在完全没有 sourcemap**。`vite.config.ts` 里没有 `build.sourcemap`，默认 `false`；`dist` 实测只有 `assets/` 与 `index.html`。这一项是新增配置，不是修配置。
2. **「不外发」必须显式实现，默认是会外发的**。`server/static.mjs:22-26`：文件不存在 → 回退到 `index.html` 并返回 **200**；文件存在 → 直接 `readFileSync` 发出去。**dist 里一旦有了 `.map`，它会像普通静态文件一样被公网下载**；而 `.map` 不存在时也不会是 404，是 200 + HTML。两件事都要处理。
3. **`contentTypes` 里没有 `.map`**（`server/http.mjs:29-44`，19 个扩展名）。别指望现有类型表。
4. **`serveStatic` 只有一个调用点**（`server/router.mjs:187`），且 `tests/unit/` 下**没有任何** static/http/router 相关用例 —— 改 fallback 不会撞既有测试，但**必须自己补用例**，否则改坏了没人拦。

## 实现要求

**构建**：`build.sourcemap: 'hidden'`（产 `.map` 但不写 `//# sourceMappingURL=`，浏览器不会自动去拉）。`buildId` 的生成与注入**票 06 已经做了**（`vite.config.ts` 的 `define` 注入 `__BUILD_ID__`），本票只消费它；**不要在这里重新实现**，也不要改 `define` 段。若发现 `buildId` 是空的或写死的，回去找票 06。

**不外发**：在 `server/static.mjs` 里对 `.map` 显式返回 **404**，并且把 fallback 行为本身也修掉 —— 对 `assets/` 下的缺失文件不该返回 200 + HTML。建议的判定顺序（保持 `isInsideDist` 的路径穿越防护不动）：

1. 路径不在 dist 内 → 404（当前是 fallback 到 index.html，这是路径穿越的兜底，改成 404 更直白）
2. 扩展名是 `.map` → 404（无论文件是否存在）
3. 请求的是 `assets/` 下的文件且不存在 → 404（不是 200 + HTML）
4. 其余不存在 → 仍然 fallback 到 `index.html`（SPA 前端路由需要它，别把这条也砍了）

**还原函数**：放在 `server/sourcemaps.mjs`，导出 `createStackUnmapper({ sourcemapRoot, readFile? })` → `{ unmapStack(stack, buildId) }`。

- 输入 stack 字符串与 `buildId`，输出还原后的 stack。
- **还原失败的帧原样保留并标「未能还原」，不丢帧**（硬要求，验收会查）。多帧混排（部分成功、部分失败）必须全部保留。
- 帧解析要能处理三种常见形态：`at fn (https://host/assets/index-abc.js:1:48213)`、`at https://host/assets/index-abc.js:1:48213`、`at fn (file:///.../assets/index-abc.js:1:48213)`。从 URL 里取 `basename` 当 `.map` 的文件名（`index-abc.js` → `index-abc.js.map`）。
- sourcemap 目录读不到、JSON 解析失败、`findEntry` 返回 `{}` —— 三种都归为「该帧还原失败」，**不抛错**（还原函数被日志读取路径调用，抛错会把一次查看日志变成一次服务端 500）。
- 还原后的行列是 **1-based**（sourcemap 里是 0-based，输出时 +1）。

**归档脚本**：`scripts/archive-sourcemaps.mjs`，把 `dist/assets/*.map` 复制到 `var/sourcemaps/<buildId>/`，`buildId` 从环境变量 `BUILD_ID` 或 `git rev-parse --short HEAD` 取，与 `vite.config.ts` 同一套取法（**抽成共享函数更好，但 `vite.config.ts` 在 src 外、脚本在 scripts 外，允许各自实现一份并在注释里交叉引用**）。幂等：重复跑覆盖同名文件，不报错。

**不要做**：不做 sourcemap 上传到第三方服务、不做运行时错误聚合、不改现有 Playwright/ego-browser 体系、不新增 dependency。

**Blocked by:** 06

**Status:** ready-for-agent

- [x] 生产构建产出 `.map` 文件，且**未被外发到公网**：`curl` 请求 `.map` 返回 **404**（当前是 200 + index.html，必须改掉）
- [x] 缺失的 `assets/*.js` 不再 fallback 成 200 + HTML；但**前端路由路径仍 fallback 到 index.html**（别把 SPA 路由一起砍了）
- [x] 给一段压缩后的 stack 与 `buildId`，能还原出原文文件名与行列（1-based）
- [x] 还原失败的 frame 原样保留并标「未能还原」，**不丢帧**；多帧混排（部分成功、部分失败）全部保留
- [x] `buildId` 能定位到 `var/sourcemaps/<buildId>/`，归档位置固定且**不在发布产物目录内**
- [x] **零新增 dependency**：还原用 `node:module` 的 `SourceMap`，`package.json` 的 `dependencies` 一行不变
- [x] 单测覆盖：还原成功、还原失败（目录不存在/JSON 坏/空 mappings 三种）、多帧混排、`findEntry` 返回 `{}` 的判定、三种帧 URL 形态，**且不需要浏览器环境**（spec:42）
- [x] `server/static.mjs` 的四条判定各有单测（dist 外 404、`.map` 404、assets 缺失 404、其余 fallback）
- [x] 门禁全绿

## Comments

### local — 2026-12-08T14:44:30.960Z
服务端三块已完成并合并进集成分支 `feat/runtime-diagnostics`（提交 `0207f70`，合并 `9a2ed89`）。**构建配置（`build.sourcemap`）留待票 06 合入后由队长补**，因为 `vite.config.ts` 同时被票 06 改动。

### local — 2026-12-08T14:54:36.754Z
构建配置已补，票 09 的全部验收项完成。

### local — 2026-12-08T15:34:59.991Z
sourcemap 与堆栈还原：生产构建产出 .map 但经 static.mjs 判定后 404 不外发，assets/*.js 缺失不再 fallback 成 200+HTML（前端路由仍 fallback）；还原用 node:module 的 SourceMap，零新增 dependency，buildId 定位 var/sourcemaps/<buildId>/（发布产物目录之外）；还原失败帧原样保留不丢帧，多帧混排全保留；单测覆盖还原成功/失败三种/混排/findEntry 空判定/三种帧 URL，static.mjs 四条判定各有单测

## 补上的构建配置（提交 `caa2955`）

`vite.config.ts` 加 `build.sourcemap: 'hidden'`：产 `.map` 但不写 `//# sourceMappingURL=`，浏览器不会自动去拉。这一项排在票 06 合并之后单独提交，因为两者改同一个文件。

## 真实构建实测

```
dist/assets 下 8 个 .map；8 个 .js 里 sourceMappingURL 计数全为 0
npm run build:archive-maps → var/sourcemaps/19c23e8/ 8 个文件
```

## 真实链路验证（真实产物 + 真实 sourcemap，不是构造的）

```
buildId=19c23e8
TypeError: Cannot read properties of undefined (reading 'x')
    at ModulePages (https://x/assets/index-BeOzRTSr.js:3:1) → src/components/ModulePages.tsx:502:57
    at renderWithHooks (https://x/assets/index-BeOzRTSr.js:1:100) [未能还原]
```

`sourcemap` 里该位置的原始值是 `501:56`，输出 `502:57` —— **1-based 转换正确**。

第二帧标「未能还原」是**正确行为**：这份产物的 `mappings` 以 `;` 开头，第 1 行本身就没有任何映射（`findEntry(0, 任意列)` 全返回 `{}`），不是还原函数的问题。这一点值得记下来：**Vite 产物第 1 行常常是无映射的，验收时别拿第 1 行当探针**。

## 验收项逐条

- [x] 生产构建产出 `.map`，且未被外发：`/assets/index-abc.js.map` → **404**（真实 HTTP 实测，响应体不含 `sourcesContent` 哨兵串）
- [x] 缺失的 `assets/*.js` 不再 fallback 成 200 + HTML；前端路由路径仍 fallback（`/dashboard` → 200 index.html）
- [x] 给压缩后的 stack 与 `buildId`，能还原出原文文件名与行列（1-based）
- [x] 还原失败的 frame 原样保留并标「未能还原」，不丢帧；多帧混排全部保留
- [x] `buildId` 定位到 `var/sourcemaps/<buildId>/`，位置在发布产物目录之外
- [x] 零新增 dependency：`node:module` 的 `SourceMap`，`package.json` 的 `dependencies` 一行未变
- [x] 单测覆盖还原成功/失败三种、多帧混排、`findEntry` 返回 `{}` 的判定、三种帧 URL 形态，不需要浏览器环境
- [x] `server/static.mjs` 四条判定各有单测
- [x] 门禁全绿

## 门禁

合并票 06 后 `npm run gate` **exit=0**：185 files / 1218 passed | 1 skipped，check-size 342 文件、check-boundaries 319 文件、check-ui 通过，ESLint 0 error / 0 warning。

## 做了什么

1. **`server/static.mjs` 四条判定**（`:20` 起，签名加第三参 `{ distDir }` 供测试注入，`router.mjs` 的两参调用不受影响）：dist 外 → 404 / `.map` → 404 / `assets/` 下缺失 → 404 / 其余 fallback `index.html` 返 200。`.map` 那条排在「文件是否存在」**之前** —— 构建产出的 `.map` 是真实存在的文件，靠「缺失才 404」拦不住。
2. **`server/sourcemaps.mjs`**（155 行）：`createStackUnmapper({ sourcemapRoot, readFile? })` → `{ unmapStack(stack, buildId) }`，用 `node:module` 内置 `SourceMap`。失败帧原样保留并标「未能还原」，一帧不丢；判定看 `originalSource` 而非 truthy（`findEntry` 返回 `{}` 是真值）；`buildId` 白名单挡穿越；同一 map 只读一次。
3. **`scripts/archive-sourcemaps.mjs`** + `npm run build:archive-maps`：`dist/assets/*.map` → `var/sourcemaps/<buildId>/`，幂等，无 `.map` 时 exit=0。

## 反向验证（真实 HTTP + 磁盘上真实存在的 .map）

```
404  /assets/index-abc.js.map     leaked=false | 必须 404，不能外发
200  /assets/index-abc.js         leaked=false | 必须 200 text/javascript
404  /assets/missing.js           leaked=false | 必须 404，不是 200+HTML
200  /dashboard                   leaked=false | 必须 200 且是 index.html（SPA 路由）
200  /                            leaked=false | 必须 200 index.html
```

（`leaked` 是响应体是否含 `.map` 里 `sourcesContent` 的哨兵串 `SECRET_SOURCE_CODE`。）

还原函数实测（`buildId=abc1234`）：

```
Error: boom
    at renderApp (https://h/assets/index-abc.js:1:1) → src/App.tsx:1:1
    at https://h/assets/index-abc.js:1:1 → src/App.tsx:1:1
    at fn (file:///x/assets/index-abc.js:1:1) → src/App.tsx:1:1
    at broken (https://h/assets/index-bad.js:1:1) [未能还原]
    at missing (https://h/assets/index-nope.js:1:1) [未能还原]
    at Array.map (<anonymous>) [未能还原]
    at evil (https://h/assets/index-abc.js:1:1) → src/App.tsx:1:1
```

`buildId=../../etc` 时全帧标「未能还原」，未越界读文件；空 stack 原样返回 `""`。

## 门禁

合并后 `npm run gate` **exit=0**：184 files / 1177 passed | 1 skipped，check-size 341 文件、check-boundaries 318 文件、check-ui 通过。`package.json` 的 `dependencies` 一行未变（只加了 `build:archive-maps` script）。

## 留给后续

- `createStackUnmapper` 的 `sourcemapRoot` 建议传 `resolve(projectRoot, 'var/sourcemaps')`，`buildId` 从上报体取（已做白名单校验）。
- `.map` 目前无条件 404，本地想调 sourcemap 需另开开关。票面未要求，未做，只记一笔。

## 进度

- 进度：100%（2026-12-08T23:34:59+08:00）：提交 0207f70 已合并；.map 真实 HTTP 404、前端路由仍 200；gate exit=0