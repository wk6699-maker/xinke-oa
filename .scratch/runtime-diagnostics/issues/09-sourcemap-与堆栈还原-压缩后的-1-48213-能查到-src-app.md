<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-LABELS: ready-for-agent -->
<!-- DSH-BLOCKED-BY: 06 -->
<!-- DSH-IDEMPOTENCY-KEY: deck-b3d31c9f-5989105 -->
<!-- DSH-CREATED: 2026-12-08T12:05:40.902Z -->
# 09: sourcemap 与堆栈还原：压缩后的 1:48213 能查到 src/App.tsx:396

**What to build:** 让前端日志里「frame 指向压缩后的 `1:48213`」能还原成「`src/App.tsx:396`」。三件事：① 生产构建产出 sourcemap；② sourcemap 文件**不外发**；③ 服务端提供还原函数，输入 stack 字符串 + `buildId`，输出带原文文件与行列的 stack。

**先看四条已核实的现状，别在这里踩坑：**

1. **现在完全没有 sourcemap**。`vite.config.ts` 里没有 `build.sourcemap`，默认 `false`；`find dist -name "*.map"` 实测无输出。所以这一项是新增配置，不是修配置。
2. **「不外发」必须显式实现，默认是会外发的**。`server/static.mjs:22-26` 的 fallback 逻辑是：文件不存在 → 回退到 `index.html` 并返回 **200**；文件存在 → 直接 `readFileSync` 发出去。也就是说，**dist 里一旦有了 `.map`，它会像普通静态文件一样被公网下载**；而 `.map` 不存在时也不会是 404，是 200 + HTML。两件事都要处理。
3. **`contentTypes` 里没有 `.map`**（`server/http.mjs:29-44`），即使放行也会是 `application/octet-stream`。别指望现有类型表。
4. **还原库不在生产依赖里**。`@jridgewell/trace-mapping@0.3.31` 只存在于 devDependencies 的传递链（`vitest` → `@vitest/mocker`、`@vitejs/plugin-react` → `@babel/core`），**不在 `package.json` 的 `dependencies`**。而 `scripts/deploy-production.ps1:107-113` 只拷 `dist`/`server`/`shared`/`server.mjs`/`package.json`/`package-lock.json`，**远端不跑 `npm install`** —— 生产机 `node_modules` 是手工维护的。所以「新增一个 dependencies」这件事**不是本票能悄悄完成的**，必须在票里显式交代。

**实现要求：**

- **构建**：开 `build.sourcemap`，用 `'hidden'`（产 `.map` 但不在产物里写 `//# sourceMappingURL=`，浏览器不会自动去拉）。`buildId` 用构建时刻或 git 短哈希生成，通过 `define` 注入到前端代码里，#06 上报的事件带上它。
- **不外发**：在 `server/static.mjs` 里对 `.map` 显式返回 **404**（不是 fallback 到 `index.html`），并且**把 fallback 行为本身也修掉**——对 `assets/` 下的缺失文件不该返回 200 + HTML，否则 #11 的验收永远过不了。改这里要注意 `serveStatic` 被谁调用，`tests/unit/` 下有没有既有用例依赖当前 fallback 行为（先跑一遍确认）。
- **归档**：构建产物里的 `.map` 归到固定位置（建议 `var/sourcemaps/<buildId>/`，与 `var/telemetry/` 同级、同样不进发布产物目录——理由同 spec:12，发布是整目录覆盖）。归档动作写进 `scripts/deploy-production.ps1` 或独立的构建后步骤，二选一，票面选定后写进正文。
- **还原函数**：输入 `(stack: string, buildId: string)`，输出还原后的 stack。**还原失败的帧原样保留并标「未能还原」，不丢帧**（这是硬要求，验收会查）。多帧混排（部分能还原、部分不能）必须都保留。
- **库的选择**：优先 `@jridgewell/trace-mapping`（纯 JS、无运行时依赖、ESM 友好），但要**显式加进 `dependencies`** 并在票里写明「生产机需要重新 `npm install` 或人工补包」这一步，别让部署时才炸。若不想动生产依赖，改用自己解析 sourcemap JSON 的 `mappings` 字段——那更慢但零依赖，二选一，选定后写进正文。

**与 #06 的关系**：`buildId` 的**生成与注入**在 #06 已经做（作为事件一等字段，不塞 `meta`）。本票只消费它，用来定位 sourcemap 目录。若 #06 的实现里 `buildId` 是空的或写死的，回来找 #06，别在本票里重复实现。

**不要做**：不做 sourcemap 上传到第三方服务、不做运行时错误聚合、不改现有 Playwright/ego-browser 体系。

**Blocked by:** 06

**Status:** ready-for-agent

- [ ] 生产构建产出 `.map` 文件，且**未被外发到公网**：`curl` 请求 `.map` 返回 **404**（当前是 200 + index.html，必须改掉）
- [ ] 缺失的 `assets/*.js` 不再 fallback 成 200 + HTML（同一条 fallback 逻辑）
- [ ] 给一段压缩后的 stack 与 `buildId`，能还原出原文文件名与行列
- [ ] 还原失败的 frame 原样保留并标「未能还原」，**不丢帧**；多帧混排（部分成功、部分失败）全部保留
- [ ] `buildId` 能定位到对应的 sourcemap 目录，归档位置固定且**不在发布产物目录内**
- [ ] 还原库/自研方案已选定并在正文写清；若新增 `dependencies`，写明生产机补包步骤
- [ ] 单测覆盖还原成功、还原失败、多帧混排三种情况，**且不需要浏览器环境**（spec:42）
- [ ] 门禁全绿

## 进度