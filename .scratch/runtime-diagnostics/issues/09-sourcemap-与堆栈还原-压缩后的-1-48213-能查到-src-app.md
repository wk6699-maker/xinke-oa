<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-LABELS: ready-for-agent -->
<!-- DSH-BLOCKED-BY: 06 -->
<!-- DSH-IDEMPOTENCY-KEY: deck-b3d31c9f-5989105 -->
<!-- DSH-CREATED: 2026-12-08T12:05:40.902Z -->
# 09: sourcemap 与堆栈还原：压缩后的 1:48213 能查到 src/App.tsx:396

**What to build:** 生产环境给前端日志里的每一行 sourcemap 都建一份，让「frame 指向压缩后的 1:48213」能还原成「src/App.tsx:396」。构建时生成带 sourcemap 的产物并保留 sourcemap 文件（不外发），服务端提供堆栈还原函数：输入一个前端 stack 字符串与 buildId，输出带原文文件与行列的 stack。还原失败的帧要原样保留并标注「未能还原」，不允许悄悄丢掉。buildId 必须能对应到具体的 sourcemap 文件，构建产物与 sourcemap 一起归档到固定位置。

**Blocked by:** 06

**Status:** ready-for-agent

- [ ] 生产构建产出 sourcemap 文件，且未被外发到公网
- [ ] 给一段压缩后的 stack 与 buildId，能还原出原文文件名与行列
- [ ] 还原失败的 frame 原样保留并标「未能还原」，不丢帧
- [ ] buildId 能定位到对应的 sourcemap 文件，归档位置固定
- [ ] 单测覆盖还原成功、还原失败、多帧混排三种情况
- [ ] 门禁全绿

## 进度
