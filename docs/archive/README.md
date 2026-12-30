# 归档索引

这里只存放历史计划、单日验收/修复记录与审计运行快照。**只读**：不再更新，也不作为当前规则的依据。当前状态看 [../current-state.md](../current-state.md)，业务规则看 [../README.md](../README.md) 里登记的有效文档。

归档中的行数、测试数字、状态均为当日快照，与当前仓库不一致属正常。

## plans/

| 文档 | 内容 |
| --- | --- |
| [development-plan-2026-11-20.md](plans/development-plan-2026-11-20.md) | V1.0 开发计划与验收跟踪：需求映射 DB-01…I-01、待确认 Q-01…Q-08、各阶段执行记录。原文件名为 `development-plan.md`。 |
| [development-baseline-2026-11-20.md](plans/development-baseline-2026-11-20.md) | P0-01/P0-02 基线：起始提交、工作区差异、数据量与附件指纹、隔离验证命令。 |

## audit/

审计运行记录：`npm run audit:hi` 的单次运行快照。与 `acceptance/` 的区别是**语义**——`acceptance/` 记的是「某次改动被验收通过」，这里记的是「某次审计跑了什么、当时算出什么」。两者都是只读快照，但审计记录的用途是复核口径与历史对比，不是证明某个改动合格。

| 文档 | 内容 |
| --- | --- |
| [audit-2026-12-01.md](audit/audit-2026-12-01.md) | 结构与可读性审计（2026-12-01）：`npm run audit:hi` 首轮与收口轮数据、六项指标口径、与上一批审计的口径差异。**口径说明已抽进 [../current-state.md](../current-state.md) 的「审计指标口径」一节**，本文只保留当日原始数字。 |

## acceptance/

| 文档 | 内容 |
| --- | --- |
| [cost-payment-source-number-fix-2026-11-25.md](acceptance/cost-payment-source-number-fix-2026-11-25.md) | 成本付款来源单据编号修复。 |
| [customer-fee-invoice-tab-2026-11-23.md](acceptance/customer-fee-invoice-tab-2026-11-23.md) | 客户详情费用/发票页签。 |
| [customer-receipt-account-selection-2026-11-23.md](acceptance/customer-receipt-account-selection-2026-11-23.md) | 客户回款账户选择。 |
| [development-acceptance-2026-11-23.md](acceptance/development-acceptance-2026-11-23.md) | 本地验收矩阵：全站、单元、MariaDB 各批次的通过/失败明细。 |
| [dispatch-document-layout-2026-11-25.md](acceptance/dispatch-document-layout-2026-11-25.md) | 出库单据版式。 |
| [filter-style-and-dispatch-search-2026-11-25.md](acceptance/filter-style-and-dispatch-search-2026-11-25.md) | 筛选样式与出库搜索。 |
| [funds-account-pages-2026-11-24.md](acceptance/funds-account-pages-2026-11-24.md) | 资金账户页面。 |
| [funds-filters-2026-11-25.md](acceptance/funds-filters-2026-11-25.md) | 资金筛选。 |
| [funds-history-columns-2026-11-25.md](acceptance/funds-history-columns-2026-11-25.md) | 资金历史列。 |
| [funds-history-toolbar-2026-11-25.md](acceptance/funds-history-toolbar-2026-11-25.md) | 资金历史工具栏。 |
| [funds-role-permissions-2026-11-24.md](acceptance/funds-role-permissions-2026-11-24.md) | 资金角色权限。 |
| [funds-source-details-2026-11-25.md](acceptance/funds-source-details-2026-11-25.md) | 资金来源详情。 |
| [independent-sale-sheet-2026-11-25.md](acceptance/independent-sale-sheet-2026-11-25.md) | 独立销售单。 |
| [inventory-document-details-2026-11-25.md](acceptance/inventory-document-details-2026-11-25.md) | 库存单据详情。 |
| [inventory-sale-payment-account-2026-11-25.md](acceptance/inventory-sale-payment-account-2026-11-25.md) | 库存销售付款账户。 |
| [inventory-sale-receipt-review-2026-11-25.md](acceptance/inventory-sale-receipt-review-2026-11-25.md) | 库存销售收款复核。 |
| [invoice-details-layout-2026-11-24.md](acceptance/invoice-details-layout-2026-11-24.md) | 发票详情版式。 |
| [local-database-migration-2026-11-20.md](acceptance/local-database-migration-2026-11-20.md) | 本地数据库试迁移。 |
| [local-database-switch-2026-11-20.md](acceptance/local-database-switch-2026-11-20.md) | 本地数据库切换。 |
| [overview-navigation-2026-11-25.md](acceptance/overview-navigation-2026-11-25.md) | 总览导航。 |
| [purchase-payment-account-2026-11-25.md](acceptance/purchase-payment-account-2026-11-25.md) | 采购付款账户。 |
| [receipt-review-state-sync-fix-2026-11-25.md](acceptance/receipt-review-state-sync-fix-2026-11-25.md) | 收款复核状态同步修复。 |
| [e2e-failure-attribution-2026-12-11.md](acceptance/e2e-failure-attribution-2026-12-11.md) | 232 全量 E2E 16 条失败归因：按根因分五组（侧栏文案漂移 5、口径不一致 3、窄屏布局 2、交互 4、选择器过时 1、阈值过时 1），逐条给出证据与处置：**5 条待修、11 条改用例**。窄屏两条已用 `getComputedStyle` 实测确认根因（761–899 断点空档、`position: static` 令面板落到视口下方）。附 `684c15e` 基线与 `1d1843f` 两次全量对照，同为 16 failed 且清单一致。**未改代码**。 |
| [e2e-failure-fix-2026-12-12.md](acceptance/e2e-failure-fix-2026-12-12.md) | 2026-12-12 E2E 失败修复与回归收口：4 条真失败（回款比对把服务端每次重写的 `operatorUpdatedAt` 也算进去、发票台账 `RecordFilter` 未传 `centered` 致窄屏面板落到视口外、761–899 断点空档让「采购入库」跑出视口、按钮按产品语义隐藏）与 2 条落后用例。另含三轮假失败的根因：fixture/vite 固定端口重复 + 孤儿进程，探活打到旧实例后伪装成 401 与断言失败；修法为端口唯一化、探活加子进程存活检查、`pickFreePort` 自动挑端口（写死 `VITE_API_TARGET` 的两个 spec 用 `strictPort` 当场报错）。**收口**：残留两条的真因是 232 的 `/tmp` 为 3.6G tmpfs，Chromium profile 累积 99 个即占满（`ERR_INSUFFICIENT_RESOURCES` 与 teardown `-122 EDQUOT`）；加 `reloadAndWaitForApp` 并把 `TMPDIR` 指到磁盘后全量 **144 passed / 0 failed / 0 did not run**（24.4 分钟），`/tmp` 全程只占 12K。 |
| [json-equality-and-payroll-history-2026-12-11.md](acceptance/json-equality-and-payroll-history-2026-12-11.md) | 相等性判定键序敏感（`JSON.stringify` 把键序算进结果，前端重建对象即被判篡改，整包保存全被拒）与待核实清单读路径缺归一化（工资旧模型记录无笔级明细，整条从清单消失）。含生产 payload 六角色对照、真实 HTTP 整包保存与反向验证；**已部署到生产**（2026-12-11 10:28）。 |
| [printer-chunk-missing-2026-12-12.md](acceptance/printer-chunk-missing-2026-12-12.md) | 生产缺 `printer-D9NIOcTa.js`（320 字节）致进销存管理与工资管理整页「加载失败」：两个面板 chunk 都静态 import 该 chunk 的 `Printer` 图标，404 后整个懒加载模块无法求值。根因是 2026-12-11 19:30 一次绕过 `scripts/deploy-production.ps1` 的手工 scp 只传 7 个文件（属主 `501:root` 留痕）。含 nginx 侧真实用户 17 次 404 的行为链、前端遥测 18 条 `errorBoundary` 事件与三层验证（文件层 / HTTP 层 / 浏览器层）。**已修复，服务未重启**。 |
| [prod-dist-audit-2026-12-12.md](acceptance/prod-dist-audit-2026-12-12.md) | 阿里云生产与本地差异只读勘察：后端 68/70 逐字节一致、`server.mjs` 与 `shared/` 全同，唯一实际故障是缺 `printer-D9NIOcTa.js`；推翻「`.map` 缺失影响功能」与「生产落后多个后端模块」两条先前判断。2.5 节与第 8 节已按后续查证订正（真实用户受影响、补文件实际方式）。 |
| [receipt-review-invisible-entries-2026-12-11.md](acceptance/receipt-review-invisible-entries-2026-12-11.md) | 核实保护误拒看不见的条目：销售部等无库存价格权限的用户新增费用明细后刷新即消失，整包 PUT 被「待核实回款」校验拒绝。含 232 真实 HTTP 端到端与反向验证；**未部署到生产**。 |
| [runtime-diagnostics-232-2026-12-09.md](acceptance/runtime-diagnostics-232-2026-12-09.md) | 运行期诊断 232 端到端验收（复验版）：四类故障、输入延迟、自激回路与 PUT 收敛、sourcemap、三条保存路径的「正在同步」、保留期与并发切分；七项全通过，上一轮五条缺陷（#14–#18）的修复已逐条验证。 |
| [cost-plus-bg-and-customer-return-resave-2026-12-30.md](acceptance/cost-plus-bg-and-customer-return-resave-2026-12-30.md) | 成本弹窗上下游 + 号改浅底色（34×34、`rgb(231,243,239)`）、票 62 列序规则收进 `min-width: 761px` 修 390 窄屏挤压；客户退货空明细提示与「已撤销/已取消退货可重存」两条回归用例，232 复验记录。 |
| [telemetry-rotation-wiring-2026-12-09.md](acceptance/telemetry-rotation-wiring-2026-12-09.md) | 遥测轮转接入生产路径（票 #21）：systemd timer + logrotate 模板 + `npm run telemetry:clean`；232 实测 20 MB 自动切分、封存段零残行、不误伤当天文件。 |

## 溯源约定

需要引用归档内容时，写清「归档 + 日期 + 当时结论」，不要把归档里的数字当成当前基线。当前基线见 [../current-state.md](../current-state.md)。
